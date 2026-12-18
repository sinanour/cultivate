import { NextFunction, Response, Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { smartRateLimiter } from '../middleware/rate-limit.middleware';
import { AuditLogRepository } from '../repositories/audit-log.repository';
import { VenueMoveService } from '../services/venue-move.service';
import { GeographicScope } from '../services/geographic-scope.service';
import { AuthenticatedRequest } from '../types/express.types';
import { extractAuthorizationContext } from '../utils/auth.utils';
import { UuidParamSchema } from '../utils/validation.schemas';
import { logger } from '../utils/logger';

/** A calendar date, YYYY-MM-DD. */
const calendarDate = z
    .string()
    .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)), 'Invalid date: use YYYY-MM-DD');

export const VenueMovePreviewQuerySchema = z.object({ effectiveFrom: calendarDate });

export const VenueMoveSchema = z
    .object({
        destinationVenueId: z.string().guid('Invalid venue ID'),
        effectiveFrom: calendarDate,
        /** What to do with each activity held at the venue; one left out stays as it is. Omitted: all move. */
        activities: z
            .array(z.object({ id: z.string().guid('Invalid activity ID'), action: z.enum(['move', 'complete', 'cancel']) }).strict())
            .max(5000)
            .optional(),
        /** The participants living at the venue who move. Omitted: all of them. */
        participantIds: z.array(z.string().guid('Invalid participant ID')).max(5000).optional(),
    })
    .strict();

/**
 * GET  /venues/:id/move-preview?effectiveFrom= — who would move to another venue on that date
 * POST /venues/:id/move                       — move them: { destinationVenueId, effectiveFrom, activities?, participantIds? }
 *
 * Moves the activities held at the venue, or completes or cancels them, and moves the participants living there now. Editors only, and both venues
 * must be in the user's geographic areas.
 */
export class VenueMoveRoutes {
    private router = Router();

    constructor(
        private venueMoveService: VenueMoveService,
        private prisma: PrismaClient,
        private authMiddleware: AuthMiddleware,
        private authorizationMiddleware: AuthorizationMiddleware,
        private auditLogRepository: AuditLogRepository
    ) {
        const guards = [this.authMiddleware.authenticate(), smartRateLimiter, this.authorizationMiddleware.requireEditor()];

        this.router.get(
            '/venues/:id/move-preview',
            ...guards,
            ValidationMiddleware.validateParams(UuidParamSchema),
            ValidationMiddleware.validateQuery(VenueMovePreviewQuerySchema),
            this.handle((req, scope) => this.venueMoveService.preview(req.params.id, String(req.query.effectiveFrom), scope))
        );

        this.router.post(
            '/venues/:id/move',
            ...guards,
            ValidationMiddleware.validateParams(UuidParamSchema),
            ValidationMiddleware.validateBody(VenueMoveSchema),
            this.handle(async (req, scope) => {
                const { destinationVenueId, effectiveFrom } = req.body;
                const result = await this.venueMoveService.move(req.params.id, req.body, scope);
                this.auditLogRepository
                    .create({
                        userId: req.user?.userId,
                        actionType: 'MOVE_VENUE_OCCUPANTS',
                        entityType: 'VENUE',
                        entityId: req.params.id,
                        details: {
                            destinationVenueId,
                            effectiveFrom,
                            movedActivityIds: result.moved.activities.map((a) => a.id),
                            movedParticipantIds: result.moved.participants.map((p) => p.id),
                            completedActivityIds: result.completed.map((a) => a.id),
                            cancelledActivityIds: result.cancelled.map((a) => a.id),
                        },
                    })
                    .catch((error) => logger.error('Failed to create audit log:', error));
                return result;
            })
        );
    }

    private handle(fn: (req: AuthenticatedRequest, scope: GeographicScope) => Promise<unknown>) {
        return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
            try {
                // The venues are named explicitly, so the global geographic filter does not apply; the user's areas do.
                const scope = await GeographicScope.resolve(this.prisma, extractAuthorizationContext(req));
                res.status(200).json({ success: true, data: await fn(req, scope) });
            } catch (error) {
                next(error);
            }
        };
    }

    getRouter(): Router {
        return this.router;
    }
}
