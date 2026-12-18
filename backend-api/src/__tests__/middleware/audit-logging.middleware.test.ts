import { Response, NextFunction } from 'express';
import { AuditLoggingMiddleware } from '../../middleware/audit-logging.middleware';
import { AuditLogRepository } from '../../repositories/audit-log.repository';
import { AuthenticatedRequest } from '../../types/express.types';
import { createMockTokenPayload } from '../helpers/token-payload.helper';
import { UserRole } from '@prisma/client';
import { stub } from '../utils/stub';

jest.mock('../../repositories/audit-log.repository');

describe('AuditLoggingMiddleware', () => {
    let middleware: AuditLoggingMiddleware;
    let mockAuditRepo: jest.Mocked<AuditLogRepository>;
    let mockRequest: Partial<AuthenticatedRequest>;
    let mockResponse: Partial<Response>;
    let mockNext: NextFunction;

    beforeEach(() => {
        mockAuditRepo = new AuditLogRepository(stub()) as jest.Mocked<AuditLogRepository>;
        middleware = new AuditLoggingMiddleware(mockAuditRepo);

        mockRequest = {
            method: 'POST',
            path: '/api/activities',
            body: { name: 'Test Activity' },
            params: { id: 'activity-1' },
            user: createMockTokenPayload(UserRole.EDITOR),
            ip: '127.0.0.1',
        };

        const sendFn = jest.fn();
        mockResponse = {
            statusCode: 200,
            send: sendFn,
        };

        mockNext = jest.fn();
        jest.clearAllMocks();
    });

    describe('logEntityModification', () => {
        it('should log successful entity modifications', (done) => {
            mockAuditRepo.create = jest.fn().mockResolvedValue({});

            const handler = middleware.logEntityModification('ACTIVITY');
            handler(mockRequest as AuthenticatedRequest, mockResponse as Response, mockNext);

            expect(mockNext).toHaveBeenCalled();

            // Simulate response being sent
            const originalSend = mockResponse.send as jest.Mock;
            mockResponse.statusCode = 201;
            originalSend('response data');

            // Give async logging time to complete
            setTimeout(() => {
                expect(mockAuditRepo.create).toHaveBeenCalledWith(
                    expect.objectContaining({
                        userId: 'user-1',
                        actionType: 'POST_ACTIVITY',
                        entityType: 'ACTIVITY',
                    })
                );
                done();
            }, 100);
        });

        it('should not log failed requests', (done) => {
            mockAuditRepo.create = jest.fn().mockResolvedValue({});

            const handler = middleware.logEntityModification('ACTIVITY');
            handler(mockRequest as AuthenticatedRequest, mockResponse as Response, mockNext);

            expect(mockNext).toHaveBeenCalled();

            // Simulate error response
            const originalSend = mockResponse.send as jest.Mock;
            mockResponse.statusCode = 400;
            originalSend('error data');

            // Audit log should not be created for failed requests
            setTimeout(() => {
                expect(mockAuditRepo.create).not.toHaveBeenCalled();
                done();
            }, 100);
        });

        it('should not log unauthenticated requests', (done) => {
            mockRequest.user = undefined;
            mockAuditRepo.create = jest.fn().mockResolvedValue({});

            const handler = middleware.logEntityModification('ACTIVITY');
            handler(mockRequest as AuthenticatedRequest, mockResponse as Response, mockNext);

            expect(mockNext).toHaveBeenCalled();

            const originalSend = mockResponse.send as jest.Mock;
            mockResponse.statusCode = 200;
            originalSend('response data');

            setTimeout(() => {
                expect(mockAuditRepo.create).not.toHaveBeenCalled();
                done();
            }, 100);
        });
    });

    describe('logAuthenticationEvent', () => {
        it('should log successful authentication events', (done) => {
            mockAuditRepo.create = jest.fn().mockResolvedValue({});

            const handler = middleware.logAuthenticationEvent('LOGIN');
            handler(mockRequest as AuthenticatedRequest, mockResponse as Response, mockNext);

            expect(mockNext).toHaveBeenCalled();

            const originalSend = mockResponse.send as jest.Mock;
            mockResponse.statusCode = 200;
            // Send proper login response structure with user ID
            const loginResponse = JSON.stringify({
                success: true,
                data: {
                    user: {
                        id: 'user-1',
                        email: 'test@example.com',
                        role: 'EDITOR'
                    },
                    accessToken: 'token',
                    refreshToken: 'refresh'
                }
            });
            originalSend(loginResponse);

            setTimeout(() => {
                expect(mockAuditRepo.create).toHaveBeenCalledWith(
                    expect.objectContaining({
                        userId: 'user-1',
                        actionType: 'LOGIN',
                        entityType: 'AUTH',
                    })
                );
                done();
            }, 100);
        });

        it('should not log failed authentication attempts', (done) => {
            mockAuditRepo.create = jest.fn().mockResolvedValue({});

            const handler = middleware.logAuthenticationEvent('LOGIN');
            handler(mockRequest as AuthenticatedRequest, mockResponse as Response, mockNext);

            expect(mockNext).toHaveBeenCalled();

            const originalSend = mockResponse.send as jest.Mock;
            mockResponse.statusCode = 401;
            originalSend('error data');

            setTimeout(() => {
                expect(mockAuditRepo.create).not.toHaveBeenCalled();
                done();
            }, 100);
        });

        it('should log LOGOUT events using authenticated user', (done) => {
            mockAuditRepo.create = jest.fn().mockResolvedValue({});

            const handler = middleware.logAuthenticationEvent('LOGOUT');
            handler(mockRequest as AuthenticatedRequest, mockResponse as Response, mockNext);

            expect(mockNext).toHaveBeenCalled();

            const originalSend = mockResponse.send as jest.Mock;
            mockResponse.statusCode = 200;
            originalSend(JSON.stringify({ success: true }));

            setTimeout(() => {
                expect(mockAuditRepo.create).toHaveBeenCalledWith(
                    expect.objectContaining({
                        userId: 'user-1',
                        actionType: 'LOGOUT',
                        entityType: 'AUTH',
                    })
                );
                done();
            }, 100);
        });

        it('should log REFRESH events by extracting userId from refresh token', (done) => {
            // Create a mock JWT refresh token with userId
            const mockRefreshToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiJ1c2VyLTEyMyIsImlhdCI6MTYxNjIzOTAyMn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
            mockRequest.body = { refreshToken: mockRefreshToken };
            mockRequest.user = undefined; // No authenticated user in request
            mockAuditRepo.create = jest.fn().mockResolvedValue({});

            const handler = middleware.logAuthenticationEvent('REFRESH');
            handler(mockRequest as AuthenticatedRequest, mockResponse as Response, mockNext);

            expect(mockNext).toHaveBeenCalled();

            const originalSend = mockResponse.send as jest.Mock;
            mockResponse.statusCode = 200;
            originalSend(JSON.stringify({
                success: true,
                data: {
                    accessToken: 'new-access-token',
                    refreshToken: 'new-refresh-token'
                }
            }));

            setTimeout(() => {
                expect(mockAuditRepo.create).toHaveBeenCalledWith(
                    expect.objectContaining({
                        userId: 'user-123',
                        actionType: 'REFRESH',
                        entityType: 'AUTH',
                    })
                );
                done();
            }, 100);
        });
    });

    describe('logRoleChange', () => {
        it('should log role changes', (done) => {
            mockRequest.body = { role: UserRole.ADMINISTRATOR, oldRole: UserRole.EDITOR };
            mockAuditRepo.create = jest.fn().mockResolvedValue({});

            const handler = middleware.logRoleChange();
            handler(mockRequest as AuthenticatedRequest, mockResponse as Response, mockNext);

            expect(mockNext).toHaveBeenCalled();

            const originalSend = mockResponse.send as jest.Mock;
            mockResponse.statusCode = 200;
            originalSend('response data');

            setTimeout(() => {
                expect(mockAuditRepo.create).toHaveBeenCalledWith(
                    expect.objectContaining({
                        actionType: 'ROLE_CHANGE',
                        entityType: 'USER',
                    })
                );
                done();
            }, 100);
        });
    });
});
