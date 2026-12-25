import { NextFunction, Response, Router } from 'express';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { BackupSettingsSchema } from '../services/backup/backup-store';
import { Actor, BackupService } from '../services/backup/backup.service';
import { AuthenticatedRequest } from '../types/express.types';

/**
 * Backups and restores, for administrators signed in to the web app: see .kiro/specs/backup-and-restore/design.md.
 */
export class BackupRoutes {
    /**
     * The state of an operation, by its unguessable ID and without a token: a restore invalidates every token,
     * including the one it was started with. Mount it before authentication and the maintenance check.
     */
    readonly operationRouter = Router();
    readonly router = Router();

    constructor(service: BackupService, authMiddleware: AuthMiddleware, authorizationMiddleware: AuthorizationMiddleware) {
        const guards = [authMiddleware.authenticate(), authMiddleware.requireSessionToken(), authorizationMiddleware.requireAdmin()];
        const actor = (req: AuthenticatedRequest): Actor => ({ userId: req.user!.userId, email: req.user!.email });

        /** Responds with what `work` returns, or passes on its error. */
        const respond = (status: number, work: (req: AuthenticatedRequest) => unknown) =>
            async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
                try {
                    const data = await work(req);
                    if (status === 204) res.status(204).send();
                    else res.status(status).json({ success: true, data });
                } catch (error) {
                    next(error);
                }
            };

        this.operationRouter.get('/:id', respond(200, (req) => service.getOperation(req.params.id)));

        this.router.get('/', ...guards, respond(200, () => service.overview()));
        this.router.put('/settings', ...guards, ValidationMiddleware.validateBody(BackupSettingsSchema),
            respond(200, (req) => service.updateSettings(req.body, actor(req))));
        this.router.post('/', ...guards, respond(202, (req) => service.startBackup(actor(req))));
        this.router.post('/:id/restore', ...guards, respond(202, (req) => service.startRestore(req.params.id, actor(req))));
        this.router.delete('/:id', ...guards, respond(204, (req) => service.delete(req.params.id, actor(req))));
    }
}
