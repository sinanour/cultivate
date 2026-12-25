import { ApiClient } from './api.client';

/** Read access: the agent can look things up. Always granted with any access. */
export const READ_SCOPE = 'cultivate:read';
/** Write access: the agent can make changes, within the user's own role and areas. */
export const WRITE_SCOPE = 'cultivate:write';

/** An app (such as an AI agent through MCP) asking to act as the user. See docs/MCP.md. */
export interface ConsentRequest {
    id: string;
    client: { id: string; name: string; uri: string | null; logoUri: string | null };
    /** Where the browser goes back to once the user decides */
    redirectHost: string;
    requestedScopes: string[];
    /** What this user may grant: write access needs a role that can change data */
    grantableScopes: string[];
    expiresAt: string;
}

/** An app the user has connected. */
export interface ConnectedApp {
    id: string;
    clientName: string;
    clientUri: string | null;
    scopes: string[];
    createdAt: string;
    lastUsedAt: string | null;
}

export class OAuthService {
    static async getRequest(id: string): Promise<ConsentRequest> {
        return ApiClient.get<ConsentRequest>(`/oauth/requests/${encodeURIComponent(id)}`);
    }

    /** Allows or denies the app; returns where to send the browser (back to the app). */
    static async decide(id: string, approve: boolean, scopes?: string[]): Promise<string> {
        const result = await ApiClient.post<{ redirectTo: string }>(`/oauth/requests/${encodeURIComponent(id)}/decision`, {
            approve,
            ...(scopes ? { scopes } : {}),
        });
        return result.redirectTo;
    }

    static async getConnectedApps(): Promise<ConnectedApp[]> {
        return ApiClient.get<ConnectedApp[]>('/oauth/grants');
    }

    static async disconnect(id: string): Promise<void> {
        await ApiClient.delete(`/oauth/grants/${encodeURIComponent(id)}`);
    }
}
