import type { Application } from 'express';
import type { UserRole } from '@prisma/client';
import type { ZodType } from 'zod';
import { middlewareMetadata } from './route-metadata';

/** An API route as Express has it, with what its middleware says about it. */
export interface InspectedRoute {
    method: string;
    /** The full path pattern, such as /api/v1/activities/:id/participants/:participantId */
    path: string;
    /** `METHOD /path`: the tool catalog's key */
    key: string;
    params: string[];
    bodySchema?: ZodType;
    querySchema?: ZodType;
    /** Roles allowed by the route's role middleware; undefined when it has none (every signed-in user) */
    roles?: UserRole[];
}

interface Layer {
    route?: { path: string | string[]; methods: Record<string, boolean>; stack: Layer[] };
    name?: string;
    handle: { stack?: Layer[] } & object;
    rawPath: string;
    /** Mounted at the root */
    slash: boolean;
}

/** The path a router is mounted at: '' for `app.use(router)`. */
export function mountPath(layer: Pick<Layer, 'rawPath' | 'slash'>): string {
    return layer.slash ? '' : layer.rawPath;
}

export function normalizePath(path: string): string {
    const collapsed = path.replace(/\/{2,}/g, '/');
    return collapsed.length > 1 ? collapsed.replace(/\/$/, '') : collapsed;
}

export const routeKey = (method: string, path: string) => `${method.toUpperCase()} ${normalizePath(path)}`;

/** Every route of the application, in registration order (the first of duplicate method and path wins). */
export function inspectRoutes(app: Application): InspectedRoute[] {
    const routes: InspectedRoute[] = [];
    const seen = new Set<string>();
    const root = (app as unknown as { router?: { stack: Layer[] } }).router;
    if (!root) return routes;

    const walk = (stack: Layer[], prefix: string) => {
        for (const layer of stack) {
            if (layer.route) {
                const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
                for (const routePath of paths) {
                    const path = normalizePath(prefix + routePath);
                    for (const method of Object.keys(layer.route.methods).filter((m) => layer.route!.methods[m])) {
                        const key = routeKey(method, path);
                        if (seen.has(key)) continue;
                        seen.add(key);
                        const route: InspectedRoute = {
                            method: method.toUpperCase(),
                            path,
                            key,
                            params: [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1]),
                        };
                        for (const handler of layer.route.stack) {
                            const meta = middlewareMetadata((handler as unknown as { handle: unknown }).handle);
                            if (meta?.validates?.target === 'body') route.bodySchema ??= meta.validates.schema;
                            if (meta?.validates?.target === 'query') route.querySchema ??= meta.validates.schema;
                            if (meta?.roles) {
                                route.roles = route.roles ? route.roles.filter((r) => meta.roles!.includes(r)) : [...meta.roles];
                            }
                        }
                        routes.push(route);
                    }
                }
            } else if (layer.name === 'router' && layer.handle.stack) {
                walk(layer.handle.stack, prefix + mountPath(layer));
            }
        }
    };
    walk(root.stack, '');
    return routes;
}

/** The API routes: those under /api/v1. */
export function inspectApiRoutes(app: Application): InspectedRoute[] {
    return inspectRoutes(app).filter((r) => r.path.startsWith('/api/v1/'));
}
