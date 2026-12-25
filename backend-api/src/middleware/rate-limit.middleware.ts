import { NextFunction, Request, Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { AuthenticatedRequest } from '../types/express.types';

/**
 * Counts each signed-in user separately, and everyone else by client IP (IPv6 grouped by /56 subnet).
 * The client IP is only right when Express trusts the reverse proxy: see `trust proxy` in index.ts.
 */
export const userOrIpKey = (req: Request): string => {
    const { user } = req as AuthenticatedRequest;
    return user?.userId ? `user:${user.userId}` : ipKeyGenerator(req.ip ?? '');
};

/**
 * Rate limiter for authentication endpoints
 * 5 requests per minute per IP
 */
export const authRateLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 10, // 10 requests per window
    message: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many authentication requests. Please try again later.',
        details: {},
    },
    standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
    // Use custom header names to match API contract
    handler: (_req, res) => {
        res.status(429).json({
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Too many authentication requests. Please try again later.',
            details: {},
        });
    },
});

/**
 * Rate limiter for mutation endpoints (POST, PUT, DELETE)
 * 100 requests per minute per user
 */
export const mutationRateLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 100, // 100 requests per window
    message: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many mutation requests. Please try again later.',
        details: {},
    },
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: userOrIpKey,
    handler: (_req, res) => {
        res.status(429).json({
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Too many mutation requests. Please try again later.',
            details: {},
        });
    },
});

/**
 * Rate limiter for query endpoints (GET)
 * 1000 requests per minute per user
 */
export const queryRateLimiter = rateLimit({
    windowMs: 1 * 1000, // 1 second
    max: 1000, // 1000 requests per window
    message: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many query requests. Please try again later.',
        details: {},
    },
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: userOrIpKey,
    handler: (_req, res) => {
        res.status(429).json({
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Too many query requests. Please try again later.',
            details: {},
        });
    },
});

/**
 * Helper to add custom rate limit headers matching API contract
 */
export const addRateLimitHeaders = (_req: Request, res: Response, next: NextFunction) => {
    // The rate limit middleware already adds RateLimit-* headers
    // We need to map them to X-RateLimit-* for backward compatibility
    // Use 'header' event which fires before headers are sent
    const originalWriteHead = res.writeHead;
    res.writeHead = function (this: Response, ...args: Parameters<Response['writeHead']>) {
        const limit = res.getHeader('RateLimit-Limit');
        const remaining = res.getHeader('RateLimit-Remaining');
        const reset = res.getHeader('RateLimit-Reset');

        if (limit) res.setHeader('X-RateLimit-Limit', limit);
        if (remaining) res.setHeader('X-RateLimit-Remaining', remaining);
        if (reset) res.setHeader('X-RateLimit-Reset', reset);

        return originalWriteHead.apply(this, args);
    } as Response['writeHead'];

    next();
};

/**
 * Smart rate limiter that applies different limits based on HTTP method
 */
export const smartRateLimiter = (req: Request, res: Response, next: NextFunction) => {
    const method = req.method.toUpperCase();

    if (method === 'GET' || req.url.includes('geographic-areas/batch-ancestors')) {
        return queryRateLimiter(req, res, next);
    } else if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
        return mutationRateLimiter(req, res, next);
    } else {
        return next();
    }
};

/**
 * Rate limiter for the MCP endpoint: 300 requests per minute per user. Each tool call is also counted by the API's own
 * limiters when it is performed.
 */
export const mcpRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: userOrIpKey,
    handler: (_req, res) => {
        res.status(429).json({
            jsonrpc: '2.0',
            error: { code: -32000, message: 'Too many requests. Please try again later.' },
            id: null,
        });
    },
});

/**
 * Rate limiter for OAuth client registration, token and revocation requests: 60 per minute per client IP.
 * Errors use the OAuth error format.
 */
export const oauthRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
        res.status(429).json({ error: 'slow_down', error_description: 'Too many requests. Please try again later.' });
    },
});
