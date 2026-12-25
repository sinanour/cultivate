import { z } from 'zod';
import { Router, Response } from 'express';
import { ActivityService, UpdateActivityInput } from '../services/activity.service';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { AuditLoggingMiddleware } from '../middleware/audit-logging.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import {
    parseColumnFilterParameters,
    parseFilterParameters,
    ParsedColumnFilterRequest,
    ParsedFilterRequest,
} from '../middleware/filter-parser.middleware';
import { parseSortParameters, ParsedSortRequest } from '../middleware/sort-parser.middleware';
import { ACTIVITY_SORT } from '../utils/list-sort';
import { ACTIVITY_FILTERS, ACTIVITY_PLAIN_FILTERS } from '../utils/list-filters';
import { filterValuesHandler } from './filter-values.handler';
import {
    ActivityCreateSchema,
    ActivityUpdateSchema,
    ActivityQuerySchema,
    ActivityVenueAssociationSchema,
    ActivityVenueAssociationUpdateSchema,
    UuidParamSchema,
    FilterValuesQuerySchema,
} from '../utils/validation.schemas';
import { AuthenticatedRequest } from '../types/express.types';
import { QUERY_PARAMS } from '../utils/query-params.utils';
import { extractAuthorizationContext } from '../utils/auth.utils';

export class ActivityRoutes {
    private router: Router;

    constructor(
        private activityService: ActivityService,
        private authMiddleware: AuthMiddleware,
        private authorizationMiddleware: AuthorizationMiddleware,
        private auditLoggingMiddleware: AuditLoggingMiddleware
    ) {
        this.router = Router();
        this.initializeRoutes();
    }

    private initializeRoutes() {
        this.router.get(
            '/',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireAuthenticated(),
            parseFilterParameters,
            parseColumnFilterParameters(ACTIVITY_FILTERS, ACTIVITY_PLAIN_FILTERS),
            parseSortParameters(ACTIVITY_SORT),
            ValidationMiddleware.validateQuery(ActivityQuerySchema),
            this.getAll.bind(this)
        );

      // Before /:id, which would take "filter-values" for an ID
      this.router.get(
          '/filter-values',
          this.authMiddleware.authenticate(),
          this.authorizationMiddleware.requireAuthenticated(),
          ValidationMiddleware.validateQuery(FilterValuesQuerySchema),
          filterValuesHandler((column, search, limit, scope) =>
              this.activityService.getActivityFilterValues(column, search, limit, scope)
          )
      );

      this.router.get(
          '/:id',
          this.authMiddleware.authenticate(),
          this.authorizationMiddleware.requireAuthenticated(),
          ValidationMiddleware.validateParams(UuidParamSchema),
          this.getById.bind(this)
      );

      this.router.get(
          '/:id/venues',
          this.authMiddleware.authenticate(),
          this.authorizationMiddleware.requireAuthenticated(),
          ValidationMiddleware.validateParams(UuidParamSchema),
          this.getVenues.bind(this)
      );

      this.router.post(
          '/',
          this.authMiddleware.authenticate(),
          this.authorizationMiddleware.requireEditor(),
          ValidationMiddleware.validateBody(ActivityCreateSchema),
          this.auditLoggingMiddleware.logEntityModification('ACTIVITY'),
          this.create.bind(this)
      );

      this.router.post(
          '/:id/venues',
          this.authMiddleware.authenticate(),
          this.authorizationMiddleware.requireEditor(),
          ValidationMiddleware.validateParams(UuidParamSchema),
          ValidationMiddleware.validateBody(ActivityVenueAssociationSchema),
          this.auditLoggingMiddleware.logEntityModification('ACTIVITY'),
          this.associateVenue.bind(this)
      );

        this.router.put(
            '/:id/venues/:venueHistoryId',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireEditor(),
            ValidationMiddleware.validateBody(ActivityVenueAssociationUpdateSchema),
            this.auditLoggingMiddleware.logEntityModification('ACTIVITY'),
            this.updateVenueAssociation.bind(this)
        );

      this.router.put(
          '/:id',
          this.authMiddleware.authenticate(),
          this.authorizationMiddleware.requireEditor(),
          ValidationMiddleware.validateParams(UuidParamSchema),
          ValidationMiddleware.validateBody(ActivityUpdateSchema),
          this.auditLoggingMiddleware.logEntityModification('ACTIVITY'),
          this.update.bind(this)
      );

      this.router.delete(
          '/:id',
          this.authMiddleware.authenticate(),
          this.authorizationMiddleware.requireEditor(),
          ValidationMiddleware.validateParams(UuidParamSchema),
          this.auditLoggingMiddleware.logEntityModification('ACTIVITY'),
          this.delete.bind(this)
      );

      this.router.delete(
          '/:id/venue-history/:venueHistoryId',
          this.authMiddleware.authenticate(),
          this.authorizationMiddleware.requireEditor(),
          this.auditLoggingMiddleware.logEntityModification('ACTIVITY'),
          this.removeVenue.bind(this)
      );
  }

