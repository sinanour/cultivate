import { UserRole } from '@prisma/client';
import app from '../../index';
import { inspectApiRoutes, mountPath } from '../../mcp/route-inspector';
import { EXCLUDED_ROUTES, routeAccess, TOOL_CATALOG } from '../../mcp/tool-catalog';
import { ToolRegistry, unavailableReason } from '../../mcp/tool-registry';
import { buildInputSchema, simplifySchema } from '../../mcp/tool-schema';
import { ACTIVITY_FILTERS, ACTIVITY_PLAIN_FILTERS } from '../../utils/list-filters';
import { READ_SCOPE, WRITE_SCOPE } from '../../utils/oauth.utils';

const routes = inspectApiRoutes(app);
const registry = new ToolRegistry(app);

describe('MCP tool catalog', () => {
    it('finds the API routes, including those of routers mounted at a parameterised path', () => {
        const keys = routes.map((r) => r.key);
        expect(keys.length).toBeGreaterThan(100);
        expect(keys).toEqual(expect.arrayContaining([
            'GET /api/v1/participants',
            'PUT /api/v1/participants/:id',
            'GET /api/v1/activities/:id/participants',
            'PUT /api/v1/activities/:id/participants/assignments/:assignmentId',
        ]));
        expect(keys.some((k) => k.includes('(?:'))).toBe(false);
    });

    it('makes every API route a tool or excludes it with a reason (add new routes to the catalog)', () => {
        const unlisted = routes.map((r) => r.key).filter((key) => !TOOL_CATALOG[key] && !EXCLUDED_ROUTES[key]);
        expect(unlisted).toEqual([]);
    });

    it('names only routes that exist', () => {
        const keys = new Set(routes.map((r) => r.key));
        expect(Object.keys(TOOL_CATALOG).filter((key) => !keys.has(key))).toEqual([]);
        expect(Object.keys(EXCLUDED_ROUTES).filter((key) => !keys.has(key))).toEqual([]);
        expect(Object.keys(TOOL_CATALOG).filter((key) => key in EXCLUDED_ROUTES)).toEqual([]);
    });

    it('gives every tool a unique snake_case name, a title and a description', () => {
        const names = Object.values(TOOL_CATALOG).map((t) => t.name);
        expect(new Set(names).size).toBe(names.length);
        for (const tool of Object.values(TOOL_CATALOG)) {
            expect(tool.name).toMatch(/^[a-z][a-z0-9_]{2,63}$/);
            expect(tool.title.length).toBeGreaterThan(3);
            expect(tool.description.length).toBeGreaterThan(20);
        }
    });

    it('marks every GET route as reading, and the POST routes that only compute', () => {
        for (const [key, tool] of Object.entries(TOOL_CATALOG)) {
            if (key.startsWith('GET ')) expect({ key, access: tool.access }).toEqual({ key, access: 'read' });
            if (key.startsWith('DELETE ') || key.startsWith('PUT ') || key.startsWith('PATCH ')) {
                expect({ key, access: tool.access }).toEqual({ key, access: 'write' });
            }
        }
        expect(TOOL_CATALOG['POST /api/v1/imports/preview'].access).toBe('read');
        expect(TOOL_CATALOG['POST /api/v1/imports/commit'].access).toBe('write');
    });

    it('excludes sign-in, password reset and the OAuth consent routes', () => {
        for (const key of [
            'POST /api/v1/auth/login',
            'POST /api/v1/auth/reset-password',
            'POST /api/v1/auth/invalidate-tokens',
            'POST /api/v1/oauth/requests/:id/decision',
            'DELETE /api/v1/oauth/grants/:id',
        ]) {
            expect(EXCLUDED_ROUTES[key]).toBeDefined();
        }
    });
});

