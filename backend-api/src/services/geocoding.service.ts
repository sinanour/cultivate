/**
 * Geocoding Service
 * 
 * Proxies geocoding requests to Nominatim API with proper User-Agent header.
 * This service runs on the backend to bypass browser restrictions on User-Agent headers.
 * 
 * API Documentation: https://nominatim.org/release-docs/latest/api/Overview/
 * Usage Policy: https://operations.osmfoundation.org/policies/nominatim/
 */

import axios from 'axios';
import { AddressArea, parseAddress } from '../utils/address-parser';
import { logger } from '../utils/logger';

export interface GeocodingResult {
    latitude: number;
    longitude: number;
    displayName: string;
    address: {
        road?: string;
        city?: string;
        state?: string;
        country?: string;
        postcode?: string;
    };
    boundingBox?: [number, number, number, number];
}

interface NominatimResponse {
    lat: string;
    lon: string;
    display_name: string;
    address?: {
        road?: string;
        city?: string;
        state?: string;
        country?: string;
        postcode?: string;
    };
    boundingbox?: string[];
}

export class GeocodingService {
    private static readonly BASE_URL = 'https://nominatim.openstreetmap.org';
    private static readonly USER_AGENT = 'Cultivate/1.0';
    private static readonly RATE_LIMIT_MS = 1000; // 1 request per second
    private static nextRequestTime = 0;
    private static cache = new Map<string, GeocodingResult[]>();

    /**
     * Geocode an address to coordinates using Nominatim API
     *
     * Nominatim handles structured queries better than freeform ones, so the address is parsed into its fields first.
     * If that fails, or if the structured query fails or finds nothing, the address is searched for as entered.
     *
     * @param address - Full address string to geocode
     * @param areas - The geographic area of the address, followed by its ancestors from closest to most distant.
     *   They fill in the city, state and country that the address leaves out.
     * @returns Array of geocoding results (may be empty if no results found)
     * @throws Error if API request fails
     */
    async geocodeAddress(address: string, areas: AddressArea[] = []): Promise<GeocodingResult[]> {
        if (!address || address.trim().length === 0) {
            throw new Error('Address is required for geocoding');
        }

        const results = await this.searchStructured(address, areas);
        return results.length > 0 ? results : this.search({ q: address.trim() });
    }

    /**
     * Search for the parsed address
     * @returns Array of geocoding results, empty if the address could not be parsed or the request failed
     */
    private async searchStructured(address: string, areas: AddressArea[]): Promise<GeocodingResult[]> {
        try {
            const structuredAddress = parseAddress(address, areas);
            return structuredAddress ? await this.search({ ...structuredAddress }) : [];
        } catch (error) {
            // Addresses are personal data, so they are left out of the log.
            logger.warn('Structured geocoding failed, falling back to freeform:', error instanceof Error ? error.message : error);
            return [];
        }
    }

    /**
     * Send a search request to the Nominatim API, unless its results are cached
     *
     * @param query - Either the freeform query `q` or the fields of a structured query, which cannot be combined
     * @throws Error if API request fails
     */
    private async search(query: Record<string, string>): Promise<GeocodingResult[]> {
        const cacheKey = JSON.stringify(Object.entries(query).sort()).toLowerCase();
        const cachedResults = GeocodingService.cache.get(cacheKey);
        if (cachedResults) {
            return cachedResults;
        }

        // Enforce rate limiting (1 request per second)
        await this.enforceRateLimit();

        try {
            // Make API request with proper User-Agent header
            const response = await axios.get<NominatimResponse[]>(
                `${GeocodingService.BASE_URL}/search`,
                {
                    params: {
                        ...query,
                        format: 'json',
                        limit: 5,
                        addressdetails: 1
                    },
                    headers: {
                        'User-Agent': GeocodingService.USER_AGENT
                    },
                    timeout: 10000 // 10 second timeout
                }
            );

            // Transform to our format
            const results: GeocodingResult[] = response.data.map((item) => ({
                latitude: parseFloat(item.lat),
                longitude: parseFloat(item.lon),
                displayName: item.display_name,
                address: item.address || {},
                boundingBox: item.boundingbox
                    ? [
                        parseFloat(item.boundingbox[0]),
                        parseFloat(item.boundingbox[1]),
                        parseFloat(item.boundingbox[2]),
                        parseFloat(item.boundingbox[3])
                    ]
                    : undefined
            }));

            // Cache results
            GeocodingService.cache.set(cacheKey, results);

            return results;
        } catch (error) {
            if (error && typeof error === 'object' && 'response' in error) {
                const axiosError = error as { response?: { status: number; statusText: string }; request?: unknown };
                if (axiosError.response) {
                    throw new Error(`Geocoding failed: ${axiosError.response.status} ${axiosError.response.statusText}`, { cause: error });
                } else if (axiosError.request) {
                    throw new Error('Geocoding failed: No response from Nominatim API', { cause: error });
                }
            }
            throw new Error('Geocoding failed: Network error', { cause: error });
        }
    }

    /**
     * Enforce rate limiting to respect Nominatim usage policy
     * Waits if necessary to maintain max 1 request per second, across concurrent and failed requests
     */
    private async enforceRateLimit(): Promise<void> {
        const now = Date.now();
        const requestTime = Math.max(now, GeocodingService.nextRequestTime);
        GeocodingService.nextRequestTime = requestTime + GeocodingService.RATE_LIMIT_MS;

        if (requestTime > now) {
            await new Promise(resolve => setTimeout(resolve, requestTime - now));
        }
    }

    /**
     * Clear the geocoding cache
     * Useful for testing or when memory needs to be freed
     */
    clearCache(): void {
        GeocodingService.cache.clear();
    }

    /**
     * Get cache size (for debugging/monitoring)
     */
    getCacheSize(): number {
        return GeocodingService.cache.size;
    }
}