    private async getAll(req: AuthenticatedRequest & ParsedFilterRequest & ParsedColumnFilterRequest & ParsedSortRequest, res: Response) {
        try {
            // Query parameters are already validated and normalized by ActivityQuerySchema
            const {
                page,
                limit,
            } = req.query as unknown as z.output<typeof ActivityQuerySchema>;

            const geographicAreaId = req.query[QUERY_PARAMS.GEOGRAPHIC_AREA_ID] as string | undefined;

            // Removed legacy parameters: activityTypeIds, activityCategoryIds, status, populationIds, startDate, endDate
            // Use filter[activityTypeIds], filter[activityCategoryIds], filter[status], filter[populationIds],
            // filter[activeFrom], filter[activeUntil] instead (all of them: ACTIVITY_PLAIN_FILTERS)

            // Extract parsed filter and fields from middleware
            const filter = req.parsedFilter;
            const fields = req.parsedFields;
            const sort = req.parsedSort;

            // Extract authorization context
            const { authorizedAreaIds, hasGeographicRestrictions } = extractAuthorizationContext(req);

            // Validate explicit geographic area access
            if (geographicAreaId && hasGeographicRestrictions) {
                const hasAccess = authorizedAreaIds.includes(geographicAreaId);
                if (!hasAccess) {
                    return res.status(403).json({
                        code: 'GEOGRAPHIC_AUTHORIZATION_DENIED',
                        message: 'You do not have permission to access this geographic area',
                        details: {},
                    });
                }
            }

            // ActivityQuerySchema gives page and limit defaults, so the response is always paginated
            const result = await this.activityService.getActivitiesFlexible({
                page,
                limit,
                geographicAreaId,
                filter,
                columnFilters: req.columnFilters,
                fields,
                sort,
                authorizedAreaIds,
                hasGeographicRestrictions
            });
            res.status(200).json({ success: true, ...result });
        } catch (error) {
            if (error instanceof Error && error.message.includes('GEOGRAPHIC_AUTHORIZATION_DENIED')) {
                res.status(403).json({
                    code: 'GEOGRAPHIC_AUTHORIZATION_DENIED',
                    message: error.message,
                    details: {},
                });
                return;
            }
            // Handle AppError for validation errors
            const AppError = (await import('../types/errors.types')).AppError;
            if (error instanceof AppError && error.statusCode === 400) {
                res.status(400).json({
                    code: error.code,
                    message: error.message,
                    details: error.details,
                });
                return;
            }
            if (error instanceof Error && error.message.includes('Page')) {
                res.status(400).json({
                    code: 'VALIDATION_ERROR',
                    message: error.message,
                    details: {},
                });
                return;
            }
            res.status(500).json({
                code: 'INTERNAL_ERROR',
                message: 'An error occurred while fetching activities',
                details: {},
            });
        }
    }

