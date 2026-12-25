import { Application, NextFunction, Response, Router } from 'express';
import { createMcpHandler, McpRequestContext, Server } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { UserRole } from '@prisma/client';
import { AuthMiddleware, isOAuthAccessToken } from '../middleware/auth.middleware';
import { mcpRateLimiter } from '../middleware/rate-limit.middleware';
import { MCP_INSTRUCTIONS } from '../mcp/instructions';
import { ToolDispatcher } from '../mcp/tool-dispatcher';
import { Principal, ToolRegistry, unavailableReason } from '../mcp/tool-registry';
import { AuthenticatedRequest } from '../types/express.types';
import { mcpResourceUrl, protectedResourceMetadataUrl } from '../utils/public-url';
import { logger } from '../utils/logger';

/** What the MCP server knows about the caller, from the verified access token. */
interface McpCaller extends Principal {
    authorization: string;
    clientIp?: string;
}

type McpRequest = AuthenticatedRequest & {
    auth?: { token: string; clientId: string; scopes: string[]; expiresAt?: number; resource?: URL; extra?: Record<string, unknown> };
};

function challenge(res: Response, error?: { code: string; description: string }) {
    const parts = [`resource_metadata="${protectedResourceMetadataUrl()}"`];
    if (error) parts.push(`error="${error.code}"`, `error_description="${error.description.replace(/"/g, "'")}"`);
    res.setHeader('WWW-Authenticate', `Bearer ${parts.join(', ')}`);
    res.status(401).json({ error: error?.code ?? 'unauthorized', error_description: error?.description ?? 'An OAuth access token is required' });
}

/**
 * The hosted MCP server at /mcp: stateless Streamable HTTP, one tool per API route, for OAuth access tokens issued
 * for it. See .kiro/specs/mcp-server/design.md.
 */
export class McpRoutes {
    readonly router = Router();
    readonly registry: ToolRegistry;
    readonly dispatcher: ToolDispatcher;
    private readonly nodeHandler: ReturnType<typeof toNodeHandler>;
    private readonly mcpHandler: ReturnType<typeof createMcpHandler>;

    constructor(app: Application, private authMiddleware: AuthMiddleware) {
        this.registry = new ToolRegistry(app);
        this.dispatcher = new ToolDispatcher(app);
        this.mcpHandler = createMcpHandler((ctx) => this.createServer(ctx), {
            legacy: 'stateless',
            onerror: (error) => logger.warn('MCP request failed:', error.message),
        });
        this.nodeHandler = toNodeHandler(this.mcpHandler, {
            onerror: (error) => logger.error('MCP handler error:', error),
        });

        this.router.post('/', this.authenticate(), mcpRateLimiter, async (req: McpRequest, res: Response, next: NextFunction) => {
            try {
                await this.nodeHandler(req as never, res as never, req.body);
            } catch (error) {
                next(error);
            }
        });
        const notAllowed = (_req: unknown, res: Response) =>
            res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
        this.router.get('/', notAllowed);
        this.router.delete('/', notAllowed);
    }

    /** Accepts only OAuth access tokens issued for this MCP server (RFC 8707 audience), with the RFC 9728 challenge. */
    private authenticate() {
        return async (req: McpRequest, res: Response, next: NextFunction) => {
            const header = req.headers.authorization;
            if (!header) return challenge(res);
            const [scheme, token] = header.split(' ');
            if (scheme !== 'Bearer' || !token) {
                return challenge(res, { code: 'invalid_request', description: 'Expected: Authorization: Bearer <access token>' });
            }
            try {
                const resolution = await this.authMiddleware.resolveToken(token);
                if ('rejection' in resolution) {
                    return challenge(res, { code: 'invalid_token', description: resolution.rejection.message });
                }
                const { payload } = resolution;
                if (!isOAuthAccessToken(payload)) {
                    return challenge(res, { code: 'invalid_token', description: 'Connect with OAuth: web app sign-in tokens are not accepted here' });
                }
                req.user = payload;
                const caller: McpCaller = { role: payload.role, scope: payload.scope, authorization: header, clientIp: req.ip };
                req.auth = {
                    token,
                    clientId: payload.client_id ?? '',
                    scopes: (payload.scope ?? '').split(' ').filter(Boolean),
                    expiresAt: payload.exp,
                    resource: new URL(mcpResourceUrl()),
                    extra: { caller },
                };
                next();
            } catch (error) {
                next(error);
            }
        };
    }

    private createServer(ctx: McpRequestContext): Server {
        const caller = ctx.authInfo?.extra?.caller as McpCaller | undefined;
        const server = new Server(
            { name: 'cultivate', title: 'Cultivate', version: process.env.APP_VERSION || '1.0.0' },
            { capabilities: { tools: {} }, instructions: MCP_INSTRUCTIONS }
        );
        const principal: Principal = caller ?? { role: UserRole.READ_ONLY, scope: '' };

        server.setRequestHandler('tools/list', async () => ({
            tools: this.registry.forPrincipal(principal).map((tool) => ({
                name: tool.name,
                title: tool.title,
                description: tool.description,
                inputSchema: tool.inputSchema as { type: 'object' },
                annotations: tool.annotations,
            })),
        }));

        server.setRequestHandler('tools/call', async (request) => {
            const { name, arguments: args } = request.params;
            const tool = this.registry.find(name);
            if (!tool) return { content: [{ type: 'text' as const, text: `Unknown tool: ${name}` }], isError: true };
            const reason = unavailableReason(tool, principal);
            if (reason || !caller) {
                return { content: [{ type: 'text' as const, text: reason ?? 'Not authenticated' }], isError: true };
            }
            return this.dispatcher.call(tool, args as Record<string, unknown> | undefined, {
                authorization: caller.authorization,
                clientIp: caller.clientIp,
            });
        });

        return server;
    }

    async close(): Promise<void> {
        await this.mcpHandler.close();
        await this.dispatcher.close();
    }
}
