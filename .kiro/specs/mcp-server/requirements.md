# Hosted MCP Server — Requirements

## Introduction

Cultivate hosts a Model Context Protocol (MCP) server so that an LLM-based agent (Claude, ChatGPT, Cursor, VS Code
Copilot, or any other MCP client) can read and change Cultivate data through natural language, acting as the user who
connected it. Each API route becomes an MCP tool. Agents authenticate with OAuth 2.1 access tokens, which the backend
issues and accepts, so an agent never sees the user's password and the user can disconnect it at any time.

## Glossary

- **MCP_Server**: the Streamable HTTP endpoint at `<PUBLIC_URL>/mcp`
- **MCP_Client**: the application that runs the agent and connects to the MCP_Server
- **Tool**: an MCP tool; each corresponds to one API route
- **Authorization_Server**: the OAuth 2.1 endpoints the backend serves (`/oauth/*` and the discovery documents)
- **Grant**: a user's approval of one MCP_Client ("connected app"), holding its scopes and current refresh token
- **Access_Token**: a short-lived OAuth 2.1 bearer token issued for the MCP_Server resource
- **Session_Token**: the JWT the web app gets by signing in with a password (unchanged by this feature)
- **Scope**: `cultivate:read` (read tools) or `cultivate:write` (tools that change data)
- **PUBLIC_URL**: the origin through which clients reach the backend's `/mcp` and `/oauth` paths

## Requirements

### Requirement 1: MCP endpoint

**User Story:** As a user, I want to point my agent at one URL, so that it can work with Cultivate.

1. THE MCP_Server SHALL implement the MCP Streamable HTTP transport at `POST <PUBLIC_URL>/mcp`, statelessly (no MCP session)
2. THE MCP_Server SHALL answer `GET` and `DELETE` on `/mcp` with 405 Method Not Allowed
3. THE MCP_Server SHALL advertise the `tools` capability and give instructions describing Cultivate's data model and conventions
4. THE MCP_Server SHALL be served by the existing backend process; no separate service is deployed
5. THE deployment reverse proxy SHALL forward `/mcp`, `/oauth/` and `/.well-known/oauth-*` to the backend, without buffering `/mcp` responses

### Requirement 2: One tool per API route

**User Story:** As a user, I want my agent to be able to do anything I can do in the app, so that I can delegate work to it.

