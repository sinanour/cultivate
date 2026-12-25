# Connecting an AI Agent to Cultivate (MCP)

Cultivate has a built-in [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server. Connect an AI agent
(Claude, ChatGPT, Cursor, VS Code, or any other MCP client) to it, and you can work with Cultivate in plain language:

> *"Add Amira Haddad as a participant living at the Riverside Community Centre, and add her to the Tuesday children's
> class as a participant from 3 March."*
>
> *"Which activities in Northgate haven't had their status updated since last year? Mark the ones that ended as completed."*
>
> *"How many youth took part in junior youth groups in each neighbourhood last quarter?"*

The agent acts **as you**: it can see and change exactly what you can in the web app, and no more. You approve each agent
once, choosing whether it may only read or may also make changes, and you can disconnect it at any time.

- [Your server's MCP address](#your-servers-mcp-address)
- [Connecting your agent](#connecting-your-agent)
- [What happens when you connect](#what-happens-when-you-connect)
- [What the agent can do](#what-the-agent-can-do)
- [Disconnecting an agent](#disconnecting-an-agent)
- [Security](#security)
- [For administrators: setting up the server](#for-administrators-setting-up-the-server)
- [Troubleshooting](#troubleshooting)
- [For developers](#for-developers)

## Your server's MCP address

The MCP server is at `/mcp` on the address where you open Cultivate. If you use Cultivate at
`https://cultivate.example.org`, the MCP server URL is:

```
https://cultivate.example.org/mcp
```

That is the only thing you need to give your agent. It discovers everything else (where to sign in, what it may ask
for) by itself.

## Connecting your agent

Every client follows the same pattern: add a remote MCP server with the URL above, then sign in to Cultivate in the
browser window it opens and approve the connection. You never paste a password or token into the agent. Menus change
between versions; if the steps below differ from what you see, look for "MCP", "connectors" or "tools" in the client's
settings.

### Claude (claude.ai, Claude Desktop, Claude mobile)

1. Open **Settings → Connectors** and choose **Add custom connector**.
2. Name it *Cultivate* and enter your MCP server URL.
3. Choose **Connect**, sign in to Cultivate, and approve.
4. In a conversation, enable the Cultivate connector from the tools menu.

On Team and Enterprise plans, an owner may have to add the connector for the organization first. Connectors added on
claude.ai are reached from Anthropic's servers, so your Cultivate server must be reachable from the internet over HTTPS.

### Claude Code

```bash
claude mcp add --transport http cultivate https://cultivate.example.org/mcp
```

Then run `/mcp` inside Claude Code, select *cultivate*, and choose **Authenticate**. Add `--scope project` to share the
server with everyone working in the current project (it is saved in `.mcp.json`; no secrets are stored there).

### ChatGPT

In ChatGPT's settings, under **Apps & Connectors**, enable developer mode if your plan requires it, then **create** a
connector with your MCP server URL and **OAuth** authentication. ChatGPT opens Cultivate's sign-in and approval page.

### Cursor

Add the server to `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project):

```json
{
  "mcpServers": {
    "cultivate": { "url": "https://cultivate.example.org/mcp" }
  }
}
```

Cursor shows a **Needs login** / **Connect** button for the server in its MCP settings; use it to sign in.

### Visual Studio Code (GitHub Copilot agent mode)

Add the server to `.vscode/mcp.json` in your workspace (or run **MCP: Add Server** from the command palette):

```json
{
  "servers": {
    "cultivate": { "type": "http", "url": "https://cultivate.example.org/mcp" }
  }
}
```

Start the server from the file or the MCP view; VS Code asks you to sign in.

### Other clients

Any client that supports **remote MCP servers over Streamable HTTP with OAuth** works with the URL alone. For a client
that can only start local (stdio) servers, use [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) as a bridge:

```json
{
  "mcpServers": {
    "cultivate": { "command": "npx", "args": ["-y", "mcp-remote", "https://cultivate.example.org/mcp"] }
  }
}
```

To try the server without an agent, run the [MCP Inspector](https://github.com/modelcontextprotocol/inspector)
(`npx @modelcontextprotocol/inspector`), choose *Streamable HTTP*, enter the URL, and connect.

## What happens when you connect

1. The agent opens a Cultivate page in your browser. Sign in if you aren't already.
2. Cultivate shows which app is asking, which account it will act as, and where it will return to.
3. Choose its access:
   - **Read your data** is always included.
   - **Make changes** lets it create, change and remove records. Untick it to connect the agent for questions and
     reports only. It is not available if your role cannot change data (Read-Only and PII-Restricted users).
4. Choose **Allow** (or **Deny**). You return to the agent, which is now connected.

The agent stays connected until you disconnect it, someone changes your password, or you sign out everywhere. It
renews its access by itself in the background; if it is unused for 30 days, you will be asked to approve it again.

## What the agent can do

Each action of the Cultivate API is a tool the agent can use: about 120 in all, covering participants, activities and
who takes part in them, venues and their history, geographic areas, populations, activity types and participant roles,
bulk edits and merges, CSV import and export, the engagement, growth and geographic analytics, the map data, saved
reports, user administration, and undo.

The agent only sees the tools your role and its access allow:

| Your role | With *Make changes* | Read only |
|---|---|---|
| Administrator | Everything, including users and configuration | All reading tools |
| Editor | Reading and changing records; not users or configuration (activity types, roles, populations) | All reading tools |
| Read-Only | Reading tools, plus your own profile | Reading tools |
| PII-Restricted | Aggregate analytics and the geographic area hierarchy only | Same |

Everything the agent does goes through the same checks as the web app: your geographic areas, validation, and conflict
detection (if a record changed since the agent read it, the change is refused and the agent reads it again).

**Undo.** The agent can undo your most recent change, just like **Undo** in the web app, and you can undo the agent's
last change yourself in the web app. Only the very last change can be undone, so for large or risky requests, ask the
agent to show you what it will change first, and to ask you before removing or merging records. CSV imports and
changes to user accounts cannot be undone.

**Audit log.** Changes made by an agent are recorded under your name in the audit log, together with the app that made them.

### Tips for good results

- Be specific about records: *"the Tuesday children's class at Riverside"* rather than *"the class"*. The agent
  looks records up by name and asks if several match.
- Ask it to check before acting on many records: *"List the activities you would mark completed, then wait for me."*
- Set the region: *"Only look at activities in Northgate."*
- Ask for a summary of what it changed when it is done.

## Disconnecting an agent

Open **My Profile** in Cultivate (your name in the top right) and find **Connected apps**. It lists every app you have
connected, with its access, when you connected it and when it was last used. Choose **Disconnect** to remove one: it
stops working immediately.

Changing your password, or an administrator signing you out everywhere, disconnects all your apps.

## Security

- **No passwords or long-lived keys.** Agents use OAuth 2.1: you sign in to Cultivate itself, and the agent receives
  an access token that expires after an hour and a refresh token that is replaced each time it is used. Cultivate
  stores only hashes of refresh tokens.
- **Your power, never more.** An agent acts as you, limited by your role, your geographic areas and the access you
  chose. It cannot approve itself, approve other apps, or manage your connected apps: those pages accept only your
  own sign-in to the web app.
- **Tokens are bound to this server.** A token issued for Cultivate's MCP server is refused anywhere else, and Cultivate
  refuses tokens issued for anything else.
- **Stolen tokens are caught.** Authorization codes work once and only with the secret the agent created for them
  (PKCE). If an old refresh token is ever used again, Cultivate disconnects the app.
- **Only connect agents you trust.** An agent with *Make changes* can do anything you can, including removing records.
  Be careful about letting an agent read untrusted content (web pages, emails, documents) in the same conversation in
  which it can change Cultivate: such content can try to instruct it. Prefer read-only connections for exploration.

## For administrators: setting up the server

The MCP server is part of the backend; there is nothing else to install. It needs:

1. **HTTPS and a public address.** OAuth requires HTTPS (except on `localhost`). Clients that connect from the cloud
   (claude.ai, ChatGPT) need the server to be reachable from the internet.
2. **`PUBLIC_URL`**: the address through which clients reach `/mcp` and `/oauth`, such as
   `https://cultivate.example.org`. It is the OAuth issuer, and access tokens are issued for `PUBLIC_URL/mcp`. It
   defaults to `FRONTEND_URL`, which is right whenever the web app and the API share an address (as in the container
   deployment). If it is wrong, clients fail to connect or every token is refused.
3. **`FRONTEND_URL`**: where the web app is, which serves the approval page (`FRONTEND_URL/connect`).
4. **The reverse proxy** must forward `/mcp`, `/oauth/` and `/.well-known/oauth-` to the backend, and must not buffer
   `/mcp` responses. The nginx configurations in `deployment/dockerfiles/` do this. For another proxy, for example Caddy:

   ```
   cultivate.example.org {
       @backend path /api/* /mcp /oauth/* /.well-known/oauth-*
       reverse_proxy @backend backend:3000 {
           flush_interval -1
       }
       # ... the web app
   }
   ```

Optional settings: `OAUTH_ACCESS_TOKEN_TTL` (seconds, default 3600) and `OAUTH_REFRESH_TOKEN_TTL` (seconds, default
2592000, 30 days, renewed with every use).

To check the setup, open `https://cultivate.example.org/.well-known/oauth-protected-resource/mcp` in a browser: it
should show `"resource": "https://cultivate.example.org/mcp"`. A request to `/mcp` without a token should answer 401.

For local development, the backend serves everything itself: set `PUBLIC_URL=http://localhost:3000` and
`FRONTEND_URL=http://localhost:5173`, and connect your client to `http://localhost:3000/mcp`.

**Rate limits.** Each user may make 300 MCP requests a minute; the tools' API requests also count towards the API's
usual limits (100 changes a minute). Client registration and token requests are limited per IP address.

Apps register themselves (OAuth dynamic client registration), as MCP clients expect; a registered app can do nothing
until a user approves it.

## Troubleshooting

| Problem | What to check |
|---|---|
| The client says it cannot find the authorization server, or the issuer does not match | `PUBLIC_URL`, and that the proxy forwards `/.well-known/oauth-*` |
| The browser shows "This app cannot be connected" | The client sent an address to return to that it did not register. Remove the server from the client and add it again |
| "This request to connect an app has expired" | The approval page is valid for 10 minutes. Start connecting again from the client |
| The agent says its token was "not issued for this server" | `PUBLIC_URL` changed after the app was connected. Reconnect it |
| A tool fails with *needs one of these roles* or *only given read access* | Your role does not allow it, or you connected without *Make changes*: disconnect and connect again to change that |
| A change fails with `VERSION_CONFLICT` | Someone changed the record meanwhile. Ask the agent to read it again and retry |
| Results are cut short ("Truncated") | Ask for fewer records: a page, a filter, or a smaller area |
| The connection drops after a while behind a proxy | Disable response buffering for `/mcp` and allow long reads (300 s) |

## For developers

- Endpoint: `POST /mcp`, MCP Streamable HTTP, stateless (no session; `GET` and `DELETE` answer 405). Both the
  2025 and the 2026-07-28 protocol revisions are served.
- Authorization: OAuth 2.1 per the MCP authorization specification: protected resource metadata (RFC 9728),
  authorization server metadata (RFC 8414), dynamic client registration (RFC 7591), authorization code with PKCE S256,
  resource indicators (RFC 8707), rotating refresh tokens, revocation (RFC 7009). Scopes: `cultivate:read`,
  `cultivate:write`. The endpoints are described in [`API_CONTRACT.md`](API_CONTRACT.md#oauth-21-and-mcp).
- OAuth access tokens also work on the REST API (`/api/v1/...`) as bearer tokens.
- Tools are generated from the API's routes: input schemas come from the routes' own validation schemas. Adding an API
  route means adding it to `backend-api/src/mcp/tool-catalog.ts` (a test fails otherwise).
- Design: [`.kiro/specs/mcp-server/design.md`](../.kiro/specs/mcp-server/design.md).
