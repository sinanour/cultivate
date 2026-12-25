import { createHash, randomBytes, timingSafeEqual } from 'crypto';

/** Read tools and the API routes that do not change data. */
export const READ_SCOPE = 'cultivate:read';
/** Tools and API routes that change data (always together with the read scope). */
export const WRITE_SCOPE = 'cultivate:write';
export const SUPPORTED_SCOPES = [READ_SCOPE, WRITE_SCOPE] as const;

/** Marks OAuth access tokens, as against the web app's session tokens. */
export const OAUTH_ACCESS_TOKEN_USE = 'oauth_access';

export const TOKEN_ENDPOINT_AUTH_METHODS = ['none', 'client_secret_basic', 'client_secret_post'] as const;
export type TokenEndpointAuthMethod = (typeof TOKEN_ENDPOINT_AUTH_METHODS)[number];

/** 256 random bits, base64url: authorization codes, refresh tokens and client secrets. */
export function randomToken(): string {
    return randomBytes(32).toString('base64url');
}

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
}

const PKCE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
const PKCE_CHALLENGE = /^[A-Za-z0-9\-_]{43}$/;

export function isValidCodeChallenge(challenge: string): boolean {
    return PKCE_CHALLENGE.test(challenge);
}

/** PKCE with S256 (RFC 7636): BASE64URL(SHA256(verifier)) must equal the challenge. */
export function verifyPkce(verifier: string, challenge: string): boolean {
    if (!PKCE_VERIFIER.test(verifier)) return false;
    return safeEqual(createHash('sha256').update(verifier).digest('base64url'), challenge);
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);
const FORBIDDEN_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'about:', 'blob:']);

function parseUrl(uri: string): URL | null {
    try {
        return new URL(uri);
    } catch {
        return null;
    }
}

function isLoopback(url: URL): boolean {
    return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Why a redirect URI cannot be registered, or null if it can. OAuth 2.1 allows HTTPS, HTTP to a loopback address
 * (native apps, RFC 8252) and private-use schemes such as `cursor://`; never a fragment.
 */
export function redirectUriProblem(uri: string): string | null {
    const url = parseUrl(uri);
    if (!url) return `${uri} is not an absolute URI`;
    if (url.hash || uri.includes('#')) return `${uri} must not contain a fragment`;
    if (FORBIDDEN_SCHEMES.has(url.protocol)) return `${url.protocol} redirect URIs are not allowed`;
    if (url.protocol === 'http:' && !isLoopback(url)) return `${uri} must use HTTPS (HTTP is only allowed for loopback addresses)`;
    if (url.protocol === 'https:' && !url.hostname) return `${uri} has no host`;
    return null;
}

/**
 * Whether a redirect URI sent to /oauth/authorize is one the client registered. Exact match, except that a loopback
 * URI may use any port (RFC 8252 7.3): native apps listen on whichever port is free.
 */
export function redirectUriMatches(registered: string[], presented: string): boolean {
    if (registered.includes(presented)) return true;
    const url = parseUrl(presented);
    if (!url || !isLoopback(url)) return false;
    return registered.some((candidate) => {
        const reg = parseUrl(candidate);
        if (!reg || !isLoopback(reg)) return false;
        return (
            reg.hostname === url.hostname &&
            reg.pathname === url.pathname &&
            reg.search === url.search
        );
    });
}

/**
 * The scopes in a space-separated scope parameter: none given means all of them. Returns null when it names a scope
 * that is not supported. Write access always includes read access.
 */
export function parseScope(scope: string | undefined | null): string[] | null {
    const requested = (scope ?? '').split(' ').filter(Boolean);
    if (requested.length === 0) return [...SUPPORTED_SCOPES];
    if (requested.some((s) => !(SUPPORTED_SCOPES as readonly string[]).includes(s))) return null;
    const scopes = new Set(requested);
    if (scopes.has(WRITE_SCOPE)) scopes.add(READ_SCOPE);
    return SUPPORTED_SCOPES.filter((s) => scopes.has(s));
}

export function formatScope(scopes: string[]): string {
    return SUPPORTED_SCOPES.filter((s) => scopes.includes(s)).join(' ');
}

export function hasScope(scope: string | undefined, wanted: string): boolean {
    return (scope ?? '').split(' ').includes(wanted);
}
