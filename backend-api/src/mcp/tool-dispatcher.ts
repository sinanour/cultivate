import http from 'http';
import type { AddressInfo } from 'net';
import type { Application } from 'express';
import type { McpTool } from './tool-registry';

/** Longest tool result text: beyond it the agent is asked to page or filter. */
export const MAX_RESULT_CHARS = 100_000;

export interface ToolCallContext {
    /** The caller's own Authorization header: the API applies all its rules to it */
    authorization: string;
    /** The MCP client's IP, so that the API's rate limits and logs see the real client */
    clientIp?: string;
}

export interface ToolResult {
    [key: string]: unknown;
    content: Array<{ type: 'text'; text: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
}

type QueryValue = string | number | boolean | null | undefined | Array<string | number | boolean>;

/** The request a tool call stands for. */
export interface ApiRequest {
    method: string;
    path: string;
    headers: Record<string, string>;
    body?: string | FormData;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Builds the API request for a tool call. Throws (with a message for the agent) when the arguments do not fit. */
export function buildApiRequest(tool: McpTool, args: Record<string, unknown> | undefined, context: ToolCallContext): ApiRequest {
    const input = args ?? {};
    const { route, definition } = tool;

    let path = route.path;
    for (const param of route.params) {
        const value = input[param];
        if (typeof value !== 'string' && typeof value !== 'number') {
            throw new Error(`${param} is required`);
        }
        const text = String(value);
        if (!text) throw new Error(`${param} must not be empty`);
        path = path.replace(`:${param}`, encodeURIComponent(text));
    }

    const search = new URLSearchParams();
    if (input.query !== undefined) {
        if (!isObject(input.query)) throw new Error('query must be an object of parameter names and values');
        for (const [key, value] of Object.entries(input.query as Record<string, QueryValue>)) {
            if (value === undefined || value === null) continue;
            for (const item of Array.isArray(value) ? value : [value]) search.append(key, String(item));
        }
    }
    const queryString = search.toString();

    const headers: Record<string, string> = { authorization: context.authorization, accept: 'application/json, text/csv;q=0.9, */*;q=0.1' };
    if (context.clientIp) headers['x-forwarded-for'] = context.clientIp;

    let body: string | FormData | undefined;
    if (definition.upload) {
        if (typeof input.fileContent !== 'string') throw new Error('fileContent is required: the text of the file');
        const fileName = typeof input.fileName === 'string' && /\.(csv|tsv|txt)$/i.test(input.fileName) ? input.fileName : 'upload.csv';
        const form = new FormData();
        form.append(definition.upload.field, new Blob([input.fileContent], { type: definition.upload.accept }), fileName);
        body = form;
    } else if (route.method !== 'GET' && route.method !== 'DELETE') {
        const payload = input.body ?? {};
        if (!isObject(payload) && !Array.isArray(payload)) throw new Error('body must be a JSON object');
        body = JSON.stringify(payload);
        headers['content-type'] = 'application/json';
    }

    return { method: route.method, path: queryString ? `${path}?${queryString}` : path, headers, body };
}

function truncate(text: string): string {
    if (text.length <= MAX_RESULT_CHARS) return text;
    return (
        `${text.slice(0, MAX_RESULT_CHARS)}\n\n[Truncated: the response has ${text.length} characters. ` +
        'Ask for less: use page and limit, filters, or a narrower geographic area.]'
    );
}

/** Turns an API response into a tool result: errors are results too, so that the agent can correct its request. */
export function toToolResult(status: number, contentType: string, text: string): ToolResult {
    const ok = status >= 200 && status < 300;
    let parsed: unknown;
    if (contentType.includes('application/json') && text) {
        try {
            parsed = JSON.parse(text);
        } catch {
            parsed = undefined;
        }
    }
    const body = parsed !== undefined ? JSON.stringify(parsed) : text.replace(/^\uFEFF/, '');

    if (!ok) {
        return { content: [{ type: 'text', text: truncate(`HTTP ${status}: ${body || '(no body)'}`) }], isError: true };
    }
    const result: ToolResult = { content: [{ type: 'text', text: truncate(body || `HTTP ${status}`) }] };
    if (isObject(parsed) && body.length <= MAX_RESULT_CHARS) result.structuredContent = parsed;
    return result;
}

/**
 * Performs tool calls as API requests through the same Express application, over an internal loopback listener, so
 * that every middleware (authentication, authorization, validation, rate limits, audit log, undo) applies unchanged.
 */
export class ToolDispatcher {
    private server?: http.Server;
    private origin?: Promise<string>;

    constructor(private app: Application) { }

    private listen(): Promise<string> {
        if (!this.origin) {
            this.origin = new Promise((resolve, reject) => {
                const server = http.createServer(this.app);
                server.once('error', reject);
                server.listen(0, '127.0.0.1', () => {
                    server.unref();
                    this.server = server;
                    resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
                });
            });
            this.origin.catch(() => {
                this.origin = undefined;
            });
        }
        return this.origin;
    }

    async call(tool: McpTool, args: Record<string, unknown> | undefined, context: ToolCallContext): Promise<ToolResult> {
        let request: ApiRequest;
        try {
            request = buildApiRequest(tool, args, context);
        } catch (error) {
            return { content: [{ type: 'text', text: `Invalid arguments: ${(error as Error).message}` }], isError: true };
        }
        const origin = await this.listen();
        const response = await fetch(`${origin}${request.path}`, {
            method: request.method,
            headers: request.headers,
            body: request.body,
        });
        const text = await response.text();
        return toToolResult(response.status, response.headers.get('content-type') ?? '', text);
    }

    async close(): Promise<void> {
        const server = this.server;
        this.server = undefined;
        this.origin = undefined;
        if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}
