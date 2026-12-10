import { NextFunction, Response, Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../middleware/authorization.middleware';
import { smartRateLimiter } from '../middleware/rate-limit.middleware';
import { ExportService } from '../services/export.service';
import { GeographicScope } from '../services/geographic-scope.service';
import { AuthenticatedRequest } from '../types/express.types';
import { extractAuthorizationContext } from '../utils/auth.utils';
import { generateCSVFilename } from '../utils/csv.utils';
import { QUERY_PARAMS } from '../utils/query-params.utils';

/** Makes Excel read the file as UTF-8. */
const BYTE_ORDER_MARK = '\uFEFF';

/**
 * GET /venues/export, /participants/export, /activities/export and /activities/participation/export.
 * Each is confined to the caller's geographic scope and the optional geographicAreaId query parameter
 * (the global geographic filter).
 */
export class ExportRoutes {
    private router = Router();

    constructor(
        private exportService: ExportService,
        private prisma: PrismaClient,
        private authMiddleware: AuthMiddleware,
        private authorizationMiddleware: AuthorizationMiddleware
    ) {
        const s = this.exportService;
        this.register('/venues/export', 'venues', (scope) => s.venuesCsv(scope));
        this.register('/participants/export', 'participants', (scope) => s.participantsCsv(scope));
        this.register('/activities/export', 'activities', (scope) => s.activitiesCsv(scope));
        this.register('/activities/participation/export', 'activity-participation', (scope) => s.participationCsv(scope));
    }

    private register(path: string, name: string, csv: (scope: GeographicScope) => Promise<string>) {
        this.router.get(
            path,
            this.authMiddleware.authenticate(),
            smartRateLimiter,
            this.authorizationMiddleware.requireAuthenticated(),
            async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
                try {
                    const areaId = req.query[QUERY_PARAMS.GEOGRAPHIC_AREA_ID];
                    const scope = await GeographicScope.resolve(
                        this.prisma,
                        extractAuthorizationContext(req),
                        typeof areaId === 'string' && areaId ? areaId : undefined
                    );
                    const body = await csv(scope);
                    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
                    res.setHeader('Content-Disposition', `attachment; filename="${generateCSVFilename(name)}"`);
                    res.send(`${BYTE_ORDER_MARK}${body}`);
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