describe('routeAccess', () => {
    it('reads the access of actual request paths, preferring static segments', () => {
        expect(routeAccess('GET', '/api/v1/participants/export')).toBe('read');
        expect(routeAccess('PUT', '/api/v1/participants/0b5c9f1e-0000-4000-8000-000000000000')).toBe('write');
        expect(routeAccess('POST', '/api/v1/analytics/engagement-optimized')).toBe('read');
        expect(routeAccess('POST', '/api/v1/geographic-areas/batch-ancestors')).toBe('read');
        expect(routeAccess('POST', '/api/v1/activities/abc/participants')).toBe('write');
        expect(routeAccess('POST', '/api/v1/imports/preview/')).toBe('read');
    });

    it('judges unknown routes by method', () => {
        expect(routeAccess('GET', '/api/v1/not-a-route')).toBe('read');
        expect(routeAccess('HEAD', '/api/v1/participants')).toBe('read');
        expect(routeAccess('POST', '/api/v1/auth/login')).toBe('write');
    });
});

describe('route inspection', () => {
    it('recovers mount paths from Express patterns', () => {
        const express = jest.requireActual('express');
        const probe = express();
        probe.use('/api/v1/activities/:id/participants', express.Router());
        probe.use('/api/v1/venues', express.Router());
        probe.use(express.Router());
        const [first, second, third] = probe._router.stack.filter((l: { name: string }) => l.name === 'router');
        expect(mountPath(first)).toBe('/api/v1/activities/:id/participants');
        expect(mountPath(second)).toBe('/api/v1/venues');
        expect(mountPath(third)).toBe('');
    });

    it('reads body and query schemas and roles from the middleware', () => {
        const update = routes.find((r) => r.key === 'PUT /api/v1/participants/:id')!;
        expect(update.bodySchema).toBeDefined();
        expect(update.params).toEqual(['id']);
        expect(update.roles).toEqual(expect.arrayContaining([UserRole.ADMINISTRATOR, UserRole.EDITOR]));
        expect(update.roles).not.toContain(UserRole.READ_ONLY);

        expect(routes.find((r) => r.key === 'GET /api/v1/activities')!.querySchema).toBeDefined();
        expect(routes.find((r) => r.key === 'POST /api/v1/roles')!.roles).toEqual([UserRole.ADMINISTRATOR]);
        expect(routes.find((r) => r.key === 'GET /api/v1/participants')!.roles).toBeUndefined();
    });
});

/** A JSON Schema, loosely: enough to look inside. */
type Schema = { properties: Record<string, Schema & Record<string, unknown>>; required: string[] } & Record<string, unknown>;

