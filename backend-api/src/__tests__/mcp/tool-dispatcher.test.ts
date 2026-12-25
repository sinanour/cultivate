import { buildApiRequest, MAX_RESULT_CHARS, toToolResult } from '../../mcp/tool-dispatcher';
import type { McpTool } from '../../mcp/tool-registry';
import type { ToolDefinition } from '../../mcp/tool-catalog';

function tool(method: string, path: string, definition: Partial<ToolDefinition> = {}): McpTool {
    return {
        name: 'probe',
        title: 'Probe',
        description: 'A probe tool',
        inputSchema: { type: 'object' },
        annotations: { title: 'Probe', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        route: { method, path, key: `${method} ${path}`, params: [...path.matchAll(/:(\w+)/g)].map((m) => m[1]) },
        definition: { name: 'probe', title: 'Probe', description: 'A probe tool', access: 'write', ...definition },
    };
}

const context = { authorization: 'Bearer abc', clientIp: '203.0.113.9' };

describe('buildApiRequest', () => {
    it('fills in and encodes path parameters, and forwards the token and client IP', () => {
        const request = buildApiRequest(tool('GET', '/api/v1/activities/:id/participants/:participantId'), { id: 'a/b', participantId: 'p 1' }, context);
        expect(request.method).toBe('GET');
        expect(request.path).toBe('/api/v1/activities/a%2Fb/participants/p%201');
        expect(request.headers.authorization).toBe('Bearer abc');
        expect(request.headers['x-forwarded-for']).toBe('203.0.113.9');
        expect(request.body).toBeUndefined();
    });

    it('requires path parameters', () => {
        expect(() => buildApiRequest(tool('GET', '/api/v1/venues/:id'), {}, context)).toThrow('id is required');
        expect(() => buildApiRequest(tool('GET', '/api/v1/venues/:id'), { id: '' }, context)).toThrow('must not be empty');
    });

    it('sends query parameters by name, repeating arrays and skipping nulls', () => {
        const request = buildApiRequest(
            tool('GET', '/api/v1/activities'),
            { query: { 'filter[status][eq]': ['ACTIVE', 'PLANNED'], page: 2, ongoing: true, skip: null } },
            context
        );
        const [path, query] = request.path.split('?');
        expect(path).toBe('/api/v1/activities');
        const params = new URLSearchParams(query);
        expect(params.getAll('filter[status][eq]')).toEqual(['ACTIVE', 'PLANNED']);
        expect(params.get('page')).toBe('2');
        expect(params.get('ongoing')).toBe('true');
        expect(params.has('skip')).toBe(false);
    });

    it('refuses a query that is not an object', () => {
        expect(() => buildApiRequest(tool('GET', '/api/v1/activities'), { query: 'page=1' }, context)).toThrow(/query must be an object/);
    });

    it('sends the body as JSON, and an empty object when there is none', () => {
        const withBody = buildApiRequest(tool('POST', '/api/v1/venues'), { body: { name: 'Hall' } }, context);
        expect(withBody.headers['content-type']).toBe('application/json');
        expect(JSON.parse(withBody.body as string)).toEqual({ name: 'Hall' });
        expect(buildApiRequest(tool('POST', '/api/v1/undo'), {}, context).body).toBe('{}');
        expect(() => buildApiRequest(tool('POST', '/api/v1/venues'), { body: 'Hall' }, context)).toThrow(/JSON object/);
    });

    it('sends no body for DELETE', () => {
        expect(buildApiRequest(tool('DELETE', '/api/v1/venues/:id'), { id: 'x', body: { a: 1 } }, context).body).toBeUndefined();
    });

    it('uploads file text as multipart form data', async () => {
        const upload = tool('POST', '/api/v1/imports/parse', { upload: { field: 'file', accept: 'text/csv' } });
        const request = buildApiRequest(upload, { fileContent: 'name\nAda\n', fileName: 'people.csv' }, context);
        expect(request.body).toBeInstanceOf(FormData);
        expect(request.headers['content-type']).toBeUndefined();
        const file = (request.body as FormData).get('file') as File;
        expect(file.name).toBe('people.csv');
        expect(await file.text()).toBe('name\nAda\n');

        const renamed = buildApiRequest(upload, { fileContent: 'x', fileName: 'evil.exe' }, context);
        expect(((renamed.body as FormData).get('file') as File).name).toBe('upload.csv');
        expect(() => buildApiRequest(upload, {}, context)).toThrow(/fileContent is required/);
    });
});

describe('toToolResult', () => {
    it('returns JSON as text and structured content', () => {
        const result = toToolResult(200, 'application/json; charset=utf-8', '{"success":true,"data":{"id":"1"}}');
        expect(result.isError).toBeUndefined();
        expect(result.content[0].text).toBe('{"success":true,"data":{"id":"1"}}');
        expect(result.structuredContent).toEqual({ success: true, data: { id: '1' } });
    });

    it('returns errors as results the agent can read', () => {
        const result = toToolResult(409, 'application/json', '{"code":"VERSION_CONFLICT","message":"Changed meanwhile"}');
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toBe('HTTP 409: {"code":"VERSION_CONFLICT","message":"Changed meanwhile"}');
        expect(result.structuredContent).toBeUndefined();
    });

    it('returns CSV as text without the byte order mark', () => {
        const result = toToolResult(200, 'text/csv; charset=utf-8', '\uFEFFname\nAda\n');
        expect(result.content[0].text).toBe('name\nAda\n');
        expect(result.structuredContent).toBeUndefined();
    });

    it('truncates long results and says how to ask for less', () => {
        const long = JSON.stringify({ data: 'x'.repeat(MAX_RESULT_CHARS + 10) });
        const result = toToolResult(200, 'application/json', long);
        expect(result.content[0].text.length).toBeLessThan(long.length + 300);
        expect(result.content[0].text).toContain('[Truncated');
        expect(result.content[0].text).toContain('page and limit');
        expect(result.structuredContent).toBeUndefined();
    });

    it('handles empty responses', () => {
        expect(toToolResult(204, '', '').content[0].text).toBe('HTTP 204');
        expect(toToolResult(500, '', '').content[0].text).toBe('HTTP 500: (no body)');
    });
});
