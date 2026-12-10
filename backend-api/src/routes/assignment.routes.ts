import { Router, Response } from 'express';
import { AssignmentService } from '../services/assignment.service';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { AuditLoggingMiddleware } from '../middleware/audit-logging.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { AssignmentCreateSchema, AssignmentUpdateSchema } from '../utils/validation.schemas';
import { AuthenticatedRequest } from '../types/express.types';
import { AppError } from '../types/errors.types';

export class AssignmentRoutes {
    private router: Router;

    constructor(
        private assignmentService: AssignmentService,
        private authMiddleware: AuthMiddleware,
        private authorizationMiddleware: AuthorizationMiddleware,
        private auditLoggingMiddleware: AuditLoggingMiddleware
    ) {
        this.router = Router({ mergeParams: true }); // Merge params from parent router
        this.initializeRoutes();
    }

    private initializeRoutes() {
        // GET /api/activities/:id/participants
        this.router.get(
            '/',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireAuthenticated(),
            this.getActivityParticipants.bind(this)
        );

        // POST /api/activities/:id/participants
        this.router.post(
            '/',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireEditor(),
            ValidationMiddleware.validateBody(AssignmentCreateSchema),
            this.auditLoggingMiddleware.logEntityModification('ASSIGNMENT'),
            this.assignParticipant.bind(this)
        );

        // PUT /api/activities/:id/participants/assignments/:assignmentId
        // Update a specific assignment (participation period) by ID.
        // Registered before /:participantId routes so the path is unambiguous.
        this.router.put(
            '/assignments/:assignmentId',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireEditor(),
            ValidationMiddleware.validateBody(AssignmentUpdateSchema),
            this.auditLoggingMiddleware.logEntityModification('ASSIGNMENT'),
            this.updateAssignmentById.bind(this)
        );

        // DELETE /api/activities/:id/participants/assignments/:assignmentId
        // Remove a specific assignment (participation period) by ID.
        this.router.delete(
            '/assignments/:assignmentId',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireEditor(),
            this.auditLoggingMiddleware.logEntityModification('ASSIGNMENT'),
            this.removeAssignmentById.bind(this)
        );

        // PUT /api/activities/:id/participants/:participantId (legacy, participant-keyed)
        this.router.put(
            '/:participantId',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireEditor(),
            ValidationMiddleware.validateBody(AssignmentUpdateSchema),
            this.auditLoggingMiddleware.logEntityModification('ASSIGNMENT'),
            this.updateParticipant.bind(this)
        );

        // DELETE /api/activities/:id/participants/:participantId
        // Removes the participant from the activity entirely (all roles and periods).
        this.router.delete(
            '/:participantId',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireEditor(),
            this.auditLoggingMiddleware.logEntityModification('ASSIGNMENT'),
            this.removeParticipant.bind(this)
        );
    }

    private async getActivityParticipants(req: AuthenticatedRequest, res: Response) {
        try {
            const { id } = req.params;
            const assignments = await this.assignmentService.getActivityParticipants(id);
            res.status(200).json({ success: true, data: assignments });
        } catch (error) {
            if (error instanceof Error && error.message === 'Activity not found') {
                return res.status(404).json({
                    code: 'NOT_FOUND',
                    message: error.message,
                    details: {},
                });
            }
            res.status(500).json({
                code: 'INTERNAL_ERROR',
                message: 'An error occurred while fetching activity participants',
                details: {},
            });
        }
    }

    private async assignParticipant(req: AuthenticatedRequest, res: Response) {
        try {
            const { id } = req.params;
            const assignment = await this.assignmentService.assignParticipant(id, req.body);
            res.status(201).json({ success: true, data: assignment });
        } catch (error) {
            if (this.handleKnownError(error, res)) return;
            res.status(500).json({
                code: 'INTERNAL_ERROR',
                message: 'An error occurred while assigning participant',
                details: {},
            });
        }
    }

    private async updateParticipant(req: AuthenticatedRequest, res: Response) {
        try {
            const { id, participantId } = req.params;
            const assignment = await this.assignmentService.updateAssignment(id, participantId, req.body);
            res.status(200).json({ success: true, data: assignment });
        } catch (error) {
            if (this.handleKnownError(error, res)) return;
            res.status(500).json({
                code: 'INTERNAL_ERROR',
                message: 'An error occurred while updating assignment',
                details: {},
            });
        }
    }

    private async removeParticipant(req: AuthenticatedRequest, res: Response) {
        try {
            const { id, participantId } = req.params;
            await this.assignmentService.removeParticipant(id, participantId);
            res.status(204).send();
        } catch (error) {
            if (error instanceof Error && error.message.includes('not found')) {
                return res.status(404).json({
                    code: 'NOT_FOUND',
                    message: error.message,
                    details: {},
                });
            }
            res.status(500).json({
                code: 'INTERNAL_ERROR',
                message: 'An error occurred while removing participant',
                details: {},
            });
        }
    }

    /**
     * Map service errors to HTTP responses. Returns true if a response was sent.
     */
    private handleKnownError(error: unknown, res: Response): boolean {
        if (error instanceof AppError) {
            res.status(error.statusCode).json({
                code: error.code,
                message: error.message,
                details: error.details,
            });
            return true;
        }
        if (error instanceof Error) {
            if (error.message.includes('not found')) {
                res.status(404).json({ code: 'NOT_FOUND', message: error.message, details: {} });
                return true;
            }
            if (error.message.includes('already assigned')) {
                res.status(400).json({ code: 'DUPLICATE_ASSIGNMENT', message: error.message, details: {} });
                return true;
            }
        }
        return false;
    }

    private async updateAssignmentById(req: AuthenticatedRequest, res: Response) {
        try {
            const { id, assignmentId } = req.params;
            const assignment = await this.assignmentService.updateAssignmentById(id, assignmentId, req.body);
            res.status(200).json({ success: true, data: assignment });
        } catch (error) {
            if (this.handleKnownError(error, res)) return;
            res.status(500).json({
                code: 'INTERNAL_ERROR',
                message: 'An error occurred while updating assignment',
                details: {},
            });
        }
    }

    private async removeAssignmentById(req: AuthenticatedRequest, res: Response) {
        try {
            const { id, assignmentId } = req.params;
            await this.assignmentService.removeAssignmentById(id, assignmentId);
            res.status(204).send();
        } catch (error) {
            if (this.handleKnownError(error, res)) return;
            res.status(500).json({
                code: 'INTERNAL_ERROR',
                message: 'An error occurred while removing assignment',
                details: {},
            });
        }
    }

    getRouter(): Router {
        return this.router;
    }
}
