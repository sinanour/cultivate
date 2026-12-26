import { AuthService } from '../auth/auth.service';
import type { APIError } from '../../types';
import { changeGroupHeaders, trackRequest } from '../../utils/change-tracking';
import { geographicFilterEvents } from '../../utils/geographic-filter-events';

const API_BASE_URL = import.meta.env.VITE_BACKEND_URL || '/api/v1';

// Diagnostic cache busting - can be enabled via environment variable
// Set VITE_ENABLE_CACHE_BUSTING=true to add timestamp query parameters to all API requests
// This helps diagnose if caching is the root cause of stale data issues
const ENABLE_CACHE_BUSTING = import.meta.env.VITE_ENABLE_CACHE_BUSTING === 'true';

export class ApiClient {
    static getBaseURL(): string {
        return API_BASE_URL;
    }

    static getAuthHeaders(): HeadersInit {
        const tokens = AuthService.getStoredTokens();
        const headers: HeadersInit = {};

        if (tokens?.accessToken) {
            headers['Authorization'] = `Bearer ${tokens.accessToken}`;
        }

        return headers;
    }

    private static async getHeaders(): Promise<HeadersInit> {
        const tokens = AuthService.getStoredTokens();
        const headers: HeadersInit = {
            'Content-Type': 'application/json',
        };

        if (tokens?.accessToken) {
            headers['Authorization'] = `Bearer ${tokens.accessToken}`;
        }

        return headers;
    }

    private static async handleResponse<T>(response: Response): Promise<T> {
        // Handle 204 No Content
        if (response.status === 204) {
            return {} as T;
        }

        // Parse response body
        const body = await response.json().catch(() => null);

        // Handle errors
        if (!response.ok) {
            const error: APIError = body || { code: 'UNKNOWN_ERROR', message: 'Request failed' };

            // Check for token invalidation - immediately logout without showing error
            if (response.status === 401 && error.code === 'TOKEN_INVALIDATED') {
                // Clear all authentication state
                AuthService.logout();
                // Redirect to login
                window.location.href = '/login';
                throw new Error('Token invalidated');
            }

            // Check for geographic authorization denial
            if (response.status === 403 && error.code === 'GEOGRAPHIC_AUTHORIZATION_DENIED') {
                // Emit event to clear global geographic filter
                geographicFilterEvents.emit();
            }

            const errorObj: any = new Error(error.message);
            errorObj.response = {
                status: response.status,
                data: error,
                headers: response.headers ? Object.fromEntries(response.headers.entries()) : {},
            };
            errorObj.code = error.code;
            throw errorObj;
        }

        // Handle success response with wrapper
        if (body && typeof body === 'object' && 'success' in body) {
            // Check if this is a paginated response (has both data and pagination)
            if ('data' in body && 'pagination' in body) {
                // Return the full paginated response (data + pagination)
                return { data: body.data, pagination: body.pagination } as T;
            }
            // Regular response - return just the data
            if ('data' in body) {
                return body.data as T;
            }
        }

        // Fallback for responses without wrapper
        return body as T;
    }

    private static addCacheBuster(url: string): string {
        if (ENABLE_CACHE_BUSTING) {
            const separator = url.includes('?') ? '&' : '?';
            const bustedUrl = `${url}${separator}_t=${Date.now()}`;
            console.log('[Cache Buster] Request:', bustedUrl);
            return bustedUrl;
        }
        return url;
    }

    static async get<T>(endpoint: string): Promise<T> {
        const url = this.addCacheBuster(`${API_BASE_URL}${endpoint}`);
        const response = await fetch(url, {
            method: 'GET',
            headers: await this.getHeaders(),
            cache: 'no-store', // Never use cached responses
        });

        if (response.status === 401) {
            try {
                await AuthService.refreshToken();
                return this.get<T>(endpoint);
            } catch {
                window.location.href = '/login';
                throw new Error('Authentication failed');
            }
        }

        return this.handleResponse<T>(response);
    }

    /** Download a file. It is whole: if the connection ends early, this fails. */
    static async getBlob(endpoint: string): Promise<Blob> {
        const response = await fetch(this.addCacheBuster(`${API_BASE_URL}${endpoint}`), {
            headers: this.getAuthHeaders(),
            cache: 'no-store',
        });

        if (response.status === 401) {
            try {
                await AuthService.refreshToken();
            } catch {
                window.location.href = '/login';
                throw new Error('Authentication failed');
            }
            return this.getBlob(endpoint);
        }

        return response.ok ? response.blob() : this.handleResponse<never>(response);
    }

    /** @param data sent as JSON, or as it is if it is a Blob or File, whose type is the content type */
    static async post<T>(endpoint: string, data: unknown, signal?: AbortSignal): Promise<T> {
        return trackRequest(endpoint, this.send<T>('POST', endpoint, data, signal));
    }

    static async put<T>(endpoint: string, data: unknown): Promise<T> {
        return trackRequest(endpoint, this.send<T>('PUT', endpoint, data));
    }

    static async patch<T>(endpoint: string, data: unknown): Promise<T> {
        return trackRequest(endpoint, this.send<T>('PATCH', endpoint, data));
    }

    static async delete<T>(endpoint: string): Promise<T> {
        return trackRequest(endpoint, this.send<T>('DELETE', endpoint));
    }

    /** Send a request that may change data. */
    private static async send<T>(method: string, endpoint: string, data?: unknown, signal?: AbortSignal): Promise<T> {
        const url = this.addCacheBuster(`${API_BASE_URL}${endpoint}`);
        const response = await fetch(url, {
            method,
            headers: { ...(await this.getHeaders()), ...(data instanceof Blob ? { 'Content-Type': data.type } : {}), ...changeGroupHeaders() },
            ...(method === 'DELETE' ? {} : { body: data instanceof Blob ? data : JSON.stringify(data) }),
            cache: 'no-store', // Never use cached responses
            ...(signal ? { signal } : {}),
        });

        if (response.status === 401) {
            try {
                await AuthService.refreshToken();
                return this.send<T>(method, endpoint, data, signal);
            } catch {
                window.location.href = '/login';
                throw new Error('Authentication failed');
            }
        }

        return this.handleResponse<T>(response);
    }
}
