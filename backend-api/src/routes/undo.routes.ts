import { NextFunction, Response, Router } from 'express';
import { z } from 'zod';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { AuditLogRepository } from '../repositories/audit-log.repository';
import { UndoAction, UndoService } from '../services/undo.service';
import { AuthenticatedRequest } from '../types/express.types';
import { logger } from '../utils/logger';

const UndoSchema = z.object({ id: z.string().guid('Invalid ID format') });

/**
 * GET  /undo             — the caller's most recent change, if it can be undone or redone, else null
 * POST /undo { id }      — undo it
 * POST /undo/redo { id } — redo it, once undone
 *
 * Users can only undo their own changes. They were allowed to make them, and a change of their role or areas
 * discards what they could undo or redo, so no further scope check is needed.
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

        const apply = (action: UndoAction) => async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
            try {
                const userId = req.user!.userId;
                const result = await undoService.apply(userId, req.body.id, action);
                auditLogRepository
                    .create({ userId, actionType: action.toUpperCase(), entityType: 'UNDO', entityId: req.body.id, details: { change: result.label } })
                    .catch((error) => logger.error('Failed to create audit log:', error));
                res.status(200).json({ success: true, data: result });
            } catch (error) {
                next(error);
            }
        };

        this.router.post('/', ...guards, ValidationMiddleware.validateBody(UndoSchema), apply('undo'));
        this.router.post('/redo', ...guards, ValidationMiddleware.validateBody(UndoSchema), apply('redo'));
    }

    getRouter(): Router {
        return this.router;
    }
}
