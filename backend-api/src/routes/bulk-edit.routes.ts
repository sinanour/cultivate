import { NextFunction, Response, Router } from 'express';
import { Prisma, PrismaClient } from '@prisma/client';
import type { ZodType } from 'zod';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { smartRateLimiter } from '../middleware/rate-limit.middleware';
import { AuditLogRepository } from '../repositories/audit-log.repository';
import { BulkEditService } from '../services/bulk-edit.service';
import { GeographicScope } from '../services/geographic-scope.service';
import { AuthenticatedRequest } from '../types/express.types';
import { extractAuthorizationContext } from '../utils/auth.utils';
import {
    ActivityBulkUpdate,
    ActivityBulkUpdateSchema,
    BulkDelete,
    BulkDeleteSchema,
    ParticipantBulkUpdate,
    ParticipantBulkUpdateSchema,
    VenueBulkUpdate,
    VenueBulkUpdateSchema,
} from '../utils/bulk-edit.schemas';
import { logger } from '../utils/logger';

interface BulkEntityRoutes {
    path: 'venues' | 'participants' | 'activities';
    entityType: 'VENUE' | 'PARTICIPANT' | 'ACTIVITY';
    updateSchema: ZodType;
    /** Applies a body that updateSchema validated, so each entity reads it as its schema's type. */
    update: (body: unknown, scope: GeographicScope) => Promise<{ updated: number; items: unknown[] }>;
    /** Applies a body that BulkDeleteSchema validated. */
    remove: (body: BulkDelete, scope: GeographicScope) => Promise<{ deleted: number }>;
}

/**
 * PATCH /{venues|participants|activities}/bulk        — apply the same changes to many records
 * POST  /{venues|participants|activities}/bulk-delete — delete many records
 *
 * Both are all-or-nothing and confined to the caller's geographic scope (see GeographicScope).
 */
export class BulkEditRoutes {
    private router = Router();

    constructor(
        private bulkEditService: BulkEditService,
        private prisma: PrismaClient,
        private authMiddleware: AuthMiddleware,
        private authorizationMiddleware: AuthorizationMiddleware,
        private auditLogRepository: AuditLogRepository
    ) {
        const s = this.bulkEditService;
        const entities: BulkEntityRoutes[] = [
            {
                path: 'venues',
                entityType: 'VENUE',
                updateSchema: VenueBulkUpdateSchema,
                update: (b, scope) => s.updateVenues(b as VenueBulkUpdate, scope),
                remove: (b, scope) => s.deleteVenues(b, scope),
            },
            {
                path: 'participants',
                entityType: 'PARTICIPANT',
                updateSchema: ParticipantBulkUpdateSchema,
                update: (b, scope) => s.updateParticipants(b as ParticipantBulkUpdate, scope),
                remove: (b, scope) => s.deleteParticipants(b, scope),
            },
            {
                path: 'activities',
                entityType: 'ACTIVITY',
                updateSchema: ActivityBulkUpdateSchema,
                update: (b, scope) => s.updateActivities(b as ActivityBulkUpdate, scope),
                remove: (b, scope) => s.deleteActivities(b, scope),
            },
        ];
        for (const entity of entities) this.register(entity);
    }

    private register({ path, entityType, updateSchema, update, remove }: BulkEntityRoutes) {
        const guards = [this.authMiddleware.authenticate(), smartRateLimiter, this.authorizationMiddleware.requireEditor()];

        this.router.patch(
            `/${path}/bulk`,
            ...guards,
            ValidationMiddleware.validateBody(updateSchema),
            this.handle(async (req) => {
                const result = await update(req.body, await this.scopeOf(req));
                this.audit(req, 'BULK_UPDATE', entityType, { ids: req.body.ids, changes: req.body.changes });
                return result;
            })
        );

        this.router.post(
            `/${path}/bulk-delete`,
            ...guards,
            ValidationMiddleware.validateBody(BulkDeleteSchema),
            this.handle(async (req) => {
                const result = await remove(req.body, await this.scopeOf(req));
                this.audit(req, 'BULK_DELETE', entityType, { ids: req.body.ids });
                return result;
            })
        );
    }

    private scopeOf(req: AuthenticatedRequest): Promise<GeographicScope> {
        return GeographicScope.resolve(this.prisma, extractAuthorizationContext(req), req.body.geographicAreaId);
    }

    private handle(fn: (req: AuthenticatedRequest) => Promise<unknown>) {
        return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
            try {
                res.status(200).json({ success: true, data: await fn(req) });
            } catch (error) {
                next(error);
            }
        };
    }

    private audit(req: AuthenticatedRequest, actionType: string, entityType: string, details: Prisma.InputJsonObject) {
        this.auditLogRepository
            .create({ userId: req.user?.userId, actionType, entityType, entityId: 'bulk', details })
            .catch((error) => logger.error('Failed to create audit log:', error));
    }

    getRouter(): Router {
        return this.router;
    }
}
