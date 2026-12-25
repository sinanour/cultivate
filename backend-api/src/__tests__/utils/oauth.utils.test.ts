import { createHash } from 'crypto';
import {
    formatScope,
    hasScope,
    isValidCodeChallenge,
    parseScope,
    randomToken,
    READ_SCOPE,
    redirectUriMatches,
    redirectUriProblem,
    safeEqual,
    sha256Hex,
    verifyPkce,
    WRITE_SCOPE,
} from '../../utils/oauth.utils';
import { frontendUrl, mcpResourceUrl, protectedResourceMetadataUrl, publicUrl, sameResource } from '../../utils/public-url';

const challengeFor = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

describe('oauth.utils', () => {
    describe('randomToken and hashing', () => {
        it('makes distinct 256-bit base64url tokens', () => {
            const a = randomToken();
            expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
            expect(randomToken()).not.toBe(a);
        });

        it('hashes with SHA-256 and compares in constant time', () => {
            expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
            expect(safeEqual('abc', 'abc')).toBe(true);
            expect(safeEqual('abc', 'abd')).toBe(false);
            expect(safeEqual('abc', 'abcd')).toBe(false);
        });
    });

    describe('PKCE', () => {
        const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';

        it('accepts the verifier of the challenge (RFC 7636 appendix B)', () => {
            expect(challengeFor(verifier)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
            expect(verifyPkce(verifier, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')).toBe(true);
        });

        it('refuses another verifier, and malformed ones', () => {
            const challenge = challengeFor(verifier);
            expect(verifyPkce(`${verifier.slice(0, -1)}x`, challenge)).toBe(false);
            expect(verifyPkce('short', challengeFor('short'))).toBe(false);
            expect(verifyPkce(`${verifier}!`, challengeFor(`${verifier}!`))).toBe(false);
        });

        it('checks the form of challenges', () => {
            expect(isValidCodeChallenge(challengeFor(verifier))).toBe(true);
            expect(isValidCodeChallenge('plain-text')).toBe(false);
            expect(isValidCodeChallenge(`${challengeFor(verifier)}=`)).toBe(false);
        });
    });

    describe('redirect URIs', () => {
        it.each([
            'https://claude.ai/api/mcp/auth_callback',
            'http://localhost:6274/oauth/callback',
            'http://127.0.0.1/callback',
            'http://[::1]:8080/cb',
            'cursor://anysphere.cursor-mcp/oauth/callback',
            'vscode://vscode.github-authentication/did-authenticate',
        ])('allows %s', (uri) => {
            expect(redirectUriProblem(uri)).toBeNull();
        });

        it.each([
            ['http://example.com/callback', /HTTPS/],
            ['https://example.com/cb#fragment', /fragment/],
            ['javascript:alert(1)', /not allowed/],
            ['data:text/html,hi', /not allowed/],
            ['file:///etc/passwd', /not allowed/],
            ['not a uri', /absolute/],
        ])('refuses %s', (uri, problem) => {
            expect(redirectUriProblem(uri)).toMatch(problem);
        });

        it('matches registered URIs exactly', () => {
            const registered = ['https://app.example/cb'];
            expect(redirectUriMatches(registered, 'https://app.example/cb')).toBe(true);
            expect(redirectUriMatches(registered, 'https://app.example/cb2')).toBe(false);
            expect(redirectUriMatches(registered, 'https://app.example/cb?x=1')).toBe(false);
            expect(redirectUriMatches(registered, 'https://evil.example/cb')).toBe(false);
        });

        it('lets loopback URIs use any port, but nothing else', () => {
            const registered = ['http://127.0.0.1:3334/callback'];
            expect(redirectUriMatches(registered, 'http://127.0.0.1:51234/callback')).toBe(true);
            expect(redirectUriMatches(registered, 'http://127.0.0.1/callback')).toBe(true);
            expect(redirectUriMatches(registered, 'http://127.0.0.1:51234/other')).toBe(false);
            expect(redirectUriMatches(registered, 'http://localhost:51234/callback')).toBe(false);
            expect(redirectUriMatches(['https://app.example:443/cb'], 'https://app.example:8443/cb')).toBe(false);
        });
    });

    describe('scopes', () => {
        it('grants everything when no scope is asked for', () => {
            expect(parseScope(undefined)).toEqual([READ_SCOPE, WRITE_SCOPE]);
            expect(parseScope('')).toEqual([READ_SCOPE, WRITE_SCOPE]);
        });

        it('adds read to write, and refuses unknown scopes', () => {
            expect(parseScope(WRITE_SCOPE)).toEqual([READ_SCOPE, WRITE_SCOPE]);
            expect(parseScope(READ_SCOPE)).toEqual([READ_SCOPE]);
            expect(parseScope(`${READ_SCOPE} admin`)).toBeNull();
        });

        it('formats and tests scope strings', () => {
            expect(formatScope([WRITE_SCOPE, READ_SCOPE])).toBe(`${READ_SCOPE} ${WRITE_SCOPE}`);
            expect(hasScope(`${READ_SCOPE} ${WRITE_SCOPE}`, WRITE_SCOPE)).toBe(true);
            expect(hasScope(READ_SCOPE, WRITE_SCOPE)).toBe(false);
            expect(hasScope(undefined, READ_SCOPE)).toBe(false);
        });
    });

    describe('public URLs', () => {
        const saved = { ...process.env };
        afterEach(() => {
            process.env = { ...saved };
        });

        it('uses PUBLIC_URL, then FRONTEND_URL, then localhost', () => {
            process.env.PUBLIC_URL = 'https://cultivate.example.org/';
            process.env.FRONTEND_URL = 'https://app.example.org';
            expect(publicUrl()).toBe('https://cultivate.example.org');
            expect(frontendUrl()).toBe('https://app.example.org');
            expect(mcpResourceUrl()).toBe('https://cultivate.example.org/mcp');
            expect(protectedResourceMetadataUrl()).toBe('https://cultivate.example.org/.well-known/oauth-protected-resource/mcp');

            delete process.env.PUBLIC_URL;
            expect(publicUrl()).toBe('https://app.example.org');

            delete process.env.FRONTEND_URL;
            process.env.PORT = '4000';
            expect(publicUrl()).toBe('http://localhost:4000');
            expect(frontendUrl()).toBe('http://localhost:4000');
        });

        it('compares resources ignoring a fragment and trailing slash', () => {
            expect(sameResource('https://x.example/mcp/', 'https://x.example/mcp')).toBe(true);
            expect(sameResource('https://x.example/mcp#a', 'https://x.example/mcp')).toBe(true);
            expect(sameResource('https://x.example/other', 'https://x.example/mcp')).toBe(false);
        });
    });
});
