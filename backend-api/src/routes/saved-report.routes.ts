import { NextFunction, Response, Router } from 'express';
import { SavedReportType } from '@prisma/client';
import { AuditLoggingMiddleware } from '../middleware/audit-logging.middleware';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { SavedReportService } from '../services/saved-report.service';
import { AuthenticatedRequest } from '../types/express.types';
import { extractAuthorizationContext } from '../utils/auth.utils';
import { SavedReportCreateSchema, SavedReportListSchema, SavedReportUpdateSchema } from '../utils/saved-report.schemas';
import { UuidParamSchema } from '../utils/validation.schemas';

/**
 * Saved filters for the analytics reports. Every user can list and run the reports they have access to; creating and
 * changing them takes a role that can edit, and access to the report itself, which the service checks.
 */
export class SavedReportRoutes {
  private router = Router();

  constructor(
    private savedReportService: SavedReportService,
    authMiddleware: AuthMiddleware,
    authorizationMiddleware: AuthorizationMiddleware,
    auditLoggingMiddleware: AuditLoggingMiddleware
  ) {
    const read = [authMiddleware.authenticate(), authorizationMiddleware.requireAuthenticated()];
    const write = [authMiddleware.authenticate(), authorizationMiddleware.requireEditor()];
    const validId = ValidationMiddleware.validateParams(UuidParamSchema);
    const audit = auditLoggingMiddleware.logEntityModification('SAVED_REPORT');

    this.router.get('/', ...read, ValidationMiddleware.validateQuery(SavedReportListSchema), this.handle(this.list));
    this.router.get('/shareable-users', ...write, this.handle(this.shareableUsers));
    this.router.get('/:id', ...read, validId, this.handle(this.get));
    this.router.post('/', ...write, ValidationMiddleware.validateBody(SavedReportCreateSchema), audit, this.handle(this.create));
    this.router.put('/:id', ...write, validId, ValidationMiddleware.validateBody(SavedReportUpdateSchema), audit, this.handle(this.update));
    this.router.delete('/:id', ...write, validId, audit, this.handle(this.delete));
  }

  getRouter(): Router {
    return this.router;
  }

  private async list(req: AuthenticatedRequest, res: Response) {
    const reportType = req.query.reportType as SavedReportType | undefined;
    const data = await this.savedReportService.list(extractAuthorizationContext(req), reportType);
    res.status(200).json({ success: true, data });
  }

  private async shareableUsers(req: AuthenticatedRequest, res: Response) {
    res.status(200).json({ success: true, data: await this.savedReportService.shareableUsers(req.user!.userId) });
  }

  private async get(req: AuthenticatedRequest, res: Response) {
    res.status(200).json({ success: true, data: await this.savedReportService.get(extractAuthorizationContext(req), req.params.id) });
  }

  private async create(req: AuthenticatedRequest, res: Response) {
    res.status(201).json({ success: true, data: await this.savedReportService.create(extractAuthorizationContext(req), req.body) });
  }

  private async update(req: AuthenticatedRequest, res: Response) {
    const data = await this.savedReportService.update(extractAuthorizationContext(req), req.params.id, req.body);
    res.status(200).json({ success: true, data });
  }

  private async delete(req: AuthenticatedRequest, res: Response) {
    await this.savedReportService.delete(extractAuthorizationContext(req), req.params.id);
    res.status(204).send();
  }

  /** Errors go to the global error handler, which turns AppErrors into responses. */
  private handle(handler: (req: AuthenticatedRequest, res: Response) => Promise<void>) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      handler.call(this, req, res).catch(next);
    };
  }
}
