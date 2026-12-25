# Hosted MCP Server — Design

Requirements: `requirements.md`. User guide: `docs/MCP.md`.

## Overview

```
 MCP client ──POST /mcp (Bearer access token)──▶ McpRoutes ──▶ McpServer (per request, stateless)
     │                                                              │ tools/call
     │                                                              ▼
     │                                        ToolDispatcher ──HTTP over loopback──▶ the same Express app
     │                                                                              (/api/v1/..., same token)
     └──/.well-known/*, /oauth/* ──▶ OAuthRoutes ──▶ OAuthService ──▶ oauth_clients, oauth_authorization_requests,
                                          │                              oauth_grants
            browser ── /connect (web app) ┘── /api/v1/oauth/requests/:id/decision (session token)
```

Everything runs in the backend process. The MCP layer has no business logic of its own: a tool call is an ordinary API
request made with the caller's own access token, so every existing rule applies to agents unchanged.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PUBLIC_URL` | `FRONTEND_URL`, else `http://localhost:$PORT` | Origin through which clients reach `/mcp` and `/oauth`. OAuth issuer; the MCP resource is `PUBLIC_URL/mcp` |
| `FRONTEND_URL` | `PUBLIC_URL` | Origin of the web app (the consent page is `FRONTEND_URL/connect`) |
| `OAUTH_ACCESS_TOKEN_TTL` | `3600` | Access token lifetime, seconds |
| `OAUTH_REFRESH_TOKEN_TTL` | `2592000` | Refresh token lifetime (30 days), renewed on each refresh |

In the container deployment the web app and API share one origin, so `PUBLIC_URL` = `FRONTEND_URL`. In local
development the backend serves `/mcp` itself: `PUBLIC_URL=http://localhost:3000`, `FRONTEND_URL=http://localhost:5173`.

## OAuth 2.1

### Endpoints (backend, outside `/api/v1`)

| Endpoint | Purpose |
|---|---|
| `GET /.well-known/oauth-protected-resource[/mcp]` | RFC 9728: `resource`, `authorization_servers: [PUBLIC_URL]`, `scopes_supported`, `bearer_methods_supported: [header]` |
| `GET /.well-known/oauth-authorization-server` | RFC 8414: endpoints, `response_types_supported: [code]`, `grant_types_supported: [authorization_code, refresh_token]`, `code_challenge_methods_supported: [S256]`, `token_endpoint_auth_methods_supported: [none, client_secret_basic, client_secret_post]` |
| `POST /oauth/register` | RFC 7591 dynamic client registration |
| `GET /oauth/authorize` | Validates the request, stores it, redirects to `FRONTEND_URL/connect?request=<id>` |
| `POST /oauth/token` | `authorization_code` and `refresh_token` grants (form-encoded or JSON) |
| `POST /oauth/revoke` | RFC 7009 |

