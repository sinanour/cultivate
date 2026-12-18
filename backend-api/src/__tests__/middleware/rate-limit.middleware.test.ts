import { UserRole } from '@prisma/client';
import { AuthenticatedRequest } from '../../types/express.types';
import { createMockTokenPayload } from '../helpers/token-payload.helper';
import express from 'express';
import request from 'supertest';
import { rateLimit } from 'express-rate-limit';
import { userOrIpKey } from '../../middleware/rate-limit.middleware';
import { parseTrustProxy } from '../../utils/trust-proxy.utils';

/** An app shaped like production: behind one proxy, with a limiter of `max` requests keyed like ours. */
function appBehindProxy(max: number) {
    const app = express();
    app.set('trust proxy', parseTrustProxy(undefined));
    app.use((req, _res, next) => {
        const user = req.header('x-test-user');
        if (user) (req as AuthenticatedRequest).user = createMockTokenPayload(UserRole.EDITOR, { userId: user });
        next();
    });
    app.use(rateLimit({ windowMs: 60_000, max, keyGenerator: userOrIpKey, standardHeaders: true, legacyHeaders: false }));
    app.get('/', (req, res) => res.json({ ip: req.ip }));
    return app;
}

describe('rate limiting behind the nginx proxy', () => {
    let consoleError: jest.SpyInstance;
    beforeEach(() => {
        consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => consoleError.mockRestore());

    it('takes the client IP from X-Forwarded-For without a validation error', async () => {
        const res = await request(appBehindProxy(10)).get('/').set('X-Forwarded-For', '203.0.113.7');
        expect(res.status).toBe(200);
        expect(res.body.ip).toBe('203.0.113.7');
        expect(consoleError).not.toHaveBeenCalled();
    });

    it('trusts only the proxy hop, so a client cannot spoof its address', async () => {
        const res = await request(appBehindProxy(10)).get('/').set('X-Forwarded-For', '198.51.100.1, 203.0.113.7');
        expect(res.body.ip).toBe('203.0.113.7');
    });

    it('gives each client IP its own allowance', async () => {
        const app = appBehindProxy(1);
        expect((await request(app).get('/').set('X-Forwarded-For', '203.0.113.7')).status).toBe(200);
        expect((await request(app).get('/').set('X-Forwarded-For', '203.0.113.7')).status).toBe(429);
        expect((await request(app).get('/').set('X-Forwarded-For', '203.0.113.8')).status).toBe(200);
    });

    it('counts signed-in users by user, not by IP', async () => {
        const app = appBehindProxy(1);
        const from = (user: string) => request(app).get('/').set('X-Forwarded-For', '203.0.113.7').set('x-test-user', user);
        expect((await from('alice')).status).toBe(200);
        expect((await from('bob')).status).toBe(200);
        expect((await from('alice')).status).toBe(429);
    });
});

describe('parseTrustProxy', () => {
    it.each([
        [undefined, 1],
        ['', 1],
        ['2', 2],
        ['false', false],
        ['TRUE', true],
        ['10.0.0.0/8, loopback', ['10.0.0.0/8', 'loopback']],
    ])('reads %p as %p', (input, expected) => {
        expect(parseTrustProxy(input)).toEqual(expected);
    });
});