describe('tool input schemas', () => {
    const tool = (name: string) => registry.all().find((t) => t.name === name)!;

    it('has a tool for every catalog entry', () => {
        expect(registry.all().length).toBe(Object.keys(TOOL_CATALOG).length);
    });

    it('puts path parameters at the top, and the body from the route\'s validation schema', () => {
        const schema = tool('update_participant').inputSchema as Schema;
        expect(schema.required).toEqual(['id', 'body']);
        expect(schema.properties.id.type).toBe('string');
        expect(Object.keys(schema.properties.body.properties)).toEqual(expect.arrayContaining(['name', 'email', 'version']));
        expect(JSON.stringify(schema)).not.toContain('$schema');
    });

    it('describes list query parameters, and allows filter keys', () => {
        const schema = tool('list_participants').inputSchema as Schema;
        expect(schema.properties.query.properties.page.type).toBe('integer');
        expect(schema.properties.query.additionalProperties).toBeTruthy();
        expect(schema.properties.query.description).toContain('filter[');
        expect(schema.properties.body).toBeUndefined();
    });

    it('names the filters of the activity list, along with what its route validates', () => {
        const query = (tool('list_activities').inputSchema as Schema).properties.query;
        for (const name of ACTIVITY_PLAIN_FILTERS) {
            // The older names of activeFrom and activeUntil are left out, as they are also columns
            if (name === 'startDate' || name === 'endDate') continue;
            expect(query.properties).toHaveProperty([`filter[${name}]`]);
        }
        for (const column of Object.keys(ACTIVITY_FILTERS)) expect(query.description).toContain(column);
        expect(query.properties.limit).toMatchObject({ maximum: 100, default: 100 });
        expect(query.properties.geographicAreaId).toMatchObject({ format: 'uuid', description: expect.any(String) });
    });

    it('requires the query when its schema has required parameters', () => {
        const schema = tool('list_participant_filter_values').inputSchema as Schema;
        expect(schema.required).toContain('query');
        expect(schema.properties.query.required).toContain('column');
    });

    it('takes file text for upload routes', () => {
        const schema = tool('parse_import_file').inputSchema as Schema;
        expect(schema.required).toEqual(['fileContent']);
        expect(schema.properties.body).toBeUndefined();
    });

    it('uses the catalog body where the route has no validation schema', () => {
        const route = routes.find((r) => r.key === 'POST /api/v1/geographic-areas/batch-details')!;
        const schema = buildInputSchema(route, TOOL_CATALOG[route.key]) as Schema;
        expect(schema.properties.body.required).toEqual(['areaIds']);
    });

    it('drops patterns that a format already expresses', () => {
        expect(simplifySchema({ $schema: 'x', type: 'string', format: 'uuid', pattern: '^...$' })).toEqual({ type: 'string', format: 'uuid' });
        expect(simplifySchema({ type: 'string', pattern: '^a+$' })).toEqual({ type: 'string', pattern: '^a+$' });
    });

    it('annotates reads, updates and destructive changes', () => {
        expect(tool('get_participant').annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
        expect(tool('update_participant').annotations).toMatchObject({ readOnlyHint: false, idempotentHint: true, destructiveHint: false });
        expect(tool('delete_participant').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
        expect(tool('merge_venues').annotations.destructiveHint).toBe(true);
        expect(tool('create_venue').annotations).toMatchObject({ destructiveHint: false, idempotentHint: false });
        expect(tool('geocode_address').annotations.openWorldHint).toBe(true);
    });
});

describe('tools offered per user', () => {
    const names = (role: UserRole, scope: string) => registry.forPrincipal({ role, scope }).map((t) => t.name);
    const both = `${READ_SCOPE} ${WRITE_SCOPE}`;

    it('offers administrators everything', () => {
        expect(names(UserRole.ADMINISTRATOR, both).length).toBe(registry.all().length);
    });

    it('leaves out administrator tools for editors', () => {
        const editor = names(UserRole.EDITOR, both);
        expect(editor).toContain('create_participant');
        expect(editor).toContain('undo_last_change');
        expect(editor).not.toContain('create_user');
        expect(editor).not.toContain('create_activity_type');
    });

    it('leaves out every write tool without the write scope', () => {
        const readOnlyScope = registry.forPrincipal({ role: UserRole.EDITOR, scope: READ_SCOPE });
        expect(readOnlyScope.every((t) => t.definition.access === 'read')).toBe(true);
        expect(readOnlyScope.map((t) => t.name)).toContain('list_participants');
    });

    it('leaves out data-changing tools for READ_ONLY users whatever the scope: they may only change their own account', () => {
        const writes = registry
            .forPrincipal({ role: UserRole.READ_ONLY, scope: both })
            .filter((t) => t.definition.access === 'write')
            .map((t) => t.name)
            .sort();
        expect(writes).toEqual(['sign_out_user_everywhere', 'update_my_preferences', 'update_my_profile']);
    });

    it('leaves out individual records for PII_RESTRICTED users', () => {
        const pii = names(UserRole.PII_RESTRICTED, both);
        for (const blocked of ['list_participants', 'get_venue', 'list_activities', 'list_venue_map_markers', 'list_geographic_area_venues', 'export_participants_csv']) {
            expect(pii).not.toContain(blocked);
        }
        expect(pii).toEqual(expect.arrayContaining(['list_geographic_areas', 'get_engagement_metrics', 'get_current_user']));
    });

    it('says why a tool is unavailable', () => {
        const createUser = registry.find('create_user')!;
        expect(unavailableReason(createUser, { role: UserRole.EDITOR, scope: both })).toMatch(/ADMINISTRATOR/);
        const create = registry.find('create_participant')!;
        expect(unavailableReason(create, { role: UserRole.EDITOR, scope: READ_SCOPE })).toMatch(/read access/);
        expect(unavailableReason(create, { role: UserRole.EDITOR, scope: both })).toBeNull();
    });
});
