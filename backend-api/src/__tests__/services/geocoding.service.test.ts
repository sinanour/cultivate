import { GeocodingService } from '../../services/geocoding.service';
import axios from 'axios';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('GeocodingService', () => {
    let service: GeocodingService;

    beforeEach(() => {
        service = new GeocodingService();
        service.clearCache();
        jest.clearAllMocks();
    });

    describe('geocodeAddress', () => {
        it('should geocode address successfully', async () => {
            const mockResponse = {
                data: [
                    {
                        lat: '40.7128',
                        lon: '-74.0060',
                        display_name: 'New York, NY, USA',
                        address: {
                            city: 'New York',
                            state: 'New York',
                            country: 'USA',
                            postcode: '10001'
                        },
                        boundingbox: ['40.7', '40.8', '-74.1', '-74.0']
                    }
                ],
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {} as any
            };

            mockedAxios.get.mockResolvedValue(mockResponse);

            const result = await service.geocodeAddress('New York, NY');

            expect(result).toHaveLength(1);
            expect(result[0].latitude).toBe(40.7128);
            expect(result[0].longitude).toBe(-74.0060);
            expect(result[0].displayName).toBe('New York, NY, USA');
            expect(mockedAxios.get).toHaveBeenCalledWith(
                expect.stringContaining('nominatim.openstreetmap.org/search'),
                expect.objectContaining({
                    headers: {
                        'User-Agent': 'Cultivate/1.0'
                    }
                })
            );
        });

        it('should throw error for empty address', async () => {
            await expect(service.geocodeAddress('')).rejects.toThrow('Address is required');
        });

        it('should return cached results on subsequent calls', async () => {
            const mockResponse = {
                data: [
                    {
                        lat: '40.7128',
                        lon: '-74.0060',
                        display_name: 'New York, NY, USA',
                        address: {},
                        boundingbox: []
                    }
                ],
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {} as any
            };

            mockedAxios.get.mockResolvedValue(mockResponse);

            // First call
            await service.geocodeAddress('New York, NY');

            // Second call should use cache
            const result = await service.geocodeAddress('New York, NY');

            expect(result).toHaveLength(1);
            expect(mockedAxios.get).toHaveBeenCalledTimes(1); // Only called once
        });

        it('should handle API errors gracefully', async () => {
            mockedAxios.get.mockRejectedValue({
                response: {
                    status: 500,
                    statusText: 'Internal Server Error'
                }
            });

            await expect(service.geocodeAddress('Invalid Address')).rejects.toThrow('Geocoding failed');
        });

        it('should handle network errors', async () => {
            mockedAxios.get.mockRejectedValue(new Error('Network error'));

            await expect(service.geocodeAddress('Test Address')).rejects.toThrow('Geocoding failed: Network error');
        });
    });

    describe('structured search', () => {
        const place = (name: string) => ({ lat: '1', lon: '2', display_name: name });
        const queries = () =>
            mockedAxios.get.mock.calls.map(([, config]) => {
                const params = Object.entries(config!.params as Record<string, unknown>);
                return Object.fromEntries(params.filter(([key]) => !['format', 'limit', 'addressdetails'].includes(key)));
            });
        const areas = [
            { name: 'Toronto', areaType: 'CITY' as const },
            { name: 'Ontario', areaType: 'PROVINCE' as const },
            { name: 'Canada', areaType: 'COUNTRY' as const },
        ];
        const structured = { street: '100 Queen St W', city: 'Toronto', state: 'Ontario', country: 'CA' };
        const freeform = { q: 'Unit 5, 100 Queen St W' };

        beforeEach(() => {
            mockedAxios.get.mockReset();
            jest.spyOn(console, 'warn').mockImplementation();
        });

        afterEach(() => jest.restoreAllMocks());

        it('should search for the parsed address, completed from the geographic area', async () => {
            mockedAxios.get.mockResolvedValueOnce({ data: [place('structured')] });

            const results = await service.geocodeAddress(freeform.q, areas);

            expect(results[0].displayName).toBe('structured');
            expect(queries()).toEqual([structured]);
        });

        it('should fall back to the address as entered if nothing is found, and cache both', async () => {
            mockedAxios.get.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [place('freeform')] });

            await service.geocodeAddress(freeform.q, areas);
            const results = await service.geocodeAddress(freeform.q, areas);

            expect(results[0].displayName).toBe('freeform');
            expect(queries()).toEqual([structured, freeform]);
        });

        it('should fall back if the structured request fails, at most one request per second', async () => {
            const times: number[] = [];
            mockedAxios.get.mockImplementation(async (_url, config) => {
                times.push(Date.now());
                if (!(config!.params as Record<string, unknown>).q) throw { response: { status: 400, statusText: 'Bad Request' } };
                return { data: [place('freeform')] };
            });

            const results = await service.geocodeAddress(freeform.q, areas);

            expect(results[0].displayName).toBe('freeform');
            expect(queries()).toEqual([structured, freeform]);
            expect(times[1] - times[0]).toBeGreaterThanOrEqual(990);
        });

        it('should only send the freeform query if the address cannot be parsed', async () => {
            mockedAxios.get.mockResolvedValueOnce({ data: [place('freeform')] });

            await service.geocodeAddress('M5H 2N2', areas);

            expect(queries()).toEqual([{ q: 'M5H 2N2' }]);
        });

        it('should space out concurrent requests', async () => {
            const times: number[] = [];
            mockedAxios.get.mockImplementation(async () => {
                times.push(Date.now());
                return { data: [place('structured')] };
            });

            await Promise.all(['1 Main St', '2 Main St', '3 Main St'].map((address) => service.geocodeAddress(address)));

            expect(times[1] - times[0]).toBeGreaterThanOrEqual(990);
            expect(times[2] - times[1]).toBeGreaterThanOrEqual(990);
        });
    });

    describe('clearCache', () => {
        it('should clear the cache', async () => {
            const mockResponse = {
                data: [
                    {
                        lat: '40.7128',
                        lon: '-74.0060',
                        display_name: 'New York, NY, USA',
                        address: {},
                        boundingbox: []
                    }
                ],
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {} as any
            };

            mockedAxios.get.mockResolvedValue(mockResponse);

            // Add to cache
            await service.geocodeAddress('New York, NY');
            expect(service.getCacheSize()).toBe(1);

            // Clear cache
            service.clearCache();
            expect(service.getCacheSize()).toBe(0);
        });
    });
});
