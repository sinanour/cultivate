import { Router, Response } from 'express';
import { MapDataService } from '../services/map-data.service';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { parseFilterParameters, ParsedFilterRequest } from '../middleware/filter-parser.middleware';
import {
    MapActivityMarkersQuerySchema,
    MapParticipantHomeMarkersQuerySchema,
    MapVenueMarkersQuerySchema,
} from '../utils/validation.schemas';
import { ActivityStatus } from '../utils/constants';
import { AuthenticatedRequest } from '../types/express.types';
import { normalizeArrayParam, stringParam } from '../utils/query-params.utils';

// Extend AuthenticatedRequest to include parsed filter
interface MapDataRequest extends AuthenticatedRequest, ParsedFilterRequest { }

/** A date from filter[name] or, for backward compatibility, the top-level parameter. */
const dateParam = (fromFilter: unknown, fromQuery: unknown): Date | undefined => {
    const value = stringParam(fromFilter) ?? stringParam(fromQuery);
    return value ? new Date(value) : undefined;
};

export class MapDataRoutes {
    private router: Router;

    constructor(
        private mapDataService: MapDataService,
        private authMiddleware: AuthMiddleware,
        private authorizationMiddleware: AuthorizationMiddleware
    ) {
        this.router = Router();
        this.initializeRoutes();
    }

    private initializeRoutes() {
        this.router.get(
            '/activities',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireAuthenticated(),
            parseFilterParameters,
            ValidationMiddleware.validateQuery(MapActivityMarkersQuerySchema),
            this.getActivityMarkers.bind(this)
        );

        this.router.get(
            '/activities/:id/popup',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireAuthenticated(),
            this.getActivityPopupContent.bind(this)
        );

        this.router.get(
            '/participant-homes',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireAuthenticated(),
            parseFilterParameters,
            ValidationMiddleware.validateQuery(MapParticipantHomeMarkersQuerySchema),
            this.getParticipantHomeMarkers.bind(this)
        );

        this.router.get(
            '/participant-homes/:venueId/popup',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireAuthenticated(),
            this.getParticipantHomePopupContent.bind(this)
        );

        this.router.get(
            '/venues',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireAuthenticated(),
            parseFilterParameters,
            ValidationMiddleware.validateQuery(MapVenueMarkersQuerySchema),
            this.getVenueMarkers.bind(this)
        );

        this.router.get(
            '/venues/:id/popup',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireAuthenticated(),
            this.getVenuePopupContent.bind(this)
        );
    }

    private async getActivityMarkers(req: MapDataRequest, res: Response) {
        const query = req.query;
        const filter = req.parsedFilter || {};


        // Extract pagination parameters
        const page = query.page ? parseInt(query.page as string, 10) : 1;
        const limit = query.limit ? parseInt(query.limit as string, 10) : 100;

        // Extract bounding box if provided
        const boundingBox = (query.minLat !== undefined && query.maxLat !== undefined &&
            query.minLon !== undefined && query.maxLon !== undefined) ? {
            minLat: parseFloat(query.minLat as string),
            maxLat: parseFloat(query.maxLat as string),
            minLon: parseFloat(query.minLon as string),
            maxLon: parseFloat(query.maxLon as string),
        } : undefined;

        // Convert query to filters
        // Support both top-level parameters (backward compatibility) and filter[] syntax
        const filters = {
            geographicAreaIds: normalizeArrayParam(filter.geographicAreaIds || query.geographicAreaIds),
            activityCategoryIds: normalizeArrayParam(filter.activityCategoryIds || query.activityCategoryIds),
            activityTypeIds: normalizeArrayParam(filter.activityTypeIds || query.activityTypeIds),
            venueIds: normalizeArrayParam(filter.venueIds || query.venueIds),
            populationIds: normalizeArrayParam(filter.populationIds || query.populationIds),
            roleIds: normalizeArrayParam(filter.roleIds || query.roleIds),
            ageCohorts: normalizeArrayParam(filter.ageCohorts || query.ageCohorts),
            startDate: dateParam(filter.startDate, query.startDate),
            endDate: dateParam(filter.endDate, query.endDate),
            status: (filter.status || query.status) as ActivityStatus | undefined,
        };

        const result = await this.mapDataService.getActivityMarkers(
            filters,
            req.user!.userId,
            boundingBox,
            page,
            limit
        );

        // Set cache headers
        res.set('Cache-Control', 'public, max-age=60');

        res.json({
            success: true,
            data: result.data,
            pagination: result.pagination,
        });
    }

