import { NextFunction, Response, Router } from 'express';
import multer from 'multer';
import { PrismaClient } from '@prisma/client';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { AuditLogRepository } from '../repositories/audit-log.repository';
import { GeographicScope } from '../services/geographic-scope.service';
import { ImportService } from '../services/import/import.service';
import { AuthenticatedRequest } from '../types/express.types';
import { ValidationError } from '../types/errors.types';
import { extractAuthorizationContext } from '../utils/auth.utils';
import { ImportRunRequest, ImportRunSchema } from '../utils/import.schemas';
import { logger } from '../utils/logger';

/** Largest file the parse endpoint accepts. */
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_BYTES, files: 1 },
    fileFilter: (_req, file, cb) => {
        if (/\.(csv|tsv|txt)$/i.test(file.originalname)) cb(null, true);
        else cb(new ValidationError('Choose a .csv file (or a .tsv or .txt file with comma-, semicolon- or tab-separated values)'));
    },
});

/**
 * Mapped CSV import (see ImportService):
 *   GET  /imports/fields   — the field catalog
 *   POST /imports/parse    — read a file (multipart field "file"): headers, rows, suggested mappings
 *   POST /imports/preview  — dry run: what would be imported, and which rows have errors
 *   POST /imports/commit   — import (all-or-nothing)
 *
 * The routes need JSON bodies larger than the app default; index.ts mounts a larger parser first.
 */
export class ImportRoutes {
    private router = Router();

    constructor(
        private importService: ImportService,
        private prisma: PrismaClient,
        private authMiddleware: AuthMiddleware,
        private authorizationMiddleware: AuthorizationMiddleware,
        private auditLogRepository: AuditLogRepository
    ) {
        const guards = [this.authMiddleware.authenticate(), this.authorizationMiddleware.requireEditor()];

        this.router.get('/fields', ...guards, this.handle(async () => this.importService.catalog()));

        this.router.post(
            '/parse',
            ...guards,
            (req, res, next) =>
                upload.single('file')(req, res, (error: unknown) => {
                    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
                        return next(new ValidationError(`The file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`));
                    }
                    next(error);
                }),
            this.handle(async (req) => {
                if (!req.file) throw new ValidationError('Choose a file to import');
                return { fileName: req.file.originalname, ...this.importService.parseFile(req.file.buffer) };
            })
        );

        this.router.post(
            '/preview',
            ...guards,
            ValidationMiddleware.validateBody(ImportRunSchema),
            this.handle(async (req) => this.importService.run(req.body, await this.scopeOf(req), true))
        );

        this.router.post(
            '/commit',
            ...guards,
            ValidationMiddleware.validateBody(ImportRunSchema),
            this.handle(async (req) => {
                const body = req.body as ImportRunRequest;
                const report = await this.importService.run(body, await this.scopeOf(req), false);
                if (report.committed) {
                    this.auditLogRepository
                        .create({
                            userId: req.user?.userId,
                            actionType: 'IMPORT',
                            entityType: body.rowType.toUpperCase(),
                            entityId: 'import',
                            details: { rowType: body.rowType, rows: report.summary, counts: report.counts, mapping: body.mapping, headers: body.headers },
                        })
                        .catch((error) => logger.error('Failed to create audit log:', error));
                }
                return report;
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

    getRouter(): Router {
        return this.router;
    }
}
