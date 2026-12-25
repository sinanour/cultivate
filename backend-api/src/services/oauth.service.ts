import { OAuthClient, OAuthGrant, PrismaClient, User, UserRole } from '@prisma/client';
import { AuthService } from './auth.service';
import { GeographicAuthorizationService } from './geographic-authorization.service';
import { NotFoundError } from '../types/errors.types';
import { TokenPayload } from '../types/auth.types';
import {
    formatScope,
    isValidCodeChallenge,
    OAUTH_ACCESS_TOKEN_USE,
    parseScope,
    randomToken,
    READ_SCOPE,
    redirectUriMatches,
    redirectUriProblem,
    safeEqual,
    sha256Hex,
    TOKEN_ENDPOINT_AUTH_METHODS,
    TokenEndpointAuthMethod,
    verifyPkce,
    WRITE_SCOPE,
} from '../utils/oauth.utils';
import { mcpResourceUrl, publicUrl, sameResource } from '../utils/public-url';
import { logger } from '../utils/logger';

/** An OAuth error response (RFC 6749 5.2, RFC 7591 3.2.2). */
export class OAuthError extends Error {
    constructor(
        public error: string,
        public description: string,
        public status = 400
    ) {
        super(description);
        this.name = 'OAuthError';
    }
}

/**
 * An /oauth/authorize request that cannot go back to the client: unknown client or redirect URI. Shown to the user,
 * never redirected (otherwise anyone could use the server as an open redirector).
 */
export class AuthorizeRequestError extends Error {
    constructor(public description: string) {
        super(description);
        this.name = 'AuthorizeRequestError';
    }
}

export interface TokenResponse {
    access_token: string;
    token_type: 'Bearer';
    expires_in: number;
    refresh_token: string;
    scope: string;
}

export interface AuthorizeParams {
    client_id?: unknown;
    redirect_uri?: unknown;
    response_type?: unknown;
    code_challenge?: unknown;
    code_challenge_method?: unknown;
    scope?: unknown;
    state?: unknown;
    resource?: unknown;
}

export interface ConsentRequest {
    id: string;
    client: { id: string; name: string; uri: string | null; logoUri: string | null };
    redirectHost: string;
    requestedScopes: string[];
    /** What this user may grant: write access needs a role that can change data */
    grantableScopes: string[];
    expiresAt: Date;
}

export interface ConnectedApp {
    id: string;
    clientName: string;
    clientUri: string | null;
    scopes: string[];
    createdAt: Date;
    lastUsedAt: Date | null;
}

const REQUEST_TTL_MS = 10 * 60 * 1000;
const CODE_TTL_MS = 60 * 1000;
const LAST_USED_RESOLUTION_MS = 60 * 1000;
const MAX_REDIRECT_URIS = 20;
const MAX_URI_LENGTH = 2000;

const ROLES_THAT_CAN_WRITE: UserRole[] = [UserRole.ADMINISTRATOR, UserRole.EDITOR];

const str = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined;