The web app uses these (session token only; access tokens are refused with 403 so an agent cannot approve itself):

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/oauth/requests/:id` | The pending request: client name and URI, redirect host, requested scopes, scopes the user may grant |
| `POST /api/v1/oauth/requests/:id/decision` `{ approve, scopes? }` | `{ redirectTo }`: the client's redirect URI with `code` and `state`, or `error=access_denied` |
| `GET /api/v1/oauth/grants` | The user's active connected apps |
| `DELETE /api/v1/oauth/grants/:id` | Disconnect |

### Data

* `oauth_clients`: `id` (the `client_id`), name, URIs, redirect URIs, auth method, SHA-256 of the secret (if any).
  Registration is open, as MCP clients require; a client can do nothing until a user approves it.
* `oauth_authorization_requests`: one row per `/oauth/authorize` call: client, redirect URI, state, PKCE challenge,
  scopes, resource, expiry (10 min). On approval: user, granted scopes, SHA-256 of the code, code expiry (60 s), and the
  grant created on exchange (`grantId`), so a replayed code revokes that grant.
* `oauth_grants`: one per approval: user, client, scopes, resource, SHA-256 of the current and the previous refresh
  token, refresh expiry, `lastUsedAt`, `revokedAt`. Cascade-deleted with the user or client.

Tokens and codes are 32 random bytes, base64url. Only their hashes are stored.

### Flow

1. The client calls `/mcp` without a token and gets `401` with
   `WWW-Authenticate: Bearer resource_metadata="<PUBLIC_URL>/.well-known/oauth-protected-resource/mcp"`.
2. It reads both metadata documents, registers, and opens `/oauth/authorize` in the browser with PKCE.
3. `/oauth/authorize` checks, in this order: client exists; `redirect_uri` is registered (loopback URIs match on any
   port) — failures here are shown as an error page and never redirected; then `response_type=code`,
   `code_challenge_method=S256` with a challenge, known scopes, `resource` (if given) equal to `PUBLIC_URL/mcp` —
   failures here are redirected with `error` and `state`. No `scope` means both scopes.
4. `/connect` (protected route; signs in first if needed) shows the request. The user may untick *Make changes*; it is
   unavailable to READ_ONLY and PII_RESTRICTED users, who are only ever granted `cultivate:read`.
5. The decision endpoint issues the code and returns the redirect; the page navigates to it.
6. `/oauth/token` checks client authentication, the code's hash, expiry, client, redirect URI and
   `SHA256(code_verifier)`, marks it used, creates the grant, and returns
   `{ access_token, token_type: "Bearer", expires_in, refresh_token, scope }` with `Cache-Control: no-store`.
7. Refresh: the presented token must hash to the grant's current refresh token. A token equal to the *previous* one
   means it was stolen or replayed: the grant is revoked. A refresh may narrow the scopes, never widen them.

### Access tokens

JWTs signed with `JWT_SECRET`, carrying everything a session token carries (so the existing middleware and
handlers work unchanged) plus:

```json
{ "token_use": "oauth_access", "aud": "<PUBLIC_URL>/mcp", "gid": "<grant id>", "client_id": "...", "scope": "cultivate:read cultivate:write", "jti": "..." }
```

`AuthMiddleware.authenticate()` additionally, for such tokens: checks the audience; checks the grant is neither revoked
nor expired (one indexed lookup) and updates `lastUsedAt` at most once a minute; and, without `cultivate:write`,
refuses any route the tool catalog does not mark as reading (`403 INSUFFICIENT_SCOPE`). The existing check of
`lastInvalidationTimestamp` applies too. A grant made before the user's last "sign out everywhere" or password change
counts as revoked (refreshing it revokes it for good), so every way of ending a user's sessions also ends their apps.

## MCP endpoint

`McpRoutes` handles `POST /mcp`:

1. Verify the bearer token as above, but only `oauth_access` tokens for this resource (session tokens are refused, as
   MCP requires tokens issued for the server). On failure: `401` + challenge (`error="invalid_token"` when a token was sent).
2. Build an `McpServer` with the tools this user and token may use, connect a stateless
   `NodeStreamableHTTPServerTransport`, and hand it the request (JSON responses). Both are closed with the response.

`GET`/`DELETE /mcp` answer 405. A per-user rate limit (300 requests a minute) applies to `/mcp`; each tool call is also
counted by the API's own limits.

## Tools

### Catalog (`backend-api/src/mcp/tool-catalog.ts`)

One entry per API route, keyed by `METHOD /api/v1/path`:

```ts
'PUT /api/v1/participants/:id': {
  name: 'update_participant', title: 'Update participant', access: 'write',
  description: 'Change a participant. Send the current `version` (from get_participant) ...',
}
```

`access` is `read` or `write` (POST routes that only read, such as analytics and import previews, are `read`).
Optional: `query` (JSON Schema of query parameters, for routes that read them without a validation schema),
`upload` (multipart routes: the file field), `destructive`. `EXCLUDED_ROUTES` lists the routes that are not tools,
each with its reason.

### Route discovery (`route-inspector.ts`)

At first use, the Express router stack is walked to list every route with its full path, and the middleware on it:

* `ValidationMiddleware.validateBody/Query/Params` tag the middleware they return with the zod schema;
* `AuthorizationMiddleware.requireRole/requireAdmin/requireEditor/requirePermission` tag theirs with the allowed roles.

The catalog test compares this list with the catalog: every route must be a tool or excluded, and every catalog entry
must exist. Adding an API route therefore means adding a catalog entry.

### Input schema

```json
{ "type": "object",
  "properties": { "id": { "type": "string" }, "body": { ... }, "query": { ... } },
  "required": ["id", "body"] }
