import { Response, NextFunction } from 'express';
import { User } from '@prisma/client';
import { AuthService } from '../services/auth.service';
import type { OAuthService } from '../services/oauth.service';
import { AuthenticatedRequest } from '../types/express.types';
import { TokenPayload } from '../types/auth.types';
import { UserRepository } from '../repositories/user.repository';
import { hasScope, OAUTH_ACCESS_TOKEN_USE, WRITE_SCOPE, SUPPORTED_SCOPES } from '../utils/oauth.utils';
import { mcpResourceUrl, sameResource } from '../utils/public-url';
import { routeAccess } from '../mcp/tool-catalog';

type Rejection = { status: number; code: string; message: string; header?: string };

/** Whether the request may proceed with this token, or why not. */
type Resolution = { payload: TokenPayload; user: User } | { rejection: Rejection };

export function isOAuthAccessToken(payload: Pick<TokenPayload, 'token_use'> | undefined): boolean {
    return payload?.token_use === OAUTH_ACCESS_TOKEN_USE;
}

export class AuthMiddleware {
    constructor(
        private authService: AuthService,
        private userRepository: UserRepository,
        private oauthService?: OAuthService
    ) { }

    /**
     * Checks a bearer token: a web app session token, or an OAuth access token (see .kiro/specs/mcp-server/design.md).
     * For OAuth tokens, `method` and `path` decide whether the token's scopes allow the request.
     */
    async resolveToken(token: string, method?: string, path?: string): Promise<Resolution> {
        let payload: TokenPayload;
        try {
            payload = this.authService.validateAccessToken(token);
        } catch {
            return { rejection: { status: 401, code: 'UNAUTHORIZED', message: 'Invalid or expired token' } };
        }

        // CRITICAL: Reject password reset tokens for regular API access
        if ('purpose' in payload && (payload as { purpose?: string }).purpose === 'password_reset') {
            return { rejection: { status: 403, code: 'FORBIDDEN', message: 'Password reset tokens cannot be used for API access' } };
        }

        const oauth = isOAuthAccessToken(payload);
        if (oauth) {
            const audiences = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
            if (!audiences.some((aud) => sameResource(aud, mcpResourceUrl()))) {
                return { rejection: { status: 401, code: 'UNAUTHORIZED', message: 'The access token was not issued for this server' } };
            }
        }

        // Validate that the user still exists in the database
        const user = await this.userRepository.findById(payload.userId);
        if (!user) {
            return { rejection: { status: 401, code: 'UNAUTHORIZED', message: 'User no longer exists' } };
        }

        // Validate token against lastInvalidationTimestamp
        if (user.lastInvalidationTimestamp && payload.iat) {
            const tokenIssuedAt = new Date(payload.iat * 1000); // Convert Unix timestamp to Date
            if (tokenIssuedAt < user.lastInvalidationTimestamp) {
                return { rejection: { status: 401, code: 'TOKEN_INVALIDATED', message: 'Token has been invalidated. Please log in again.' } };
            }
        }

        if (oauth) {
            if (!payload.gid || !this.oauthService || !(await this.oauthService.isGrantActive(payload.gid, user))) {
                return { rejection: { status: 401, code: 'TOKEN_REVOKED', message: 'Access for this app was revoked. Connect it again.' } };
            }
            if (method && !hasScope(payload.scope, WRITE_SCOPE) && routeAccess(method, path ?? '') !== 'read') {
                return {
                    rejection: {
                        status: 403,
                        code: 'INSUFFICIENT_SCOPE',
                        message: `This app was only given read access. Reconnect it with the ${WRITE_SCOPE} scope to make changes.`,
                        header: `Bearer error="insufficient_scope", scope="${SUPPORTED_SCOPES.join(' ')}"`,
                    },
                };
            }
        }

        return { payload, user };
    }

    /**
     * Middleware to authenticate requests using JWT tokens
     * Validates the token from Authorization header and attaches user info to request
     */
    authenticate() {
        return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
            try {
                // Get token from Authorization header
                const authHeader = req.headers.authorization;
                if (!authHeader) {
                    return res.status(401).json({
                        code: 'UNAUTHORIZED',
                        message: 'Missing authorization header',
                        details: {},
                    });
                }

                // Extract token from "Bearer <token>" format
                const parts = authHeader.split(' ');
                if (parts.length !== 2 || parts[0] !== 'Bearer') {
                    return res.status(401).json({
                        code: 'UNAUTHORIZED',
                        message: 'Invalid authorization header format. Expected: Bearer <token>',
                        details: {},
                    });
                }

                const path = (req.originalUrl ?? '').split('?')[0];
                const resolution = await this.resolveToken(parts[1], req.method, path);
                if ('rejection' in resolution) {
                    const { status, code, message, header } = resolution.rejection;
                    if (header) res.setHeader?.('WWW-Authenticate', header);
                    return res.status(status).json({ code, message, details: {} });
                }

                const { payload } = resolution;
                req.user = payload;

                // Extract authorization info from token payload
                req.authorizationInfo = {
                    hasGeographicRestrictions: payload.hasGeographicRestrictions,
                    authorizedAreaIds: payload.authorizedAreaIds,
                    readOnlyAreaIds: payload.readOnlyAreaIds,
                };

                next();
            } catch {
                return res.status(401).json({
                    code: 'UNAUTHORIZED',
                    message: 'Authentication failed',
                    details: {},
                });
            }
        };
    }

    /**
     * Optional authentication middleware
     * Attaches user info if token is present, but doesn't fail if missing
     */
    optionalAuthenticate() {
        return async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
            try {
                const authHeader = req.headers.authorization;
                if (!authHeader) {
                    return next();
                }

                const parts = authHeader.split(' ');
                if (parts.length === 2 && parts[0] === 'Bearer') {
                    const resolution = await this.resolveToken(parts[1]);
                    if ('payload' in resolution) {
                        const { payload } = resolution;
                        req.user = payload;

                        // Extract authorization info from token payload
                        req.authorizationInfo = {
                            hasGeographicRestrictions: payload.hasGeographicRestrictions,
                            authorizedAreaIds: payload.authorizedAreaIds,
                            readOnlyAreaIds: payload.readOnlyAreaIds,
                        };
                    }
                    // Ignore invalid tokens for optional auth
                }

                next();
            } catch {
                next();
            }
        };
    }

    /**
     * Refuses OAuth access tokens: for routes only the user themself may use in the web app, such as approving an
     * app's access. Use after authenticate().
     */
    requireSessionToken() {
        return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
            if (isOAuthAccessToken(req.user)) {
                return res.status(403).json({
                    code: 'SESSION_REQUIRED',
                    message: 'This can only be done in the Cultivate web app, not by a connected app',
                    details: {},
                });
            }
            next();
        };
    }
}
