import { Router, Response } from 'express';
import { GeocodingService } from '../services/geocoding.service';
import { GeographicAreaService } from '../services/geographic-area.service';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { AuthenticatedRequest } from '../types/express.types';
import { AddressArea } from '../utils/address-parser';
import { z } from 'zod';
import { logger } from '../utils/logger';

// Validation schema for geocoding search
const GeocodingSearchSchema = z.object({
    q: z.string().min(1, 'Address query is required').max(500, 'Address query too long'),
    geographicAreaId: z.string().uuid('Invalid geographic area ID').optional(),
});

export class GeocodingRoutes {
    private router: Router;

    constructor(
        private geocodingService: GeocodingService,
        private geographicAreaService: GeographicAreaService,
        private authMiddleware: AuthMiddleware,
        private authorizationMiddleware: AuthorizationMiddleware
    ) {
        this.router = Router();
        this.initializeRoutes();
    }

    private initializeRoutes() {
        // GET /api/v1/geocoding/search?q=address&geographicAreaId=id
        this.router.get(
            '/search',
            this.authMiddleware.authenticate(),
            this.authorizationMiddleware.requireAuthenticated(),
            ValidationMiddleware.validateQuery(GeocodingSearchSchema),
            this.search.bind(this)
        );
    }

    private async search(req: AuthenticatedRequest, res: Response) {
        try {
            const { q, geographicAreaId } = req.query;
            const areas = await this.getAreas(req, geographicAreaId as string | undefined);
            const results = await this.geocodingService.geocodeAddress(q as string, areas);

            res.status(200).json({ 
                success: true, 
                data: results 
            });
        } catch (error) {
            if (error instanceof Error) {
                if (error.message.includes('required')) {
                    return res.status(400).json({
                        code: 'VALIDATION_ERROR',
                        message: error.message,
                        details: {},
                    });
                }
                if (error.message.includes('Geocoding failed')) {
                    return res.status(502).json({
                        code: 'EXTERNAL_API_ERROR',
                        message: error.message,
                        details: {},
                    });
                }
            }
            res.status(500).json({
                code: 'INTERNAL_ERROR',
                message: 'An error occurred while geocoding address',
                details: {},
            });
        }
    }

    /** The areas only improve the results, so geocoding goes on without them if they cannot be fetched. */
    private async getAreas(req: AuthenticatedRequest, geographicAreaId?: string): Promise<AddressArea[]> {
        if (!geographicAreaId) return [];
        try {
            return await this.geographicAreaService.getLineage(geographicAreaId, req.user?.userId, req.user?.role);
        } catch (error) {
            logger.warn('Geocoding without geographic area:', error instanceof Error ? error.message : error);
            return [];
        }
    }

    getRouter(): Router {
        return this.router;
    }
}
