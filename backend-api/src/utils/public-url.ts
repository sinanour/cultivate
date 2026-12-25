/**
 * Where clients reach this server, for OAuth and MCP (see .kiro/specs/mcp-server/design.md, Configuration).
 *
 * PUBLIC_URL is the origin through which clients reach /mcp and /oauth; it is the OAuth issuer, and the MCP server's
 * resource identifier is PUBLIC_URL/mcp. FRONTEND_URL is the web app's origin, which serves the consent page. When the
 * web app and API share an origin (the container deployment), one is enough.
 *
 * Read on every call, so that tests can change the environment.
 */

const trimSlash = (url: string) => url.replace(/\/+$/, '');

export function publicUrl(): string {
    const configured = process.env.PUBLIC_URL || process.env.FRONTEND_URL;
    return trimSlash(configured || `http://localhost:${process.env.PORT || 3000}`);
}

export function frontendUrl(): string {
    return trimSlash(process.env.FRONTEND_URL || publicUrl());
}

/** The MCP server's resource identifier (RFC 8707), which is also the audience of OAuth access tokens. */
export function mcpResourceUrl(): string {
    return `${publicUrl()}/mcp`;
}

/** The Protected Resource Metadata document for the MCP endpoint (RFC 9728, path-aware form). */
export function protectedResourceMetadataUrl(): string {
    return `${publicUrl()}/.well-known/oauth-protected-resource/mcp`;
}

/** Compares resource URLs as RFC 8707 asks: ignoring a fragment and a trailing slash. */
export function sameResource(a: string, b: string): boolean {
    const normalize = (url: string) => trimSlash(url.split('#')[0]);
    return normalize(a) === normalize(b);
}
