import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AuthMiddleware } from '../middleware/auth.middleware';
import { ValidationMiddleware } from '../middleware/validation.middleware';
import { oauthRateLimiter } from '../middleware/rate-limit.middleware';
import { AuthorizeRequestError, OAuthError, OAuthService } from '../services/oauth.service';
import { AuthenticatedRequest } from '../types/express.types';
import { sendCaughtError } from '../middleware/error-handler.middleware';
import { SUPPORTED_SCOPES, TOKEN_ENDPOINT_AUTH_METHODS } from '../utils/oauth.utils';
import { frontendUrl, mcpResourceUrl, publicUrl } from '../utils/public-url';
import { logger } from '../utils/logger';

export const DecisionSchema = z.object({
    approve: z.boolean(),
    scopes: z.array(z.enum(SUPPORTED_SCOPES)).optional(),
});

/** RFC 8414 Authorization Server Metadata. */
export function authorizationServerMetadata() {
    const issuer = publicUrl();
    return {
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: `${issuer}/oauth/token`,
        registration_endpoint: `${issuer}/oauth/register`,
        revocation_endpoint: `${issuer}/oauth/revoke`,
        scopes_supported: [...SUPPORTED_SCOPES],
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_methods_supported: [...TOKEN_ENDPOINT_AUTH_METHODS],
        revocation_endpoint_auth_methods_supported: [...TOKEN_ENDPOINT_AUTH_METHODS],
        code_challenge_methods_supported: ['S256'],
        authorization_response_iss_parameter_supported: true,
        service_documentation: `${issuer}/api/v1/docs`,
    };
}

/** RFC 9728 Protected Resource Metadata for the MCP endpoint. */
export function protectedResourceMetadata() {
    return {
        resource: mcpResourceUrl(),
        authorization_servers: [publicUrl()],
        scopes_supported: [...SUPPORTED_SCOPES],
        bearer_methods_supported: ['header'],
        resource_name: 'Cultivate',
        resource_documentation: `${publicUrl()}/api/v1/docs`,
    };
}

const escapeHtml = (text: string) =>
    text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The page shown when an authorization request cannot be sent back to the app. */
