import { z, ZodType } from 'zod';
import type { InspectedRoute } from './route-inspector';
import type { JsonSchema, ToolDefinition } from './tool-catalog';

const FREE_FORM_OBJECT: JsonSchema = { type: 'object', additionalProperties: true };

const FREE_FORM_QUERY: JsonSchema = {
    type: 'object',
    description: 'Query parameters, sent as named (for example {"page": 1, "limit": 50})',
    additionalProperties: {
        anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }, { type: 'array', items: { type: 'string' } }],
    },
};

/**
 * Makes a converted zod schema lighter for a model to read: no `$schema` marker, and no regular expressions where a
 * `format` (uuid, email, date-time) already says the same.
 */
export function simplifySchema(schema: unknown): unknown {
    if (Array.isArray(schema)) return schema.map(simplifySchema);
    if (!schema || typeof schema !== 'object') return schema;
    const out: Record<string, unknown> = {};
    const source = schema as Record<string, unknown>;
    for (const [key, value] of Object.entries(source)) {
        if (key === '$schema') continue;
        if (key === 'pattern' && typeof source.format === 'string') continue;
        out[key] = simplifySchema(value);
    }
    return out;
}

/** JSON Schema of what a zod schema accepts; free-form when it cannot be expressed. */
export function zodToJsonSchema(schema: ZodType): JsonSchema {
    try {
        return simplifySchema(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })) as JsonSchema;
    } catch {
        return FREE_FORM_OBJECT;
    }
}

const takesBody = (method: string) => method !== 'GET' && method !== 'DELETE' && method !== 'HEAD';

/**
 * The query parameters: what the route validates, with what the catalog adds. Filters and sorting are read by their own
 * middleware, so the route's validation schema does not mention them. Where both describe a parameter, the route's
 * constraints win.
 */
function querySchemaOf(route: InspectedRoute, tool: ToolDefinition): JsonSchema | undefined {
    const validated = route.querySchema && zodToJsonSchema(route.querySchema);
    if (!validated || !tool.query) return validated ?? tool.query;

    const properties = { ...(tool.query.properties as Record<string, JsonSchema>) };
    for (const [name, schema] of Object.entries((validated.properties ?? {}) as Record<string, JsonSchema>)) {
        properties[name] = { ...properties[name], ...schema };
    }
    return { ...validated, ...tool.query, properties };
}

/**
 * A tool's input schema: path parameters at the top level, then `query`, then `body` (or `fileContent` for uploads).
 */
export function buildInputSchema(route: InspectedRoute, tool: ToolDefinition): JsonSchema {
    const properties: Record<string, JsonSchema> = {};
    const required: string[] = [];

    for (const param of route.params) {
        properties[param] = { type: 'string', description: `The ${param} path parameter (usually a record ID)` };
        required.push(param);
    }

    const query = querySchemaOf(route, tool);
    if (query) {
        properties.query = query;
        if (Array.isArray(query.required) && query.required.length > 0) required.push('query');
    } else if (route.method === 'GET') {
        properties.query = FREE_FORM_QUERY;
    }

    if (tool.upload) {
        properties.fileContent = { type: 'string', description: 'The text of the file (CSV)' };
        properties.fileName = { type: 'string', description: 'A file name ending in .csv (default upload.csv)' };
        required.push('fileContent');
    } else if (takesBody(route.method)) {
        const body = route.bodySchema ? zodToJsonSchema(route.bodySchema) : tool.body ?? FREE_FORM_OBJECT;
        properties.body = body;
        if (route.bodySchema || tool.body) required.push('body');
    }

    return { type: 'object', properties, required, additionalProperties: false };
}
