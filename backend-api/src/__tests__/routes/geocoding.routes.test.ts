import { UserRole } from '@prisma/client';
import { createMockTokenPayload } from '../helpers/token-payload.helper';
import { AuthenticatedRequest } from '../../types/express.types';
import { NextFunction, Response } from 'express';
import request from 'supertest';
import express, { Application } from 'express';
import { GeocodingRoutes } from '../../routes/geocoding.routes';
import { GeocodingService } from '../../services/geocoding.service';
import { AuthMiddleware } from '../../middleware/auth.middleware';
import { AuthorizationMiddleware } from '../../middleware/authorization.middleware';
import { ErrorHandlerMiddleware } from '../../middleware/error-handler.middleware';
import { stub } from '../utils/stub';

jest.mock('../../services/geocoding.service');

describe('GeocodingRoutes', () => {
    let app: Application;
    let mockGeocodingService: jest.Mocked<GeocodingService>;
    let mockGeographicAreaService: { getLineage: jest.Mock };
    let mockAuthMiddleware: jest.Mocked<AuthMiddleware>;
    let mockAuthorizationMiddleware: jest.Mocked<AuthorizationMiddleware>;

    beforeEach(() => {
        app = express();
        app.use(express.json());

        mockGeocodingService = new GeocodingService() as jest.Mocked<GeocodingService>;
        mockGeographicAreaService = { getLineage: jest.fn() };
        mockAuthMiddleware = stub({
            authenticate: jest.fn().mockReturnValue((req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
                req.user = createMockTokenPayload(UserRole.EDITOR);
                next();
            }),
        });
        mockAuthorizationMiddleware = stub({
            requireAuthenticated: jest.fn().mockReturnValue((_req: AuthenticatedRequest, _res: Response, next: NextFunction) => next()),
        });

        const routes = new GeocodingRoutes(
            mockGeocodingService,
            stub(mockGeographicAreaService),
            mockAuthMiddleware,
            mockAuthorizationMiddleware
        );

        app.use('/api/v1/geocoding', routes.getRouter());
        app.use(ErrorHandlerMiddleware.handle());

        jest.clearAllMocks();
    });

    describe('GET /search', () => {
        it('should return geocoding results', async () => {
            const mockResults = [
                {
                    latitude: 40.7128,
                    longitude: -74.0060,
                    displayName: 'New York, NY, USA',
                    address: {
                        city: 'New York',
                        state: 'New York',
                        country: 'USA',
                        postcode: '10001'
                    },
                    boundingBox: [40.7, 40.8, -74.1, -74.0] as [number, number, number, number]
                }
            ];

            mockGeocodingService.geocodeAddress = jest.fn().mockResolvedValue(mockResults);

            const response = await request(app)
                .get('/api/v1/geocoding/search')
                .query({ q: 'New York, NY' });

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.data).toEqual(mockResults);
            expect(mockGeocodingService.geocodeAddress).toHaveBeenCalledWith('New York, NY', []);
            expect(mockGeographicAreaService.getLineage).not.toHaveBeenCalled();
        });

        describe('with a geographic area', () => {
            const geographicAreaId = '550e8400-e29b-41d4-a716-446655440001';
            const search = (id: string) =>
                request(app).get('/api/v1/geocoding/search').query({ q: '1 Main St', geographicAreaId: id });

            beforeEach(() => {
                mockGeocodingService.geocodeAddress = jest.fn().mockResolvedValue([]);
            });

            it('should geocode with the areas that the user may see', async () => {
                const areas = [{ name: 'Toronto', areaType: 'CITY' }];
                mockGeographicAreaService.getLineage.mockResolvedValue(areas);

                expect((await search(geographicAreaId)).status).toBe(200);
                expect(mockGeographicAreaService.getLineage).toHaveBeenCalledWith(geographicAreaId, 'user-1', 'EDITOR');
                expect(mockGeocodingService.geocodeAddress).toHaveBeenCalledWith('1 Main St', areas);
            });

            it('should geocode without the areas if they cannot be fetched', async () => {
                jest.spyOn(console, 'warn').mockImplementationOnce(() => {});
                mockGeographicAreaService.getLineage.mockRejectedValue(new Error('Database error'));

                expect((await search(geographicAreaId)).status).toBe(200);
                expect(mockGeocodingService.geocodeAddress).toHaveBeenCalledWith('1 Main St', []);
            });

            it('should return 400 for an invalid ID', async () => {
                expect((await search('not-a-uuid')).status).toBe(400);
            });
        });

        it('should return 400 for missing query parameter', async () => {
            const response = await request(app)
                .get('/api/v1/geocoding/search');

            expect(response.status).toBe(400);
            expect(response.body.code).toBe('VALIDATION_ERROR');
        });

        it('should return 400 for empty query parameter', async () => {
            const response = await request(app)
                .get('/api/v1/geocoding/search')
                .query({ q: '' });

            expect(response.status).toBe(400);
            expect(response.body.code).toBe('VALIDATION_ERROR');
        });

        it('should return 502 for external API errors', async () => {
            mockGeocodingService.geocodeAddress = jest.fn().mockRejectedValue(
                new Error('Geocoding failed: 500 Internal Server Error')
            );

            const response = await request(app)
                .get('/api/v1/geocoding/search')
                .query({ q: 'Invalid Address' });

            expect(response.status).toBe(502);
            expect(response.body.code).toBe('EXTERNAL_API_ERROR');
        });

        it('should return 500 for unexpected errors', async () => {
            mockGeocodingService.geocodeAddress = jest.fn().mockRejectedValue(
                new Error('Unexpected error')
            );

            const response = await request(app)
                .get('/api/v1/geocoding/search')
                .query({ q: 'Test Address' });

            expect(response.status).toBe(500);
            expect(response.body.code).toBe('INTERNAL_ERROR');
        });

        it('should return empty array when no results found', async () => {
            mockGeocodingService.geocodeAddress = jest.fn().mockResolvedValue([]);

            const response = await request(app)
                .get('/api/v1/geocoding/search')
                .query({ q: 'Nonexistent Place' });

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.data).toEqual([]);
        });
    });
});