function errorPage(res: Response, message: string) {
    res.status(400)
        .set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
        .set('Cache-Control', 'no-store')
        .type('html')
        .send(
            `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
            `<title>Cannot connect app · Cultivate</title></head>` +
            `<body style="font-family: system-ui, sans-serif; max-width: 36rem; margin: 4rem auto; padding: 0 1rem; line-height: 1.5">` +
            `<h1 style="font-size: 1.4rem">This app cannot be connected</h1><p>${escapeHtml(message)}</p>` +
            `<p>Try connecting again from the app. If it keeps happening, the app may not be set up correctly for Cultivate.</p>` +
            `</body></html>`
        );
}

function oauthErrorResponse(res: Response, error: unknown, basicAuthUsed = false) {
    if (error instanceof OAuthError) {
        if (error.status === 401 && basicAuthUsed) res.set('WWW-Authenticate', 'Basic realm="Cultivate"');
        return res.status(error.status).set('Cache-Control', 'no-store').json({ error: error.error, error_description: error.description });
    }
    logger.error('OAuth request failed:', error);
    return res.status(500).set('Cache-Control', 'no-store').json({ error: 'server_error', error_description: 'An unexpected error occurred' });
}

/**
 * The OAuth 2.1 authorization server: discovery documents and /oauth/* (public, mounted at the root), and the consent
 * and connected-app routes the web app uses (/api/v1/oauth, session tokens only). See .kiro/specs/mcp-server/design.md.
 */
export class OAuthRoutes {
    readonly publicRouter = Router();
    readonly apiRouter = Router();

    constructor(
        private oauthService: OAuthService,
        private authMiddleware: AuthMiddleware
    ) {
        this.initializePublicRoutes();
        this.initializeApiRoutes();
    }

    private initializePublicRoutes() {
        const r = this.publicRouter;
        const prm = (_req: Request, res: Response) => res.json(protectedResourceMetadata());
        r.get('/.well-known/oauth-protected-resource', prm);
        r.get('/.well-known/oauth-protected-resource/mcp', prm);
        r.get('/.well-known/oauth-authorization-server', (_req, res) => res.json(authorizationServerMetadata()));

        r.post('/oauth/register', oauthRateLimiter, async (req: Request, res: Response) => {
            try {
                const client = await this.oauthService.registerClient(req.body);
                res.status(201).set('Cache-Control', 'no-store').json(client);
            } catch (error) {
                oauthErrorResponse(res, error);
            }
        });

        r.get('/oauth/authorize', oauthRateLimiter, async (req: Request, res: Response) => {
            try {
                const { requestId } = await this.oauthService.startAuthorization(req.query);
                res.redirect(302, `${frontendUrl()}/connect?request=${encodeURIComponent(requestId)}`);
            } catch (error) {
                if (error instanceof AuthorizeRequestError) return errorPage(res, error.description);
                const target = error as OAuthError & { redirectUri?: string; state?: string };
                if (error instanceof OAuthError && target.redirectUri) {
                    return res.redirect(302, OAuthService.errorRedirect(target.redirectUri, target.error, target.description, target.state));
                }
                logger.error('OAuth authorization request failed:', error);
                errorPage(res, 'Something went wrong on the server.');
            }
        });

        r.post('/oauth/token', oauthRateLimiter, async (req: Request, res: Response) => {
            const basic = !!req.headers.authorization?.startsWith('Basic ');
            try {
                const body = (req.body ?? {}) as Record<string, unknown>;
                const client = await this.oauthService.authenticateClient(req.headers.authorization, body);
                let tokens;
                if (body.grant_type === 'authorization_code') tokens = await this.oauthService.exchangeCode(client, body);
                else if (body.grant_type === 'refresh_token') tokens = await this.oauthService.refresh(client, body);
                else throw new OAuthError('unsupported_grant_type', 'Supported grant types: authorization_code, refresh_token');
                res.status(200).set('Cache-Control', 'no-store').set('Pragma', 'no-cache').json(tokens);
            } catch (error) {
                oauthErrorResponse(res, error, basic);
            }
        });

        r.post('/oauth/revoke', oauthRateLimiter, async (req: Request, res: Response) => {
            const basic = !!req.headers.authorization?.startsWith('Basic ');
            try {
                const body = (req.body ?? {}) as Record<string, unknown>;
                const client = await this.oauthService.authenticateClient(req.headers.authorization, body);
                await this.oauthService.revoke(client, typeof body.token === 'string' ? body.token : undefined);
                // RFC 7009 2.2: success whether or not the token was valid
                res.status(200).set('Cache-Control', 'no-store').json({});
            } catch (error) {
                oauthErrorResponse(res, error, basic);
            }
        });
    }

    private initializeApiRoutes() {
        const r = this.apiRouter;
        const guards = [this.authMiddleware.authenticate(), this.authMiddleware.requireSessionToken()];
        const handle =
            (fn: (req: AuthenticatedRequest) => Promise<unknown>) =>
                async (req: AuthenticatedRequest, res: Response, _next: NextFunction) => {
                    try {
                        res.status(200).json({ success: true, data: await fn(req) });
                    } catch (error) {
                        sendCaughtError(res, error);
                    }
                };

        // GET /api/v1/oauth/requests/:id — what the consent page shows
        r.get('/requests/:id', ...guards, handle((req) => this.oauthService.describeRequest(req.params.id, req.user!)));

        // POST /api/v1/oauth/requests/:id/decision — allow or deny; returns where to send the browser
        r.post(
            '/requests/:id/decision',
            ...guards,
            ValidationMiddleware.validateBody(DecisionSchema),
            handle(async (req) => {
                const { approve, scopes } = req.body as z.infer<typeof DecisionSchema>;
                return { redirectTo: await this.oauthService.decide(req.params.id, req.user!, approve, scopes) };
            })
        );

        // GET /api/v1/oauth/grants — the user's connected apps
        r.get('/grants', ...guards, handle((req) => this.oauthService.listGrants(req.user!.userId)));

        // DELETE /api/v1/oauth/grants/:id — disconnect an app
        r.delete(
            '/grants/:id',
            ...guards,
            handle(async (req) => {
                await this.oauthService.revokeGrant(req.user!.userId, req.params.id);
                return { revoked: true };
            })
        );
    }
}