    private async getById(req: AuthenticatedRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const userId = req.user?.userId;
            const userRole = req.user?.role;

            const activity = await this.activityService.getActivityById(id, userId, userRole);
            res.status(200).json({ success: true, data: activity });
        } catch (error) {
            if (error instanceof Error && error.message === 'Activity not found') {
          res.status(404).json({
              code: 'NOT_FOUND',
              message: error.message,
              details: {},
          });
          return;
          }
            if (error instanceof Error && error.message.includes('GEOGRAPHIC_AUTHORIZATION_DENIED')) {
                res.status(403).json({
                    code: 'GEOGRAPHIC_AUTHORIZATION_DENIED',
                    message: 'You do not have permission to access this activity',
                    details: {},
                });
                return;
            }
          res.status(500).json({
              code: 'INTERNAL_ERROR',
              message: 'An error occurred while fetching activity',
              details: {},
          });
      }
  }

    private async getVenues(req: AuthenticatedRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const userId = req.user?.userId;
            const userRole = req.user?.role;

            const venues = await this.activityService.getActivityVenues(id, userId, userRole);
            res.status(200).json({ success: true, data: venues });
        } catch (error) {
            if (error instanceof Error && error.message === 'Activity not found') {
          res.status(404).json({
              code: 'NOT_FOUND',
              message: error.message,
              details: {},
          });
          return;
          }
            if (error instanceof Error && error.message.includes('GEOGRAPHIC_AUTHORIZATION_DENIED')) {
                res.status(403).json({
                    code: 'GEOGRAPHIC_AUTHORIZATION_DENIED',
                    message: 'You do not have permission to access this activity',
                    details: {},
                });
                return;
            }
          res.status(500).json({
              code: 'INTERNAL_ERROR',
              message: 'An error occurred while fetching activity venues',
              details: {},
          });
      }
  }

    private async create(req: AuthenticatedRequest, res: Response): Promise<void> {
        try {
            const activityData = {
                ...req.body,
                startDate: new Date(req.body.startDate),
                endDate: req.body.endDate ? new Date(req.body.endDate) : undefined,
                createdBy: req.user?.userId,
            };
            const activity = await this.activityService.createActivity(activityData);
            res.status(201).json({ success: true, data: activity });
        } catch (error) {
            if (error instanceof Error) {
                if (error.message.includes('required') || error.message.includes('must be after')) {
            res.status(400).json({
                code: 'VALIDATION_ERROR',
                message: error.message,
                details: {},
            });
            return;
          }
          if (error.message.includes('not found')) {
            res.status(400).json({
                code: 'INVALID_REFERENCE',
                message: error.message,
                details: {},
            });
            return;
              }
          }
          res.status(500).json({
              code: 'INTERNAL_ERROR',
              message: 'An error occurred while creating activity',
              details: {},
          });
      }
  }

    private async update(req: AuthenticatedRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const userId = req.user?.userId;
            const userRole = req.user?.role;

            const activityData: UpdateActivityInput = {
                ...req.body,
                startDate: req.body.startDate ? new Date(req.body.startDate) : undefined,
            };

            // Handle endDate: preserve null for clearing, convert string to Date, or omit if undefined
            if ('endDate' in req.body) {
                if (req.body.endDate === null) {
                    activityData.endDate = null; // Explicitly clear endDate
                } else if (req.body.endDate) {
                    activityData.endDate = new Date(req.body.endDate); // Convert to Date
                }
                // If undefined, omit from activityData (already handled by spread)
            }

            const activity = await this.activityService.updateActivity(
                id,
                activityData,
                userId,
                userRole
            );
            res.status(200).json({ success: true, data: activity });
        } catch (error) {
            if (error instanceof Error) {
                if (error.message.includes('GEOGRAPHIC_AUTHORIZATION_DENIED')) {
                    res.status(403).json({
                        code: 'GEOGRAPHIC_AUTHORIZATION_DENIED',
                        message: 'You do not have permission to update this activity',
                        details: {},
                    });
                    return;
                }
                if (error.message === 'Activity not found') {
            res.status(404).json({
                code: 'NOT_FOUND',
                message: error.message,
                details: {},
            });
            return;
          }
                if (error.message === 'VERSION_CONFLICT') {
                    res.status(409).json({
                        code: 'VERSION_CONFLICT',
                        message: 'The activity has been modified by another user. Please refresh and try again.',
                        details: {},
                    });
                    return;
                }
          if (error.message.includes('must be after')) {
            res.status(400).json({
                code: 'VALIDATION_ERROR',
                message: error.message,
                details: {},
            });
            return;
          }
          if (error.message.includes('not found')) {
            res.status(400).json({
                code: 'INVALID_REFERENCE',
                message: error.message,
                details: {},
            });
            return;
              }
          }
          res.status(500).json({
              code: 'INTERNAL_ERROR',
              message: 'An error occurred while updating activity',
              details: {},
          });
      }
  }

    private async delete(req: AuthenticatedRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const userId = req.user?.userId;
            const userRole = req.user?.role;

            await this.activityService.deleteActivity(id, userId, userRole);
            res.status(204).send();
        } catch (error) {
            if (error instanceof Error) {
                if (error.message.includes('GEOGRAPHIC_AUTHORIZATION_DENIED')) {
                    res.status(403).json({
                        code: 'GEOGRAPHIC_AUTHORIZATION_DENIED',
                        message: 'You do not have permission to delete this activity',
                        details: {},
                    });
                    return;
                }
                if (error.message === 'Activity not found') {
          res.status(404).json({
              code: 'NOT_FOUND',
              message: error.message,
              details: {},
          });
          return;
          }
            }
          res.status(500).json({
              code: 'INTERNAL_ERROR',
              message: 'An error occurred while deleting activity',
              details: {},
          });
      }
  }

    private async associateVenue(req: AuthenticatedRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const { venueId, effectiveFrom } = req.body;
            const effectiveDate = effectiveFrom ? new Date(effectiveFrom) : null;

            // Extract authorization context
            const { authorizedAreaIds, hasGeographicRestrictions } = extractAuthorizationContext(req);

            const association = await this.activityService.associateVenue(
                id,
                venueId,
                effectiveDate,
                authorizedAreaIds,
                hasGeographicRestrictions
            );
            res.status(201).json({ success: true, data: association });
        } catch (error) {
            if (error instanceof Error) {
                if (error.message.includes('GEOGRAPHIC_AUTHORIZATION_DENIED')) {
                    res.status(403).json({
                        code: 'GEOGRAPHIC_AUTHORIZATION_DENIED',
                        message: error.message,
                        details: {},
                    });
                    return;
                }
                if (error.message.includes('not found')) {
            res.status(404).json({
                code: 'NOT_FOUND',
                message: error.message,
                details: {},
            });
            return;
          }
                if (error.message.includes('already associated') || error.message.includes('already exists')) {
            res.status(400).json({
                code: 'DUPLICATE_ASSOCIATION',
                message: error.message,
                details: {},
            });
            return;
              }
          }
          res.status(500).json({
              code: 'INTERNAL_ERROR',
              message: 'An error occurred while associating venue',
              details: {},
          });
      }
  }

    private async updateVenueAssociation(req: AuthenticatedRequest, res: Response): Promise<void> {
        try {
            const { id, venueHistoryId } = req.params;
            const { venueId, effectiveFrom } = req.body;

            // Convert effectiveFrom to Date if provided
            const updateData: { venueId?: string; effectiveFrom?: Date | null } = {};
            if (venueId !== undefined) {
                updateData.venueId = venueId;
            }
            if (effectiveFrom !== undefined) {
                updateData.effectiveFrom = effectiveFrom ? new Date(effectiveFrom) : null;
            }

            // Extract authorization context
            const { authorizedAreaIds, hasGeographicRestrictions } = extractAuthorizationContext(req);

            const association = await this.activityService.updateVenueAssociation(
                id,
                venueHistoryId,
                updateData,
                authorizedAreaIds,
                hasGeographicRestrictions
            );
            res.status(200).json({ success: true, data: association });
        } catch (error) {
            if (error instanceof Error) {
                if (error.message.includes('GEOGRAPHIC_AUTHORIZATION_DENIED')) {
                    res.status(403).json({
                        code: 'GEOGRAPHIC_AUTHORIZATION_DENIED',
                        message: error.message,
                        details: {},
                    });
                    return;
                }
                if (error.message.includes('not found')) {
                    res.status(404).json({
                        code: 'NOT_FOUND',
                        message: error.message,
                        details: {},
                    });
                    return;
                }
                if (error.message.includes('already exists')) {
                    res.status(400).json({
                        code: 'DUPLICATE_ASSOCIATION',
                        message: error.message,
                        details: {},
                    });
                    return;
                }
            }
            res.status(500).json({
                code: 'INTERNAL_ERROR',
                message: 'An error occurred while updating venue association',
                details: {},
            });
        }
    }

    private async removeVenue(req: AuthenticatedRequest, res: Response): Promise<void> {
        try {
            const { id, venueHistoryId } = req.params;
            await this.activityService.removeVenueAssociation(id, venueHistoryId);
            res.status(204).send();
        } catch (error) {
        if (error instanceof Error && error.message.includes('not found')) {
            res.status(404).json({
                code: 'NOT_FOUND',
                message: error.message,
                details: {},
            });
              return;
          }
          res.status(500).json({
              code: 'INTERNAL_ERROR',
              message: 'An error occurred while removing venue association',
              details: {},
          });
      }
  }

    getRouter(): Router {
        return this.router;
    }
}