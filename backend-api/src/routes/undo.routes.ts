import { NextFunction, Response, Router } from 'express';
import { z } from 'zod';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { AuditLogRepository } from '../repositories/audit-log.repository';
import { UndoService } from '../services/undo.service';
import { AuthenticatedRequest } from '../types/express.types';

const UndoSchema = z.object({ id: z.string().guid('Invalid ID format') });

/**
 * GET  /undo        — the caller's most recent change, if it can be undone, else null
 * POST /undo { id } — undo it
 *
 * Users can only undo their own changes. They were allowed to make them, and a change of their role or areas
 * discards what they could undo, so no further scope check is needed.
 */
export class UndoRoutes {
    private router = Router();

    constructor(
        undoService: UndoService,
        authMiddleware: AuthMiddleware,
        authorizationMiddleware: AuthorizationMiddleware,
        auditLogRepository: AuditLogRepository
    ) {
        const guards = [authMiddleware.authenticate(), authorizationMiddleware.requireEditor()];

        this.router.get('/', ...guards, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
            try {
                res.status(200).json({ success: true, data: await undoService.latest(req.user!.userId) });
            } catch (error) {
                next(error);
            }
        });

        this.router.post(
            '/',
            ...guards,
            ValidationMiddleware.validateBody(UndoSchema),
            async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
                try {
                    const userId = req.user!.userId;
                    const result = await undoService.undo(userId, req.body.id);
                    auditLogRepository
                        .create({ userId, actionType: 'UNDO', entityType: 'UNDO', entityId: req.body.id, details: { change: result.label } })
                        .catch((error) => console.error('Failed to create audit log:', error));
                    res.status(200).json({ success: true, data: result });
                } catch (error) {
                    next(error);
                }
            }
        );
    }

    getRouter(): Router {
        return this.router;
    }
}
