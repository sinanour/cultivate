import type { UserRole } from '@prisma/client';
import type { ZodType } from 'zod';

/**
 * What a route's middleware says about it, attached to the middleware function itself so that the MCP server can read
 * it from the Express router stack (see route-inspector.ts): the zod schemas it validates with and the roles it allows.
 */
export interface RouteMetadata {
    validates?: { target: 'body' | 'query' | 'params'; schema: ZodType };
    roles?: UserRole[];
}

const ROUTE_METADATA = Symbol.for('cultivate.routeMetadata');

export function tagMiddleware<T extends object>(middleware: T, metadata: RouteMetadata): T {
    Object.defineProperty(middleware, ROUTE_METADATA, { value: metadata, enumerable: false });
    return middleware;
}

export function middlewareMetadata(middleware: unknown): RouteMetadata | undefined {
    if (typeof middleware !== 'function') return undefined;
    return (middleware as unknown as Record<symbol, RouteMetadata | undefined>)[ROUTE_METADATA];
}