    private async getActivityPopupContent(req: MapDataRequest, res: Response) {
        const { id } = req.params;

        const popupContent = await this.mapDataService.getActivityPopupContent(
            id,
            req.user!.userId
        );

        if (!popupContent) {
            return res.status(404).json({
                code: 'NOT_FOUND',
                message: 'Activity not found or access denied',
            });
        }

        res.json({
            success: true,
            data: popupContent,
        });
    }

    private async getParticipantHomeMarkers(req: MapDataRequest, res: Response) {
        const query = req.query;
        const filter = req.parsedFilter || {};


        // Extract pagination parameters
        const page = query.page ? parseInt(query.page as string, 10) : 1;
        const limit = query.limit ? parseInt(query.limit as string, 10) : 100;

        // Extract bounding box if provided
        const boundingBox = (query.minLat !== undefined && query.maxLat !== undefined &&
            query.minLon !== undefined && query.maxLon !== undefined) ? {
            minLat: parseFloat(query.minLat as string),
            maxLat: parseFloat(query.maxLat as string),
            minLon: parseFloat(query.minLon as string),
            maxLon: parseFloat(query.maxLon as string),
        } : undefined;

        // Support both top-level parameters (backward compatibility) and filter[] syntax
        const filters = {
            geographicAreaIds: normalizeArrayParam(filter.geographicAreaIds || query.geographicAreaIds),
            populationIds: normalizeArrayParam(filter.populationIds || query.populationIds),
            roleIds: normalizeArrayParam(filter.roleIds || query.roleIds),
            ageCohorts: normalizeArrayParam(filter.ageCohorts || query.ageCohorts),
            startDate: dateParam(filter.startDate, query.startDate),
            endDate: dateParam(filter.endDate, query.endDate),
        };

        const result = await this.mapDataService.getParticipantHomeMarkers(
            filters,
            req.user!.userId,
            boundingBox,
            page,
            limit
        );

        // Set cache headers
        res.set('Cache-Control', 'public, max-age=60');

        res.json({
            success: true,
            data: result.data,
            pagination: result.pagination,
        });
    }

    private async getParticipantHomePopupContent(req: MapDataRequest, res: Response) {
        const { venueId } = req.params;

        const popupContent = await this.mapDataService.getParticipantHomePopupContent(
            venueId,
            req.user!.userId
        );

        if (!popupContent) {
            return res.status(404).json({
                code: 'NOT_FOUND',
                message: 'Venue not found or access denied',
            });
        }

        res.json({
            success: true,
            data: popupContent,
        });
    }

    private async getVenueMarkers(req: MapDataRequest, res: Response) {
        const query = req.query;
        const filter = req.parsedFilter || {};


        // Extract pagination parameters
        const page = query.page ? parseInt(query.page as string, 10) : 1;
        const limit = query.limit ? parseInt(query.limit as string, 10) : 100;

        // Extract bounding box if provided
        const boundingBox = (query.minLat !== undefined && query.maxLat !== undefined &&
            query.minLon !== undefined && query.maxLon !== undefined) ? {
            minLat: parseFloat(query.minLat as string),
            maxLat: parseFloat(query.maxLat as string),
            minLon: parseFloat(query.minLon as string),
            maxLon: parseFloat(query.maxLon as string),
        } : undefined;

        // Support both top-level parameters (backward compatibility) and filter[] syntax
        const filters = {
            geographicAreaIds: normalizeArrayParam(filter.geographicAreaIds || query.geographicAreaIds),
            roleIds: normalizeArrayParam(filter.roleIds || query.roleIds), // Accept but will be ignored by service
            ageCohorts: normalizeArrayParam(filter.ageCohorts || query.ageCohorts), // Accept but will be ignored by service
        };

        const result = await this.mapDataService.getVenueMarkers(
            filters,
            req.user!.userId,
            boundingBox,
            page,
            limit
        );

        // Set cache headers
        res.set('Cache-Control', 'public, max-age=60');

        res.json({
            success: true,
            data: result.data,
            pagination: result.pagination,
        });
    }

    private async getVenuePopupContent(req: MapDataRequest, res: Response) {
        const { id } = req.params;

        const popupContent = await this.mapDataService.getVenuePopupContent(
            id,
            req.user!.userId
        );

        if (!popupContent) {
            return res.status(404).json({
                code: 'NOT_FOUND',
                message: 'Venue not found or access denied',
            });
        }

        res.json({
            success: true,
            data: popupContent,
        });
    }

    getRouter(): Router {
        return this.router;
    }
}