1. THE MCP_Server SHALL expose one Tool for each `/api/v1` route, except the routes listed in Requirement 2.6
2. EACH Tool SHALL have a unique snake_case name, a title, and a description of what the route does and how to use it
3. EACH Tool's input schema SHALL describe the route's path parameters, its query parameters and its JSON body; body and query schemas SHALL be derived from the route's own validation schemas where it has them, so they cannot drift
4. Tools for routes that take a file upload SHALL accept the file's text content instead
5. EACH Tool SHALL carry MCP annotations: `readOnlyHint` for reads, `destructiveHint` for deletes and merges, `idempotentHint` for updates
6. THE following routes SHALL NOT be Tools: password sign-in, token refresh, sign-out, password reset, signing the current user out everywhere (it would end the agent's own access), offline sync batches, the OpenAPI document, and the OAuth consent and connected-app routes (an agent must never approve or manage its own access)
7. A test SHALL fail when an API route is neither a Tool nor explicitly excluded, or when the tool catalog names a route that does not exist

### Requirement 3: Tool execution

**User Story:** As an administrator, I want changes made through an agent to follow exactly the same rules as changes made in the app, so that agents cannot bypass security or validation.

1. WHEN a Tool is called, THE MCP_Server SHALL perform the corresponding API request with the caller's Access_Token, through the same Express application, middleware and handlers as any other client
2. Role permissions, geographic authorization, PII_RESTRICTED restrictions, validation, optimistic locking, audit logging, rate limiting and undo recording SHALL therefore apply unchanged
3. A successful response SHALL be returned as the tool result's text (JSON, or CSV for exports) and, for JSON objects, as `structuredContent`
4. AN error response SHALL be returned as a tool result with `isError: true`, the HTTP status and the API's error body, so the agent can correct its request
5. Responses longer than 100,000 characters SHALL be truncated, with a note telling the agent to use pagination or filters
6. THE audit log SHALL record the OAuth client through which a change was made

### Requirement 4: Tools offered per user

**User Story:** As a user, I want my agent to see only the tools it can actually use, so that it does not waste effort on actions that will be refused.

1. THE tool list SHALL omit Tools whose route requires a role the user does not have
2. THE tool list SHALL omit Tools whose route is blocked for PII_RESTRICTED users, for those users
3. THE tool list SHALL omit Tools that change data when the Access_Token lacks the `cultivate:write` scope
4. Calling an omitted Tool SHALL fail with an error naming the reason; the API SHALL still enforce every rule itself

### Requirement 5: OAuth 2.1 authorization server

**User Story:** As a user, I want to connect an agent by signing in and approving it, so that I never give it my password.

1. THE Authorization_Server SHALL publish Authorization Server Metadata (RFC 8414) at `/.well-known/oauth-authorization-server`, with issuer `PUBLIC_URL`
2. THE MCP_Server SHALL publish Protected Resource Metadata (RFC 9728) at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`, naming the Authorization_Server and the supported scopes
3. WHEN a request to `/mcp` has no valid Access_Token, THE MCP_Server SHALL answer 401 with a `WWW-Authenticate: Bearer` challenge containing `resource_metadata`
4. THE Authorization_Server SHALL support Dynamic Client Registration (RFC 7591) at `POST /oauth/register` for public clients (`none`) and confidential clients (`client_secret_basic`, `client_secret_post`)
5. Redirect URIs SHALL be HTTPS, HTTP on a loopback address (any port, RFC 8252), or a private-use URI scheme; `javascript:`, `data:`, `file:` and fragments SHALL be refused
6. THE Authorization_Server SHALL support only the authorization code grant with PKCE `S256` (required) and the refresh token grant; the implicit and password grants SHALL NOT be supported
7. `GET /oauth/authorize` SHALL validate the client and redirect URI before anything else and SHALL NOT redirect to an unregistered URI; other errors SHALL be returned to the redirect URI with `error` and `state`
8. A `resource` parameter (RFC 8707), when given, SHALL equal the MCP_Server's resource identifier
9. Authorization codes SHALL be single-use, expire after 60 seconds, and be bound to the client, redirect URI, PKCE challenge, scopes and resource; a reused code SHALL revoke the Grant it produced
10. Refresh tokens SHALL rotate on every use; presenting a superseded refresh token SHALL revoke the Grant
11. Refresh tokens SHALL be stored only as hashes; client secrets likewise
12. `POST /oauth/revoke` (RFC 7009) SHALL revoke the Grant of a refresh or access token and SHALL always answer 200
13. Token and registration endpoints SHALL be rate limited per client IP
14. THE discovery, registration, token and revocation endpoints and `/mcp` SHALL allow cross-origin requests from any origin, without credentials

### Requirement 6: Consent

**User Story:** As a user, I want to see what an agent is asking for and choose what it gets, so that I stay in control.

1. `GET /oauth/authorize` SHALL send the browser to the web app's consent page at `/connect`, which requires the user to be signed in (signing in first if needed)
2. THE consent page SHALL show the client's name and the host it returns to, the user it will act as, and the access requested
3. THE user SHALL be able to allow read access only, or read and write access (write only if their role can change data), or deny
4. Consent decisions SHALL be accepted only with a Session_Token, never with an Access_Token
5. Pending authorization requests SHALL expire after 10 minutes and be usable once

### Requirement 7: Access tokens in the API

**User Story:** As a developer, I want the API to accept OAuth access tokens, so that agents (and other OAuth clients) can use it directly.

1. THE API SHALL accept Access_Tokens wherever it accepts Session_Tokens, with the same user identity, role and geographic authorization
2. Access_Tokens SHALL be signed JWTs whose audience is the MCP_Server resource and which name the Grant, the client and the scopes; they SHALL expire after one hour
3. THE API SHALL refuse an Access_Token whose Grant was revoked, whose audience is wrong, or that was issued before the user's last "sign out everywhere"
4. Without `cultivate:write`, an Access_Token SHALL only be usable on routes that do not change data; other routes SHALL answer 403 `INSUFFICIENT_SCOPE`
5. The role and geographic authorization in each Access_Token SHALL be read afresh from the database when it is issued, including on refresh
6. "Sign out everywhere", a password change and deleting a user SHALL revoke all of that user's Grants

### Requirement 8: Connected apps

**User Story:** As a user, I want to see and disconnect the agents I have connected, so that I can withdraw access.

1. THE web app's profile page SHALL list the user's active Grants: client name, access, when connected and when last used
2. THE user SHALL be able to disconnect a Grant; its refresh token and every access token issued from it SHALL stop working immediately

### Requirement 9: Documentation

1. THE repository documentation SHALL explain how to connect common MCP clients to the MCP_Server, how to configure `PUBLIC_URL` and the reverse proxy, the security model, and how to disconnect an agent
2. THE API contract SHALL document the OAuth endpoints, the scopes and the consent routes
