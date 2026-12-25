import type { Application } from 'express';
import { UserRole } from '@prisma/client';
import { inspectApiRoutes, InspectedRoute } from './route-inspector';
import { JsonSchema, ToolDefinition, TOOL_CATALOG } from './tool-catalog';
import { buildInputSchema } from './tool-schema';
import { isEndpointBlocked } from '../middleware/authorization.middleware';
import { hasScope, WRITE_SCOPE } from '../utils/oauth.utils';
import { logger } from '../utils/logger';

export interface ToolAnnotations {
    title: string;
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
}

export interface McpTool {
    name: string;
    title: string;
    description: string;
    inputSchema: JsonSchema;
    annotations: ToolAnnotations;
    route: InspectedRoute;
    definition: ToolDefinition;
}

/** Who is asking: the user's role and the access token's scopes. */
export interface Principal {
    role: UserRole;
    scope?: string;
}

const API_PREFIX = '/api/v1';

/** Why this principal may not use the tool, or null if they may. */
export function unavailableReason(tool: McpTool, principal: Principal): string | null {
    if (tool.route.roles && !tool.route.roles.includes(principal.role)) {
        return `${tool.name} needs one of these roles: ${tool.route.roles.join(', ')} (you are ${principal.role})`;
    }
    if (isEndpointBlocked(tool.route.path.slice(API_PREFIX.length), principal.role)) {
        return `${tool.name} is not available to the ${principal.role} role`;
    }
    if (tool.definition.access === 'write' && !hasScope(principal.scope, WRITE_SCOPE)) {
        return `${tool.name} changes data, but this connection was only given read access. Reconnect with write access to use it.`;
    }
    return null;
}

/** The tools for the API routes of an application: built once, on first use, from its router and the catalog. */
export class ToolRegistry {
    private tools?: McpTool[];
    private byName?: Map<string, McpTool>;

    constructor(private app: Application) { }

    all(): McpTool[] {
        if (!this.tools) {
            const tools: McpTool[] = [];
            for (const route of inspectApiRoutes(this.app)) {
                const definition = TOOL_CATALOG[route.key];
                if (!definition) continue;
                const method = route.method;
                tools.push({
                    name: definition.name,
                    title: definition.title,
                    description: definition.description,
                    inputSchema: buildInputSchema(route, definition),
                    annotations: {
                        title: definition.title,
                        readOnlyHint: definition.access === 'read',
                        destructiveHint: definition.access === 'write' && (method === 'DELETE' || !!definition.destructive),
                        idempotentHint: definition.access === 'read' || method === 'PUT' || method === 'DELETE',
                        // geocode_address asks an outside service; everything else is this server's own data
                        openWorldHint: route.path === '/api/v1/geocoding/search',
                    },
                    route,
                    definition,
                });
            }
            const missing = Object.keys(TOOL_CATALOG).filter((key) => !tools.some((t) => t.route.key === key));
            if (missing.length > 0) logger.warn(`MCP tool catalog names routes that do not exist: ${missing.join(', ')}`);
            this.tools = tools;
            this.byName = new Map(tools.map((t) => [t.name, t]));
        }
        return this.tools;
    }

    find(name: string): McpTool | undefined {
        this.all();
        return this.byName!.get(name);
    }

    /** The tools a principal may use: the others would only be refused. */
    forPrincipal(principal: Principal): McpTool[] {
        return this.all().filter((tool) => unavailableReason(tool, principal) === null);
    }
}