```

* Path parameters are top-level strings, all required.
* `body` is `z.toJSONSchema(schema, { io: 'input' })` of the route's body schema (unrepresentable parts become `{}`);
  routes without one take a free-form object; GET and DELETE routes have none.
* `query` comes from the route's query schema, else the catalog's `query`, else a free-form object of
  strings, numbers, booleans and string arrays whose keys are sent verbatim (so `filter[name][contains]` works).
* Upload routes take `fileContent` (and optional `fileName`) instead of `body`.

### Offered tools (`tool-registry.ts`)

For each request: drop tools whose required roles exclude the user, tools blocked for PII_RESTRICTED (the same patterns
as `AuthorizationMiddleware`), and `write` tools when the token lacks `cultivate:write`. Annotations: `readOnlyHint` for
`read`; `destructiveHint` for DELETE, bulk delete, merge and `destructive` entries; `idempotentHint` for PUT.

### Dispatch (`tool-dispatcher.ts`)

The app listens on an ephemeral loopback port (`127.0.0.1:0`, started on first use, `unref`'d). A tool call becomes a
`fetch` to it with the path parameters substituted (URL-encoded), the query string, the JSON (or multipart) body, the
caller's `Authorization` header and `X-Forwarded-For: <client ip>` so that limits and logs see the real client. The
loopback server is an internal detail: it is not reachable from outside the host.

Results: JSON → `content: [{ type: 'text', text }]` plus `structuredContent` for objects; other types → text. Status
≥ 400 → `isError: true` with `HTTP <status>` and the body. Text over 100,000 characters is cut with a note.

### Server instructions

Sent at initialize: what Cultivate records and how records relate; that updates need the current `version`
(optimistic locking); list filtering, sorting and pagination conventions; geographic scope; and that the last change can
be reverted with `undo_last_change`.

## Web app

* `/connect` (`OAuthConsentPage`): outside the app layout, behind `ProtectedRoute` (which already returns to the page after
  sign-in). Shows the client, redirect host, the signed-in user, *Read your data* (always) and *Make changes* (when
  requested and allowed). *Allow* / *Deny* post the decision and navigate to `redirectTo`. Expired or used requests
  show an error.
* Profile page: *Connected apps* table (name, access, connected, last used) with *Disconnect*.

## Deployment

nginx (both configurations) forwards `/mcp` (with `proxy_buffering off`), `/oauth/` and `/.well-known/oauth-` to the
backend; the deployment workflow passes `PUBLIC_URL` (defaulting to `FRONTEND_URL`).

## Security notes

* The agent's power is the user's power, further limited by scope. It cannot approve or manage OAuth access.
* Codes: single-use, 60 s, PKCE-bound. Refresh tokens: rotated, replay revokes the grant. All secrets hashed.
* No redirect to an unregistered URI; open redirects are impossible because the consent decision only ever returns the
  stored, validated redirect URI.
* CORS on the OAuth and MCP endpoints is `*` without credentials: they use bearer tokens only, never cookies.
* Undo, audit logging (with the OAuth client) and rate limits apply to agents as to people. The `/api/v1/oauth`
  routes manage sessions, not data, so, like `/auth`, they are not recorded for undo.
