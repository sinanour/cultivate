import { NextFunction, Response, Router } from 'express';
import { PassThrough, Readable } from 'stream';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { archiveTooLarge } from '../services/backup/backup-archive';
import { BackupSettingsSchema } from '../services/backup/backup-store';
import { Actor, BackupService } from '../services/backup/backup.service';
import { AppError } from '../types/errors.types';
import { AuthenticatedRequest } from '../types/express.types';
import { logger } from '../utils/logger';

const ARCHIVE_TYPES = ['application/gzip', 'application/x-gzip', 'application/octet-stream'];

/** The body of a request as a stream of its own: destroying it leaves the connection open for the response. */
function bodyOf(req: AuthenticatedRequest): Readable {
    const body = new PassThrough();
    req.once('close', () => {
        if (!req.complete) body.destroy(Object.assign(new Error('The upload was interrupted'), { code: 'ECONNRESET' }));
    });
    return req.pipe(body);
}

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
        this.router.post('/import', ...guards, respond(201, async (req) => {
            if (!req.is(ARCHIVE_TYPES)) throw new AppError('UNSUPPORTED_MEDIA_TYPE', `Send the backup as ${ARCHIVE_TYPES[0]}`, 415);
            try {
                if (Number(req.headers['content-length']) > service.maxImportBytes) throw archiveTooLarge(service.maxImportBytes);
                return await service.importBackup(bodyOf(req), actor(req));
            } finally {
                // Read what is left of a file that was refused early: a browser that cannot finish sending reports a lost
                // connection instead of the reason
                req.resume();
            }
        }));
        this.router.get('/:id/archive', ...guards, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
            try {
                const { fileName, write } = await service.exportBackup(req.params.id, actor(req));
                res.setHeader('Content-Type', ARCHIVE_TYPES[0]);
                res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
                await write(res);
            } catch (error) {
                if (!res.headersSent) return next(error);
                // Too late to say so: ending the connection tells the client that the file is not whole
                logger.warn(`The download of backup ${req.params.id} was not finished:`, error);
                res.destroy();
            }
        });
        this.router.post('/:id/restore', ...guards, respond(202, (req) => service.startRestore(req.params.id, actor(req))));
        this.router.delete('/:id', ...guards, respond(204, (req) => service.delete(req.params.id, actor(req))));
    }
}
