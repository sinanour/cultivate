import { useCallback, useMemo, useState } from 'react';
import type { PropertyFilterProps } from '@cloudscape-design/components/property-filter';
import type { FilterProperty } from '../components/common/FilterGroupingPanel';
import { activityCategoryService } from '../services/api/activity-category.service';
import { ActivityTypeService } from '../services/api/activity-type.service';
import { PopulationService } from '../services/api/population.service';
import { VenueService } from '../services/api/venue.service';
import { namesInToken } from '../utils/saved-report.utils';
import { useGlobalGeographicFilter } from './useGlobalGeographicFilter';

/**
 * What the engagement and growth reports can be filtered by. Filter tokens hold the names of records, while the API
 * takes their IDs, so this also keeps track of which ID each name shown stands for.
 */
export function useReportFilterProperties() {
    const { selectedGeographicAreaId } = useGlobalGeographicFilter();
    // Names are only unique within a property: an activity type and a category may share one. The cache is not for
    // display, so it changes in place; whatever is remembered can be looked up at once.
    const [cache] = useState(() => {
        const ids = new Map<string, string>();
        const key = (propertyKey: string, name: string) => `${propertyKey}:${name}`;
        return {
            get: (propertyKey: string, name: string) => ids.get(key(propertyKey, name)),
            set: (propertyKey: string, name: string, id: string) => void ids.set(key(propertyKey, name), id),
        };
    });

    const filterProperties: FilterProperty[] = useMemo(() => {
        const property = (
            key: string,
            propertyLabel: string,
            search: (text: string) => Promise<Array<{ id: string; name: string }>>
        ): FilterProperty => ({
            key,
            propertyLabel,
            groupValuesLabel: `${propertyLabel} values`,
            operators: ['='],
            loadItems: async (text: string) => {
                const records = await search(text);
                records.forEach(({ id, name }) => {
                    // Venues can have the same name. Keep the one in use, such as that of the open saved report.
                    if (!cache.get(key, name)) cache.set(key, name, id);
                });
                return records.map(({ name }) => ({ propertyKey: key, value: name, label: name }));
            },
        });
        const matching = <T extends { name: string }>(records: T[], text: string) =>
            records.filter(({ name }) => !text || name.toLowerCase().includes(text.toLowerCase()));

        return [
            property('activityCategory', 'Activity Category', async (text) =>
                matching(await activityCategoryService.getActivityCategories(), text)
            ),
            property('activityType', 'Activity Type', async (text) => matching(await ActivityTypeService.getActivityTypes(), text)),
            property('venue', 'Venue', async (text) => {
                const venues = await VenueService.getVenuesFlexible({
                    page: 1,
                    limit: 50,
                    geographicAreaId: selectedGeographicAreaId,
                    filter: text ? { name: text } : undefined,
                });
                return venues.data;
            }),
            property('population', 'Population', async (text) => matching(await PopulationService.getPopulations(), text)),
        ];
    }, [cache, selectedGeographicAreaId]);

    /** The IDs to filter a property by, or undefined for no filter. */
    const getIds = useCallback(
        (query: PropertyFilterProps.Query, propertyKey: string): string[] | undefined => {
            const ids = query.tokens
                .filter((token) => token.propertyKey === propertyKey && token.operator === '=')
                .flatMap((token) => namesInToken(token, (name) => !!cache.get(propertyKey, name)))
                .flatMap((name) => cache.get(propertyKey, name) ?? []);
            return ids.length > 0 ? ids : undefined;
        },
        [cache]
    );

    /** The ID a name stands for, looking it up when it was typed rather than chosen. */
    const resolveId = useCallback(
        async (propertyKey: string, name: string): Promise<string | undefined> => {
            if (!cache.get(propertyKey, name)) {
                const property = filterProperties.find(({ key }) => key === propertyKey);
                await property?.loadItems(name, property);
            }
            return cache.get(propertyKey, name);
        },
        [cache, filterProperties]
    );

    return { filterProperties, getIds, resolveId, rememberId: cache.set };
}
