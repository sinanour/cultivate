import { createHash, randomBytes } from 'crypto';
import http from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import { UserRole } from '@prisma/client';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import app, { mcpRoutes } from '../../index';
import { getPrismaClient } from '../../utils/prisma.client';
import { AuthService } from '../../services/auth.service';
import { UserRepository } from '../../repositories/user.repository';
import { READ_SCOPE, WRITE_SCOPE } from '../../utils/oauth.utils';

// These tests make more requests than one user may in a minute
jest.mock('express-rate-limit', () => {
    const unlimited = () => (_req: unknown, _res: unknown, next: () => void) => next();
    return { ...jest.requireActual('express-rate-limit'), __esModule: true, default: unlimited, rateLimit: unlimited };
});

const prisma = getPrismaClient();
const authService = new AuthService(new UserRepository(prisma));
const suffix = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const PASSWORD = 'password123';
const FRONTEND = 'http://frontend.test';
const REDIRECT = 'http://127.0.0.1:33418/callback';
const BOTH = `${READ_SCOPE} ${WRITE_SCOPE}`;

let server: http.Server;
let origin: string;
const users: Record<'editor' | 'reader' | 'admin', { id: string; email: string; session: string }> = {} as never;
const createdParticipants: string[] = [];
const savedEnv = { ...process.env };