function seconds(envName: string, fallback: number): number {
    const value = Number(process.env[envName]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Whether a "sign out everywhere" or password change happened after the grant was made, which ends it. */
function invalidatedSince(user: Pick<User, 'lastInvalidationTimestamp'>, grant: Pick<OAuthGrant, 'createdAt'>): boolean {
    return !!user.lastInvalidationTimestamp && grant.createdAt < user.lastInvalidationTimestamp;
}

/**
 * The OAuth 2.1 authorization server for MCP clients: dynamic client registration, the authorization code grant with
 * PKCE, rotating refresh tokens, revocation, and the users' connected apps. See .kiro/specs/mcp-server/design.md.
 */
export class OAuthService {
    constructor(
        private prisma: PrismaClient,
        private authService: AuthService,
        private geographicAuthorizationService?: GeographicAuthorizationService
    ) { }

    get accessTokenTtl(): number {
        return seconds('OAUTH_ACCESS_TOKEN_TTL', 3600);
    }

    get refreshTokenTtl(): number {
        return seconds('OAUTH_REFRESH_TOKEN_TTL', 30 * 24 * 3600);
    }

    // ---------------------------------------------------------------- Dynamic client registration (RFC 7591)

    async registerClient(metadata: unknown) {
        if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
            throw new OAuthError('invalid_client_metadata', 'The request body must be a JSON object');
        }
        const m = metadata as Record<string, unknown>;

        const redirectUris = m.redirect_uris;
        if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.some((u) => typeof u !== 'string')) {
            throw new OAuthError('invalid_redirect_uri', 'redirect_uris must be a non-empty array of URIs');
        }
        if (redirectUris.length > MAX_REDIRECT_URIS) {
            throw new OAuthError('invalid_redirect_uri', `At most ${MAX_REDIRECT_URIS} redirect URIs may be registered`);
        }
        for (const uri of redirectUris as string[]) {
            const problem = uri.length > MAX_URI_LENGTH ? 'Redirect URI is too long' : redirectUriProblem(uri);
            if (problem) throw new OAuthError('invalid_redirect_uri', problem);
        }

        // RFC 7591 2: client_secret_basic when not given
        const method = (m.token_endpoint_auth_method ?? 'client_secret_basic') as TokenEndpointAuthMethod;
        if (!TOKEN_ENDPOINT_AUTH_METHODS.includes(method)) {
            throw new OAuthError(
                'invalid_client_metadata',
                `token_endpoint_auth_method must be one of ${TOKEN_ENDPOINT_AUTH_METHODS.join(', ')}`
            );
        }

        const grantTypes = (m.grant_types ?? ['authorization_code', 'refresh_token']) as unknown;
        if (!Array.isArray(grantTypes) || grantTypes.some((g) => g !== 'authorization_code' && g !== 'refresh_token')) {
            throw new OAuthError('invalid_client_metadata', 'Only the authorization_code and refresh_token grant types are supported');
        }
        const responseTypes = (m.response_types ?? ['code']) as unknown;
        if (!Array.isArray(responseTypes) || responseTypes.some((r) => r !== 'code')) {
            throw new OAuthError('invalid_client_metadata', 'Only the code response type is supported');
        }

        const name = typeof m.client_name === 'string' && m.client_name.trim() ? m.client_name.trim().slice(0, 200) : 'Unnamed app';
        const httpsUri = (value: unknown): string | null => {
            if (typeof value !== 'string' || value.length > MAX_URI_LENGTH) return null;
            try {
                return new URL(value).protocol === 'https:' ? value : null;
            } catch {
                return null;
            }
        };

        const secret = method === 'none' ? undefined : randomToken();
        const client = await this.prisma.oAuthClient.create({
            data: {
                name,
                clientUri: httpsUri(m.client_uri),
                logoUri: httpsUri(m.logo_uri),
                redirectUris: redirectUris as string[],
                tokenEndpointAuthMethod: method,
                secretHash: secret ? sha256Hex(secret) : null,
            },
        });

        return {
            client_id: client.id,
            client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
            ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
            client_name: client.name,
            ...(client.clientUri ? { client_uri: client.clientUri } : {}),
            ...(client.logoUri ? { logo_uri: client.logoUri } : {}),
            redirect_uris: client.redirectUris,
            grant_types: grantTypes as string[],
            response_types: ['code'],
            token_endpoint_auth_method: method,
        };
    }

    /**
     * The client making a token or revocation request (RFC 6749 2.3). Secrets arrive in the Authorization header
     * (client_secret_basic) or the body (client_secret_post); public clients only name themselves.
     */
    async authenticateClient(authorizationHeader: string | undefined, body: Record<string, unknown>): Promise<OAuthClient> {
        let clientId = str(body.client_id);
        let secret = str(body.client_secret);

        if (authorizationHeader?.startsWith('Basic ')) {
            const decoded = Buffer.from(authorizationHeader.slice(6), 'base64').toString('utf8');
            const colon = decoded.indexOf(':');
            if (colon < 0) throw new OAuthError('invalid_client', 'Malformed client credentials', 401);
            clientId = decodeURIComponent(decoded.slice(0, colon));
            secret = decodeURIComponent(decoded.slice(colon + 1));
        }

        if (!clientId) throw new OAuthError('invalid_client', 'client_id is required', 401);
        const client = await this.prisma.oAuthClient.findUnique({ where: { id: clientId } }).catch(() => null);
        if (!client) throw new OAuthError('invalid_client', 'Unknown client', 401);

        if (client.tokenEndpointAuthMethod === 'none') {
            if (secret) throw new OAuthError('invalid_client', 'This client has no secret', 401);
            return client;
        }
        if (!secret || !client.secretHash || !safeEqual(sha256Hex(secret), client.secretHash)) {
            throw new OAuthError('invalid_client', 'Invalid client credentials', 401);
        }
        // Either way of sending a valid secret is accepted: the registered method is a preference, not a credential
        return client;
    }

    // ---------------------------------------------------------------- Authorization

    /**
     * Validates an /oauth/authorize request and stores it for the consent page. Throws AuthorizeRequestError when the
     * client or redirect URI is wrong, and OAuthError (to be sent to the redirect URI) for anything else.
     */
    async startAuthorization(params: AuthorizeParams): Promise<{ requestId: string; redirectUri: string; state?: string }> {
        const clientId = str(params.client_id);
        if (!clientId) throw new AuthorizeRequestError('The request does not name a client (client_id).');
        const client = await this.prisma.oAuthClient.findUnique({ where: { id: clientId } }).catch(() => null);
        if (!client) throw new AuthorizeRequestError('The app asking for access is not registered with this server.');

        let redirectUri = str(params.redirect_uri);
        if (!redirectUri) {
            if (client.redirectUris.length !== 1) throw new AuthorizeRequestError('The request does not say where to return (redirect_uri).');
            redirectUri = client.redirectUris[0];
        }
        if (!redirectUriMatches(client.redirectUris, redirectUri)) {
            throw new AuthorizeRequestError('The app asked to return to an address it did not register.');
        }

        const state = str(params.state);
        const fail = (error: string, description: string) => Object.assign(new OAuthError(error, description), { redirectUri, state });

        if (str(params.response_type) !== 'code') throw fail('unsupported_response_type', 'Only response_type=code is supported');
        const challenge = str(params.code_challenge);
        if (!challenge) throw fail('invalid_request', 'PKCE is required: send code_challenge');
        if (str(params.code_challenge_method) !== 'S256') throw fail('invalid_request', 'code_challenge_method must be S256');
        if (!isValidCodeChallenge(challenge)) throw fail('invalid_request', 'code_challenge is malformed');
        const scopes = parseScope(str(params.scope));
        if (!scopes) throw fail('invalid_scope', `Supported scopes: ${READ_SCOPE} ${WRITE_SCOPE}`);
        const resource = str(params.resource);
        if (resource && !sameResource(resource, mcpResourceUrl())) {
            throw fail('invalid_target', `This server issues tokens for ${mcpResourceUrl()} only`);
        }

        // Tidy up requests nobody finished: they are useless an hour after they expire
        await this.prisma.oAuthAuthorizationRequest
            .deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 60 * 60 * 1000) } } })
            .catch(() => undefined);

        const request = await this.prisma.oAuthAuthorizationRequest.create({
            data: {
                clientId: client.id,
                redirectUri,
                state,
                codeChallenge: challenge,
                requestedScope: formatScope(scopes),
                resource: mcpResourceUrl(),
                expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
            },
        });
        return { requestId: request.id, redirectUri, state };
    }

    /** Where to send an authorize error: the client's redirect URI with error, description, state and issuer. */
    static errorRedirect(redirectUri: string, error: string, description: string, state?: string): string {
        return OAuthService.redirect(redirectUri, { error, error_description: description, state });
    }

    private static redirect(redirectUri: string, params: Record<string, string | undefined>): string {
        const url = new URL(redirectUri);
        for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
        // RFC 9207: lets the client check the response came from the server it expects
        url.searchParams.set('iss', publicUrl());
        return url.toString();
    }

    private static grantableScopes(role: UserRole, requested: string[]): string[] {
        return requested.filter((s) => s !== WRITE_SCOPE || ROLES_THAT_CAN_WRITE.includes(role));
    }

    private async pendingRequest(id: string) {
        const request = await this.prisma.oAuthAuthorizationRequest
            .findUnique({ where: { id }, include: { client: true } })
            .catch(() => null);
        if (!request || request.decidedAt || request.expiresAt < new Date()) {
            throw new NotFoundError('This request to connect an app has expired or was already answered. Start again from the app.');
        }
        return request;
    }

    /** What the consent page shows. */
    async describeRequest(id: string, user: { role: UserRole }): Promise<ConsentRequest> {
        const request = await this.pendingRequest(id);
        const requested = request.requestedScope.split(' ');
        let redirectHost: string;
        try {
            const url = new URL(request.redirectUri);
            redirectHost = url.host || `${url.protocol}//`;
        } catch {
            redirectHost = request.redirectUri;
        }
        return {
            id: request.id,
            client: { id: request.client.id, name: request.client.name, uri: request.client.clientUri, logoUri: request.client.logoUri },
            redirectHost,
            requestedScopes: requested,
            grantableScopes: OAuthService.grantableScopes(user.role, requested),
            expiresAt: request.expiresAt,
        };
    }

    /**
     * Records the user's decision and returns where to send the browser: the client's redirect URI with a code, or
     * with access_denied. A request can be answered once.
     */
    async decide(id: string, user: { userId: string; role: UserRole }, approve: boolean, scopes?: string[]): Promise<string> {
        const request = await this.pendingRequest(id);
        const claimed = await this.prisma.oAuthAuthorizationRequest.updateMany({
            where: { id, decidedAt: null },
            data: { decidedAt: new Date(), userId: user.userId },
        });
        if (claimed.count !== 1) throw new NotFoundError('This request to connect an app was already answered.');

        const state = request.state ?? undefined;
        if (!approve) {
            return OAuthService.errorRedirect(request.redirectUri, 'access_denied', 'The user denied access', state);
        }

        const grantable = OAuthService.grantableScopes(user.role, request.requestedScope.split(' '));
        const chosen = scopes === undefined ? grantable : grantable.filter((s) => s === READ_SCOPE || scopes.includes(s));
        if (!chosen.includes(READ_SCOPE)) {
            return OAuthService.errorRedirect(request.redirectUri, 'invalid_scope', 'No access was granted', state);
        }

        const code = randomToken();
        await this.prisma.oAuthAuthorizationRequest.update({
            where: { id },
            data: {
                grantedScope: formatScope(chosen),
                codeHash: sha256Hex(code),
                codeExpiresAt: new Date(Date.now() + CODE_TTL_MS),
            },
        });
        return OAuthService.redirect(request.redirectUri, { code, state });
    }

    // ---------------------------------------------------------------- Token endpoint

    async exchangeCode(
        client: OAuthClient,
        params: { code?: unknown; redirect_uri?: unknown; code_verifier?: unknown; resource?: unknown }
    ): Promise<TokenResponse> {
        const code = str(params.code);
        const verifier = str(params.code_verifier);
        if (!code) throw new OAuthError('invalid_request', 'code is required');
        if (!verifier) throw new OAuthError('invalid_request', 'code_verifier is required (PKCE)');

        const request = await this.prisma.oAuthAuthorizationRequest.findUnique({ where: { codeHash: sha256Hex(code) } });
        if (!request || !request.userId || !request.grantedScope || !request.codeExpiresAt) {
            throw new OAuthError('invalid_grant', 'The authorization code is invalid');
        }
        if (request.codeUsedAt) {
            // A code used twice was intercepted: whatever it produced must stop working (RFC 6749 4.1.2)
            if (request.grantId) await this.revokeGrantById(request.grantId);
            throw new OAuthError('invalid_grant', 'The authorization code was already used');
        }
        if (request.clientId !== client.id) throw new OAuthError('invalid_grant', 'The authorization code was issued to another client');
        if (request.codeExpiresAt < new Date()) throw new OAuthError('invalid_grant', 'The authorization code has expired');
        const redirectUri = str(params.redirect_uri);
        if (redirectUri !== undefined && redirectUri !== request.redirectUri) {
            throw new OAuthError('invalid_grant', 'redirect_uri does not match the authorization request');
        }
        if (!verifyPkce(verifier, request.codeChallenge)) throw new OAuthError('invalid_grant', 'PKCE verification failed');
        const resource = str(params.resource);
        if (resource && !sameResource(resource, request.resource)) throw new OAuthError('invalid_target', 'resource does not match the authorization request');

        const used = await this.prisma.oAuthAuthorizationRequest.updateMany({
            where: { id: request.id, codeUsedAt: null },
            data: { codeUsedAt: new Date() },
        });
        if (used.count !== 1) throw new OAuthError('invalid_grant', 'The authorization code was already used');

        const user = await this.prisma.user.findUnique({ where: { id: request.userId } });
        if (!user) throw new OAuthError('invalid_grant', 'The user no longer exists');

        const refreshToken = randomToken();
        const grant = await this.prisma.oAuthGrant.create({
            data: {
                clientId: client.id,
                userId: user.id,
                scope: request.grantedScope,
                resource: request.resource,
                refreshTokenHash: sha256Hex(refreshToken),
                refreshTokenExpiresAt: new Date(Date.now() + this.refreshTokenTtl * 1000),
                lastUsedAt: new Date(),
            },
        });
        await this.prisma.oAuthAuthorizationRequest.update({ where: { id: request.id }, data: { grantId: grant.id } });

        return {
            access_token: await this.issueAccessToken(user, grant, client.id, grant.scope),
            token_type: 'Bearer',
            expires_in: this.accessTokenTtl,
            refresh_token: refreshToken,
            scope: grant.scope,
        };
    }

    async refresh(client: OAuthClient, params: { refresh_token?: unknown; scope?: unknown; resource?: unknown }): Promise<TokenResponse> {
        const presented = str(params.refresh_token);
        if (!presented) throw new OAuthError('invalid_request', 'refresh_token is required');
        const hash = sha256Hex(presented);

        const grant = await this.prisma.oAuthGrant.findUnique({ where: { refreshTokenHash: hash } });
        if (!grant) {
            const replayed = await this.prisma.oAuthGrant.findUnique({ where: { previousRefreshTokenHash: hash } });
            if (replayed) {
                // A refresh token that was already exchanged is being used again: it leaked, so end the grant
                logger.warn(`OAuth refresh token replayed for grant ${replayed.id}; revoking it`);
                await this.revokeGrantById(replayed.id);
            }
            throw new OAuthError('invalid_grant', 'The refresh token is invalid');
        }
        if (grant.clientId !== client.id) throw new OAuthError('invalid_grant', 'The refresh token was issued to another client');
        if (grant.revokedAt) throw new OAuthError('invalid_grant', 'Access was revoked');
        if (grant.refreshTokenExpiresAt < new Date()) throw new OAuthError('invalid_grant', 'The refresh token has expired');
        const resource = str(params.resource);
        if (resource && !sameResource(resource, grant.resource)) throw new OAuthError('invalid_target', 'resource does not match the grant');

        const user = await this.prisma.user.findUnique({ where: { id: grant.userId } });
        if (!user) throw new OAuthError('invalid_grant', 'The user no longer exists');
        if (invalidatedSince(user, grant)) {
            await this.revokeGrantById(grant.id);
            throw new OAuthError('invalid_grant', 'Access was revoked when the user signed out everywhere or changed their password');
        }

        // A refresh may ask for fewer scopes than were granted (RFC 6749 6), never more
        let scope = grant.scope;
        const requestedScope = str(params.scope);
        if (requestedScope) {
            const requested = parseScope(requestedScope);
            const granted = grant.scope.split(' ');
            if (!requested || requested.some((s) => !granted.includes(s))) {
                throw new OAuthError('invalid_scope', 'The requested scope exceeds what was granted');
            }
            scope = formatScope(requested);
        }

        const refreshToken = randomToken();
        const rotated = await this.prisma.oAuthGrant.updateMany({
            where: { id: grant.id, refreshTokenHash: hash, revokedAt: null },
            data: {
                previousRefreshTokenHash: hash,
                refreshTokenHash: sha256Hex(refreshToken),
                refreshTokenExpiresAt: new Date(Date.now() + this.refreshTokenTtl * 1000),
                lastUsedAt: new Date(),
            },
        });
        if (rotated.count !== 1) throw new OAuthError('invalid_grant', 'The refresh token was already used');

        return {
            access_token: await this.issueAccessToken(user, grant, client.id, scope),
            token_type: 'Bearer',
            expires_in: this.accessTokenTtl,
            refresh_token: refreshToken,
            scope,
        };
    }

    /** A JWT carrying everything a session token does, read afresh now, plus the grant, client, scopes and audience. */
    private async issueAccessToken(user: User, grant: OAuthGrant, clientId: string, scope: string): Promise<string> {
        const auth = this.geographicAuthorizationService
            ? await this.geographicAuthorizationService.getAuthorizationInfo(user.id)
            : { authorizedAreaIds: [], readOnlyAreaIds: [], hasGeographicRestrictions: false };
        const payload: Omit<TokenPayload, 'aud'> = {
            userId: user.id,
            email: user.email,
            role: user.role,
            authorizedAreaIds: auth.authorizedAreaIds,
            readOnlyAreaIds: auth.readOnlyAreaIds,
            hasGeographicRestrictions: auth.hasGeographicRestrictions,
            token_use: OAUTH_ACCESS_TOKEN_USE,
            gid: grant.id,
            client_id: clientId,
            scope,
        };
        return this.authService.signToken(payload, {
            expiresIn: this.accessTokenTtl,
            audience: grant.resource,
            issuer: publicUrl(),
            jwtid: randomToken().slice(0, 16),
        });
    }

    /** RFC 7009: revokes the grant behind a refresh or access token. Unknown tokens are not an error. */
    async revoke(client: OAuthClient, token: string | undefined): Promise<void> {
        if (!token) throw new OAuthError('invalid_request', 'token is required');
        const hash = sha256Hex(token);
        let grant = await this.prisma.oAuthGrant.findFirst({
            where: { OR: [{ refreshTokenHash: hash }, { previousRefreshTokenHash: hash }] },
        });
        if (!grant) {
            try {
                const payload = this.authService.verifyToken<TokenPayload>(token);
                if (payload.token_use === OAUTH_ACCESS_TOKEN_USE && payload.gid) {
                    grant = await this.prisma.oAuthGrant.findUnique({ where: { id: payload.gid } });
                }
            } catch {
                // Not one of our tokens, or expired: nothing to revoke
            }
        }
        if (grant && grant.clientId === client.id) await this.revokeGrantById(grant.id);
    }

    private async revokeGrantById(id: string): Promise<void> {
        await this.prisma.oAuthGrant.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
    }

    // ---------------------------------------------------------------- Resource server

    /**
     * Whether the grant behind an access token still stands. Also notes when it was last used (at most once a minute).
     */
    async isGrantActive(grantId: string, user: Pick<User, 'lastInvalidationTimestamp'>): Promise<boolean> {
        const grant = await this.prisma.oAuthGrant.findUnique({ where: { id: grantId } }).catch(() => null);
        if (!grant || grant.revokedAt || invalidatedSince(user, grant)) return false;
        if (!grant.lastUsedAt || Date.now() - grant.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
            void this.prisma.oAuthGrant
                .update({ where: { id: grant.id }, data: { lastUsedAt: new Date() } })
                .catch(() => undefined);
        }
        return true;
    }

    // ---------------------------------------------------------------- Connected apps

    async listGrants(userId: string): Promise<ConnectedApp[]> {
        const user = await this.prisma.user.findUnique({ where: { id: userId } });
        if (!user) return [];
        const grants = await this.prisma.oAuthGrant.findMany({
            where: {
                userId,
                revokedAt: null,
                refreshTokenExpiresAt: { gt: new Date() },
                ...(user.lastInvalidationTimestamp ? { createdAt: { gte: user.lastInvalidationTimestamp } } : {}),
            },
            include: { client: true },
            orderBy: { createdAt: 'desc' },
        });
        return grants.map((g) => ({
            id: g.id,
            clientName: g.client.name,
            clientUri: g.client.clientUri,
            scopes: g.scope.split(' '),
            createdAt: g.createdAt,
            lastUsedAt: g.lastUsedAt,
        }));
    }

    async revokeGrant(userId: string, grantId: string): Promise<void> {
        const result = await this.prisma.oAuthGrant
            .updateMany({ where: { id: grantId, userId, revokedAt: null }, data: { revokedAt: new Date() } })
            .catch(() => ({ count: 0 }));
        if (result.count !== 1) throw new NotFoundError('Connected app not found');
    }
}
