// Color palette for activity types and categories
const COLORS = [
    '#3b82f6', // blue
    '#10b981', // green
    '#f59e0b', // amber
    '#ef4444', // red
    '#8b5cf6', // purple
    '#ec4899', // pink
    '#14b8a6', // teal
    '#f97316', // orange
    '#6366f1', // indigo
    '#84cc16', // lime
];

// Cache for consistent color assignment
const activityTypeColorCache = new Map<string, string>();
const activityCategoryColorCache = new Map<string, string>();

/**
 * Get consistent color for an activity type
 */
export function getActivityTypeColor(activityTypeId: string): string {
    if (!activityTypeColorCache.has(activityTypeId)) {
        const index = activityTypeColorCache.size % COLORS.length;
        activityTypeColorCache.set(activityTypeId, COLORS[index]);
    }
    return activityTypeColorCache.get(activityTypeId)!;
}

/**
 * Get consistent color for an activity category
 */
export function getActivityCategoryColor(activityCategoryId: string): string {
    if (!activityCategoryColorCache.has(activityCategoryId)) {
        const index = activityCategoryColorCache.size % COLORS.length;
        activityCategoryColorCache.set(activityCategoryId, COLORS[index]);
    }
    return activityCategoryColorCache.get(activityCategoryId)!;
}

/**
 * Clear color caches (useful for testing)
 */
export function clearColorCaches() {
    activityTypeColorCache.clear();
    activityCategoryColorCache.clear();
}

/**
 * Pin color for participant home markers (single series, so no legend)
 */
export const PARTICIPANT_HOME_COLOR = '#3b82f6';

/**
 * Venue type legend entries and pin colors (aligned with VenueTypeBadge: residence green, public building orange)
 */
export const VENUE_TYPE_LEGEND = [
    { id: 'PUBLIC_BUILDING', name: 'Public Building', color: '#f97316' },
    { id: 'PRIVATE_RESIDENCE', name: 'Private Residence', color: '#10b981' },
    { id: 'UNSPECIFIED', name: 'Unspecified', color: '#6b7280' },
] as const;

/**
 * Get color for a venue type; null/undefined maps to the "Unspecified" color
 */
export function getVenueTypeColor(venueType: string | null | undefined): string {
    const entry = VENUE_TYPE_LEGEND.find(item => item.id === (venueType ?? 'UNSPECIFIED'));
    return (entry ?? VENUE_TYPE_LEGEND[2]).color;
}