const pkce = () => {
    const verifier = randomBytes(32).toString('base64url');
    return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

async function registerClient(metadata: Record<string, unknown> = {}) {
    const res = await request(app)
        .post('/oauth/register')
        .send({ client_name: 'Test Agent', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', ...metadata });
    expect(res.status).toBe(201);
    return res.body as { client_id: string; client_secret?: string };
}

/** /oauth/authorize: returns the consent request ID it redirects to. */
async function authorize(clientId: string, challenge: string, extra: Record<string, string> = {}) {
    const res = await request(app).get('/oauth/authorize').query({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: REDIRECT,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'xyz',
        resource: `${origin}/mcp`,
        ...extra,
    });
    expect(res.status).toBe(302);
    const location = new URL(res.headers.location);
    expect(`${location.origin}${location.pathname}`).toBe(`${FRONTEND}/connect`);
    return location.searchParams.get('request')!;
}

async function decide(requestId: string, session: string, approve: boolean, scopes?: string[]) {
    return request(app)
        .post(`/api/v1/oauth/requests/${requestId}/decision`)
        .set('Authorization', `Bearer ${session}`)
        .send({ approve, ...(scopes ? { scopes } : {}) });
}

async function exchange(clientId: string, code: string, verifier: string) {
    return request(app)
        .post('/oauth/token')
        .type('form')
        .send({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT });
}

async function refresh(clientId: string, refreshToken: string, extra: Record<string, string> = {}) {
    return request(app).post('/oauth/token').type('form').send({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken, ...extra });
}

/** The whole flow: register, authorize, consent, exchange. */
async function connect(user: keyof typeof users, scopes?: string[], requested?: string) {
    const client = await registerClient();
    const { verifier, challenge } = pkce();
    const requestId = await authorize(client.client_id, challenge, requested ? { scope: requested } : {});
    const decision = await decide(requestId, users[user].session, true, scopes);
    expect(decision.status).toBe(200);
    const redirect = new URL(decision.body.data.redirectTo);
    expect(redirect.searchParams.get('state')).toBe('xyz');
    expect(redirect.searchParams.get('iss')).toBe(origin);
    const tokens = await exchange(client.client_id, redirect.searchParams.get('code')!, verifier);
    expect(tokens.status).toBe(200);
    return { clientId: client.client_id, ...(tokens.body as { access_token: string; refresh_token: string; scope: string; expires_in: number }) };
}

const me = (accessToken: string) => request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${accessToken}`);

async function mcpClient(accessToken: string) {
    const client = new Client({ name: 'cultivate-test', version: '1.0.0' });
    await client.connect(
        new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } })
    );
    return client;
}

const text = (result: { content?: unknown }) => ((result.content as Array<{ text: string }>)[0]?.text ?? '');

beforeAll(async () => {
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.PUBLIC_URL = origin;
    process.env.FRONTEND_URL = FRONTEND;

    const passwordHash = await authService.hashPassword(PASSWORD);
    for (const [key, role] of [['editor', UserRole.EDITOR], ['reader', UserRole.READ_ONLY], ['admin', UserRole.ADMINISTRATOR]] as const) {
        const email = `oauth-${key}-${suffix}@example.com`;
        const user = await prisma.user.create({ data: { email, passwordHash, role, displayName: `OAuth ${key}` } });
        const { accessToken } = await authService.login({ email, password: PASSWORD });
        users[key] = { id: user.id, email, session: accessToken };
    }
});

afterAll(async () => {
    process.env = { ...savedEnv };
    const ids = Object.values(users).map((u) => u.id);
    await prisma.participant.deleteMany({ where: { id: { in: createdParticipants } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
    await prisma.oAuthClient.deleteMany({ where: { OR: [{ grants: { some: { userId: { in: ids } } } }, { name: { startsWith: 'Test Agent' } }] } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await mcpRoutes.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('OAuth discovery', () => {
    it('publishes protected resource metadata for the MCP endpoint', async () => {
        for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
            const res = await request(app).get(path);
            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({ resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: [READ_SCOPE, WRITE_SCOPE] });
            expect(res.headers['access-control-allow-origin']).toBe('*');
        }
    });

    it('publishes authorization server metadata', async () => {
        const res = await request(app).get('/.well-known/oauth-authorization-server');
        expect(res.body).toMatchObject({
            issuer: origin,
            authorization_endpoint: `${origin}/oauth/authorize`,
            token_endpoint: `${origin}/oauth/token`,
            registration_endpoint: `${origin}/oauth/register`,
            revocation_endpoint: `${origin}/oauth/revoke`,
            code_challenge_methods_supported: ['S256'],
            grant_types_supported: ['authorization_code', 'refresh_token'],
            response_types_supported: ['code'],
        });
    });

    it('challenges requests to /mcp without a token, naming the metadata', async () => {
        const res = await request(app).post('/mcp').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
        expect(res.status).toBe(401);
        expect(res.headers['www-authenticate']).toBe(`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`);
    });

    it('answers GET and DELETE on /mcp with 405', async () => {
        expect((await request(app).get('/mcp')).status).toBe(405);
        expect((await request(app).delete('/mcp')).status).toBe(405);
    });

    it('allows any origin on the OAuth and MCP endpoints, but not on the API', async () => {
        const preflight = await request(app).options('/oauth/token').set('Origin', 'https://inspector.example').set('Access-Control-Request-Method', 'POST');
        expect(preflight.headers['access-control-allow-origin']).toBe('*');
        const api = await request(app).get('/api/v1/auth/me').set('Origin', 'https://inspector.example');
        expect(api.headers['access-control-allow-origin']).not.toBe('*');
    });
});

describe('client registration', () => {
    it('registers public clients without a secret', async () => {
        const res = await request(app).post('/oauth/register').send({ client_name: 'Test Agent public', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' });
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ client_name: 'Test Agent public', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] });
        expect(res.body.client_secret).toBeUndefined();
    });

    it('gives confidential clients a secret, stored only as a hash', async () => {
        const res = await request(app).post('/oauth/register').send({ client_name: 'Test Agent confidential', redirect_uris: ['https://agent.example/cb'] });
        expect(res.body.token_endpoint_auth_method).toBe('client_secret_basic');
        expect(res.body.client_secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
        const stored = await prisma.oAuthClient.findUnique({ where: { id: res.body.client_id } });
        expect(stored!.secretHash).not.toBe(res.body.client_secret);
    });

    it.each([
        [{ redirect_uris: ['http://agent.example/cb'] }, 'invalid_redirect_uri'],
        [{ redirect_uris: [] }, 'invalid_redirect_uri'],
        [{ redirect_uris: [REDIRECT], grant_types: ['password'] }, 'invalid_client_metadata'],
        [{ redirect_uris: [REDIRECT], token_endpoint_auth_method: 'private_key_jwt' }, 'invalid_client_metadata'],
    ])('refuses %j', async (metadata, error) => {
        const res = await request(app).post('/oauth/register').send({ client_name: 'Test Agent bad', ...metadata });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe(error);
    });
});

describe('authorization requests', () => {
    let clientId: string;
    const { challenge } = pkce();
    beforeAll(async () => {
        clientId = (await registerClient()).client_id;
    });

    it('shows an error page, and never redirects, for an unknown client or redirect URI', async () => {
        const unknown = await request(app).get('/oauth/authorize').query({ client_id: 'nope', redirect_uri: REDIRECT, response_type: 'code' });
        expect(unknown.status).toBe(400);
        expect(unknown.headers['content-type']).toMatch(/html/);
        expect(unknown.headers.location).toBeUndefined();

        const elsewhere = await request(app).get('/oauth/authorize').query({ client_id: clientId, redirect_uri: 'https://evil.example/cb', response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256' });
        expect(elsewhere.status).toBe(400);
        expect(elsewhere.headers.location).toBeUndefined();
    });

    it.each([
        [{ code_challenge: undefined }, 'invalid_request'],
        [{ code_challenge_method: 'plain' }, 'invalid_request'],
        [{ response_type: 'token' }, 'unsupported_response_type'],
        [{ scope: 'admin' }, 'invalid_scope'],
        [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
    ])('sends other errors back to the app: %j', async (override, error) => {
        const query: Record<string, string | undefined> = {
            response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 's1', ...override,
        };
        const res = await request(app).get('/oauth/authorize').query(Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined)));
        expect(res.status).toBe(302);
        const location = new URL(res.headers.location);
        expect(location.origin + location.pathname).toBe(REDIRECT);
        expect(location.searchParams.get('error')).toBe(error);
        expect(location.searchParams.get('state')).toBe('s1');
    });

    it('lets loopback redirect URIs use another port', async () => {
        const res = await request(app).get('/oauth/authorize').query({
            response_type: 'code', client_id: clientId, redirect_uri: 'http://127.0.0.1:51000/callback', code_challenge: challenge, code_challenge_method: 'S256',
        });
        expect(res.status).toBe(302);
        expect(res.headers.location).toContain(`${FRONTEND}/connect?request=`);
    });
});

describe('consent', () => {
    it('describes the request to the user, offering write access only to roles that can change data', async () => {
        const client = await registerClient({ client_name: 'Test Agent described' });
        const requestId = await authorize(client.client_id, pkce().challenge);
        const editor = await request(app).get(`/api/v1/oauth/requests/${requestId}`).set('Authorization', `Bearer ${users.editor.session}`);
        expect(editor.status).toBe(200);
        expect(editor.body.data).toMatchObject({
            client: { name: 'Test Agent described' },
            redirectHost: '127.0.0.1:33418',
            requestedScopes: [READ_SCOPE, WRITE_SCOPE],
            grantableScopes: [READ_SCOPE, WRITE_SCOPE],
        });
        const reader = await request(app).get(`/api/v1/oauth/requests/${requestId}`).set('Authorization', `Bearer ${users.reader.session}`);
        expect(reader.body.data.grantableScopes).toEqual([READ_SCOPE]);
    });

    it('returns access_denied when the user denies, and answers each request once', async () => {
        const client = await registerClient();
        const requestId = await authorize(client.client_id, pkce().challenge);
        const denied = await decide(requestId, users.editor.session, false);
        expect(denied.status).toBe(200);
        const redirect = new URL(denied.body.data.redirectTo);
        expect(redirect.searchParams.get('error')).toBe('access_denied');
        expect(redirect.searchParams.get('state')).toBe('xyz');
        expect(redirect.searchParams.get('code')).toBeNull();

        expect((await decide(requestId, users.editor.session, true)).status).toBe(404);
    });

    it('cannot be given with an OAuth access token: an agent cannot approve itself', async () => {
        const { access_token } = await connect('editor');
        const client = await registerClient();
        const requestId = await authorize(client.client_id, pkce().challenge);
        const res = await decide(requestId, access_token, true);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('SESSION_REQUIRED');
        expect((await request(app).get('/api/v1/oauth/grants').set('Authorization', `Bearer ${access_token}`)).status).toBe(403);
    });

    it('refuses expired requests', async () => {
        const client = await registerClient();
        const requestId = await authorize(client.client_id, pkce().challenge);
        await prisma.oAuthAuthorizationRequest.update({ where: { id: requestId }, data: { expiresAt: new Date(Date.now() - 1000) } });
        expect((await decide(requestId, users.editor.session, true)).status).toBe(404);
    });
});

describe('tokens', () => {
    it('issues tokens for a code once, with PKCE, and acts as the user', async () => {
        const client = await registerClient();
        const { verifier, challenge } = pkce();
        const requestId = await authorize(client.client_id, challenge);
        const code = new URL((await decide(requestId, users.editor.session, true)).body.data.redirectTo).searchParams.get('code')!;

        const wrongVerifier = await exchange(client.client_id, code, pkce().verifier);
        expect(wrongVerifier.status).toBe(400);
        expect(wrongVerifier.body.error).toBe('invalid_grant');

        const otherClient = await registerClient();
        expect((await exchange(otherClient.client_id, code, verifier)).body.error).toBe('invalid_grant');

        const tokens = await exchange(client.client_id, code, verifier);
        expect(tokens.status).toBe(200);
        expect(tokens.headers['cache-control']).toBe('no-store');
        expect(tokens.body).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: BOTH });

        const whoami = await me(tokens.body.access_token);
        expect(whoami.status).toBe(200);
        expect(whoami.body.data.email).toBe(users.editor.email);

        // A code used twice was intercepted: it fails, and what it produced is revoked
        const replay = await exchange(client.client_id, code, verifier);
        expect(replay.body.error).toBe('invalid_grant');
        expect((await me(tokens.body.access_token)).status).toBe(401);
        expect((await refresh(client.client_id, tokens.body.refresh_token)).body.error).toBe('invalid_grant');
    });

    it('refuses expired codes', async () => {
        const client = await registerClient();
        const { verifier, challenge } = pkce();
        const requestId = await authorize(client.client_id, challenge);
        const code = new URL((await decide(requestId, users.editor.session, true)).body.data.redirectTo).searchParams.get('code')!;
        await prisma.oAuthAuthorizationRequest.update({ where: { id: requestId }, data: { codeExpiresAt: new Date(Date.now() - 1000) } });
        expect((await exchange(client.client_id, code, verifier)).body.error).toBe('invalid_grant');
    });

    it('authenticates confidential clients', async () => {
        const client = await registerClient({ token_endpoint_auth_method: 'client_secret_basic' });
        const { verifier, challenge } = pkce();
        const requestId = await authorize(client.client_id, challenge);
        const code = new URL((await decide(requestId, users.editor.session, true)).body.data.redirectTo).searchParams.get('code')!;

        const noSecret = await exchange(client.client_id, code, verifier);
        expect(noSecret.status).toBe(401);
        expect(noSecret.body.error).toBe('invalid_client');

        const basic = Buffer.from(`${client.client_id}:${client.client_secret}`).toString('base64');
        const res = await request(app)
            .post('/oauth/token')
            .set('Authorization', `Basic ${basic}`)
            .type('form')
            .send({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: REDIRECT });
        expect(res.status).toBe(200);
    });

    it('rotates refresh tokens, and revokes the grant when a used one comes back', async () => {
        const first = await connect('editor');
        const second = await refresh(first.clientId, first.refresh_token);
        expect(second.status).toBe(200);
        expect(second.body.refresh_token).not.toBe(first.refresh_token);
        expect((await me(second.body.access_token)).status).toBe(200);

        const replay = await refresh(first.clientId, first.refresh_token);
        expect(replay.body.error).toBe('invalid_grant');
        expect((await refresh(first.clientId, second.body.refresh_token)).body.error).toBe('invalid_grant');
        const revoked = await me(second.body.access_token);
        expect(revoked.status).toBe(401);
        expect(revoked.body.code).toBe('TOKEN_REVOKED');
    });

    it('lets a refresh narrow the scopes, never widen them', async () => {
        const full = await connect('editor');
        const narrowed = await refresh(full.clientId, full.refresh_token, { scope: READ_SCOPE });
        expect(narrowed.body.scope).toBe(READ_SCOPE);

        const readOnly = await connect('editor', [READ_SCOPE]);
        expect(readOnly.scope).toBe(READ_SCOPE);
        const widened = await refresh(readOnly.clientId, readOnly.refresh_token, { scope: BOTH });
        expect(widened.body.error).toBe('invalid_scope');
    });

    it('grants READ_ONLY users read access only, and honours the user unticking write access', async () => {
        expect((await connect('reader')).scope).toBe(READ_SCOPE);
        expect((await connect('editor', [])).scope).toBe(READ_SCOPE);
        expect((await connect('editor', undefined, READ_SCOPE)).scope).toBe(READ_SCOPE);
    });

    it('refuses unsupported grant types', async () => {
        const client = await registerClient();
        const res = await request(app).post('/oauth/token').type('form').send({ grant_type: 'password', client_id: client.client_id, username: 'a', password: 'b' });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('unsupported_grant_type');
    });

    it('revokes with the revocation endpoint, for refresh and access tokens alike', async () => {
        const byRefresh = await connect('editor');
        const res = await request(app).post('/oauth/revoke').type('form').send({ client_id: byRefresh.clientId, token: byRefresh.refresh_token });
        expect(res.status).toBe(200);
        expect((await me(byRefresh.access_token)).status).toBe(401);

        const byAccess = await connect('editor');
        await request(app).post('/oauth/revoke').type('form').send({ client_id: byAccess.clientId, token: byAccess.access_token });
        expect((await refresh(byAccess.clientId, byAccess.refresh_token)).body.error).toBe('invalid_grant');

        const unknown = await request(app).post('/oauth/revoke').type('form').send({ client_id: byAccess.clientId, token: 'not-a-token' });
        expect(unknown.status).toBe(200);
    });

    it('ends every grant when the user signs out everywhere', async () => {
        const { clientId, access_token, refresh_token } = await connect('admin');
        await new Promise((resolve) => setTimeout(resolve, 1100)); // tokens are dated to the second
        const signOut = await request(app).post('/api/v1/auth/invalidate-tokens').set('Authorization', `Bearer ${users.admin.session}`);
        expect(signOut.status).toBe(200);
        expect((await me(access_token)).status).toBe(401);
        expect((await refresh(clientId, refresh_token)).body.error).toBe('invalid_grant');
        await prisma.user.update({ where: { id: users.admin.id }, data: { lastInvalidationTimestamp: null } });
        users.admin.session = (await authService.login({ email: users.admin.email, password: PASSWORD })).accessToken;
    });

    it('refuses access tokens issued for another server', async () => {
        const { access_token } = await connect('editor');
        process.env.PUBLIC_URL = 'https://elsewhere.example';
        try {
            const res = await me(access_token);
            expect(res.status).toBe(401);
            expect(res.body.message).toMatch(/not issued for this server/);
        } finally {
            process.env.PUBLIC_URL = origin;
        }
    });
});

describe('access tokens in the API', () => {
    it('refuses changes with read-only access, with a scope challenge', async () => {
        const { access_token } = await connect('editor', [READ_SCOPE]);
        expect((await request(app).get('/api/v1/participants?page=1&limit=1').set('Authorization', `Bearer ${access_token}`)).status).toBe(200);
        const create = await request(app).post('/api/v1/participants').set('Authorization', `Bearer ${access_token}`).send({ name: 'Should not exist' });
        expect(create.status).toBe(403);
        expect(create.body.code).toBe('INSUFFICIENT_SCOPE');
        expect(create.headers['www-authenticate']).toContain('insufficient_scope');
        // POST routes that only compute are reads
        const ancestors = await request(app).post('/api/v1/geographic-areas/batch-ancestors').set('Authorization', `Bearer ${access_token}`).send({ areaIds: [] });
        expect(ancestors.status).not.toBe(403);
    });

    it('allows changes with write access, still within the user\'s role', async () => {
        const { access_token } = await connect('editor');
        const create = await request(app).post('/api/v1/participants').set('Authorization', `Bearer ${access_token}`).send({ name: `OAuth REST ${suffix}` });
        expect(create.status).toBe(201);
        createdParticipants.push(create.body.data.id);
        const createUser = await request(app).post('/api/v1/users').set('Authorization', `Bearer ${access_token}`).send({ email: `x-${suffix}@example.com`, password: 'password123', role: 'EDITOR' });
        expect(createUser.status).toBe(403);
    });
});

describe('connected apps', () => {
    it('lists the user\'s apps and disconnects them', async () => {
        const { access_token } = await connect('reader');
        const list = await request(app).get('/api/v1/oauth/grants').set('Authorization', `Bearer ${users.reader.session}`);
        expect(list.status).toBe(200);
        const grant = list.body.data.find((g: { clientName: string }) => g.clientName === 'Test Agent');
        expect(grant).toMatchObject({ scopes: [READ_SCOPE] });

        const others = await request(app).delete(`/api/v1/oauth/grants/${grant.id}`).set('Authorization', `Bearer ${users.editor.session}`);
        expect(others.status).toBe(404);

        const res = await request(app).delete(`/api/v1/oauth/grants/${grant.id}`).set('Authorization', `Bearer ${users.reader.session}`);
        expect(res.status).toBe(200);
        expect((await me(access_token)).status).toBe(401);
        const after = await request(app).get('/api/v1/oauth/grants').set('Authorization', `Bearer ${users.reader.session}`);
        expect(after.body.data.find((g: { id: string }) => g.id === grant.id)).toBeUndefined();
    });
});

describe('MCP server', () => {
    it('refuses web app session tokens', async () => {
        const res = await request(app).post('/mcp').set('Authorization', `Bearer ${users.editor.session}`).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
        expect(res.status).toBe(401);
        expect(res.headers['www-authenticate']).toContain('error="invalid_token"');
    });

    it('serves an editor the tools they can use, and acts on their behalf', async () => {
        const { access_token, clientId } = await connect('editor');
        const client = await mcpClient(access_token);
        try {
            expect(client.getServerVersion()?.name).toBe('cultivate');
            expect(client.getInstructions()).toContain('version');

            const { tools } = await client.listTools();
            const names = tools.map((t) => t.name);
            expect(names).toEqual(expect.arrayContaining(['get_current_user', 'list_participants', 'create_participant', 'update_participant', 'undo_last_change']));
            expect(names).not.toContain('create_user');
            const update = tools.find((t) => t.name === 'update_participant')!;
            expect(update.inputSchema.required).toEqual(['id', 'body']);
            expect(update.annotations).toMatchObject({ readOnlyHint: false, idempotentHint: true });

            const whoami = await client.callTool({ name: 'get_current_user', arguments: {} });
            expect(whoami.isError).toBeFalsy();
            expect((whoami.structuredContent as { data: { email: string } }).data.email).toBe(users.editor.email);

            const created = await client.callTool({ name: 'create_participant', arguments: { body: { name: `MCP Person ${suffix}` } } });
            expect(created.isError).toBeFalsy();
            const participant = (created.structuredContent as { data: { id: string; version: number } }).data;
            createdParticipants.push(participant.id);

            const updated = await client.callTool({ name: 'update_participant', arguments: { id: participant.id, body: { nickname: 'Em', version: participant.version } } });
            expect(updated.isError).toBeFalsy();
            expect((updated.structuredContent as { data: { nickname: string } }).data.nickname).toBe('Em');

            const stale = await client.callTool({ name: 'update_participant', arguments: { id: participant.id, body: { nickname: 'Old', version: participant.version } } });
            expect(stale.isError).toBe(true);
            expect(text(stale)).toMatch(/^HTTP 409: .*VERSION_CONFLICT/);

            const invalid = await client.callTool({ name: 'create_participant', arguments: { body: { name: '' } } });
            expect(invalid.isError).toBe(true);
            expect(text(invalid)).toMatch(/^HTTP 400: .*VALIDATION_ERROR/);

            const found = await client.callTool({ name: 'list_participants', arguments: { query: { 'filter[name][contains]': `MCP Person ${suffix}`, page: 1, limit: 5 } } });
            expect((found.structuredContent as { data: Array<{ id: string }> }).data.map((p) => p.id)).toEqual([participant.id]);

            // The change is in the audit log, naming the app
            await new Promise((resolve) => setTimeout(resolve, 200));
            const audit = await prisma.auditLog.findFirst({ where: { userId: users.editor.id, entityType: 'PARTICIPANT', actionType: 'PUT_PARTICIPANT' }, orderBy: { timestamp: 'desc' } });
            expect((audit?.details as { oauthClientId?: string })?.oauthClientId).toBe(clientId);

            // ...and can be undone
            const last = await client.callTool({ name: 'get_last_change', arguments: {} });
            const change = (last.structuredContent as { data: { id: string; label: string } }).data;
            expect(change.label).toMatch(/Updated/);
            const undone = await client.callTool({ name: 'undo_last_change', arguments: { body: { id: change.id } } });
            expect(undone.isError).toBeFalsy();
            const after = await client.callTool({ name: 'get_participant', arguments: { id: participant.id } });
            expect((after.structuredContent as { data: { nickname: string | null } }).data.nickname).toBeNull();

            const csv = await client.callTool({ name: 'export_participants_csv', arguments: {} });
            expect(csv.isError).toBeFalsy();
            expect(text(csv).split('\n')[0]).toMatch(/Name/i);

            const adminOnly = await client.callTool({ name: 'create_user', arguments: { body: {} } });
            expect(adminOnly.isError).toBe(true);
            expect(text(adminOnly)).toMatch(/ADMINISTRATOR/);

            const unknown = await client.callTool({ name: 'no_such_tool', arguments: {} });
            expect(unknown.isError).toBe(true);

            const missingParam = await client.callTool({ name: 'get_participant', arguments: {} });
            expect(missingParam.isError).toBe(true);
            expect(text(missingParam)).toMatch(/id is required/);
        } finally {
            await client.close();
        }
    });

    it('offers only reading tools with read-only access', async () => {
        const { access_token } = await connect('editor', [READ_SCOPE]);
        const client = await mcpClient(access_token);
        try {
            const { tools } = await client.listTools();
            expect(tools.length).toBeGreaterThan(30);
            expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
            const refused = await client.callTool({ name: 'create_participant', arguments: { body: { name: 'Nope' } } });
            expect(refused.isError).toBe(true);
            expect(text(refused)).toMatch(/read access/);
        } finally {
            await client.close();
        }
    });

    it('offers administrators the user tools', async () => {
        const { access_token } = await connect('admin');
        const client = await mcpClient(access_token);
        try {
            const names = (await client.listTools()).tools.map((t) => t.name);
            expect(names).toEqual(expect.arrayContaining(['list_users', 'create_user', 'create_activity_type']));
            const users = await client.callTool({ name: 'list_users', arguments: {} });
            expect(users.isError).toBeFalsy();
        } finally {
            await client.close();
        }
    });

    it('stops working as soon as the app is disconnected', async () => {
        const { access_token } = await connect('editor');
        const client = await mcpClient(access_token);
        await client.close();
        const [grant] = (await request(app).get('/api/v1/oauth/grants').set('Authorization', `Bearer ${users.editor.session}`)).body.data;
        await request(app).delete(`/api/v1/oauth/grants/${grant.id}`).set('Authorization', `Bearer ${users.editor.session}`);
        const res = await request(app).post('/mcp').set('Authorization', `Bearer ${access_token}`).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
        expect(res.status).toBe(401);
        expect(res.headers['www-authenticate']).toContain('invalid_token');
    });
});
