# Hosted MCP Server — Tasks

Design: `design.md`. Requirements: `requirements.md`.

- [x] 1. Data and configuration
  - Prisma models and migration: `oauth_clients`, `oauth_authorization_requests`, `oauth_grants`
  - `utils/public-url.ts`: `PUBLIC_URL`, `FRONTEND_URL`, MCP resource URL, metadata URLs
  - `.env.example`, backend README
  - _Requirements: 5, 7_

- [x] 2. OAuth authorization server
  - `utils/oauth.utils.ts`: random tokens, SHA-256, PKCE S256 check, redirect URI rules (loopback any port), scope parsing
  - `services/oauth.service.ts`: register, start authorization, describe and decide requests, exchange code, refresh
    with rotation and replay detection, revoke, list and revoke grants, verify access tokens
  - `routes/oauth.routes.ts`: discovery documents, `/oauth/register|authorize|token|revoke` (RFC error format,
    `no-store`, IP rate limit, open CORS); `/api/v1/oauth/*` consent and connected-app routes (session tokens only)
  - Unit tests for the utilities; integration tests of the service through the full flow and every refusal
  - _Requirements: 5, 6, 8_

- [x] 3. Access tokens in the API
  - `AuthMiddleware`: audience, grant status, `lastUsedAt`, write scope against the tool catalog
  - Grants made before the user's last "sign out everywhere" or password change count as revoked; the audit log
    records the OAuth client
  - Undo: the `/api/v1/oauth` routes manage sessions, not data, like `/auth` (not recorded)
  - Tests: REST calls with access tokens (read-only scope refused on writes, revoked grant, wrong audience)
  - _Requirements: 7_

- [x] 4. MCP server
  - Tag validation and role middleware with their schemas and roles
  - `mcp/route-inspector.ts`, `mcp/tool-catalog.ts` (every route), `mcp/tool-schema.ts`, `mcp/tool-registry.ts`,
    `mcp/tool-dispatcher.ts`, `mcp/instructions.ts`, `routes/mcp.routes.ts`
  - Mount in `index.ts` with open CORS for the public OAuth/MCP paths
  - Tests: catalog covers every route; schemas; per-user filtering; dispatch; end to end with the MCP client SDK
    (initialize, list, read, create, update, error results, undo)
  - _Requirements: 1, 2, 3, 4_

- [x] 5. Web app
  - `OAuthService` (api), `OAuthConsentPage` at `/connect`, *Connected apps* on the profile page
  - Tests for both
  - _Requirements: 6, 8_

- [x] 6. Deployment and documentation
  - nginx: `/mcp`, `/oauth/`, `/.well-known/oauth-`; deployment workflow `PUBLIC_URL`
  - `docs/MCP.md` (connecting clients, configuration, security, disconnecting); README; `docs/API_CONTRACT.md`;
    spec index
  - _Requirements: 1.5, 9_
