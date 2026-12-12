import { Prisma } from '@prisma/client';

export type SortOrder = 'asc' | 'desc';

/** A column to sort a list by, as requested by the client. */
export interface ListSort {
    by: string;
    order: SortOrder;
}

export interface SortDefinition<OrderBy> {
    /** How to order by each column the client may name. */
    columns: Record<string, (order: SortOrder) => OrderBy | OrderBy[]>;
    /**
     * The order of rows that are equal in the sorted column. It must end in a unique field: otherwise PostgreSQL may
     * order equal rows differently for each page, so that some rows appear on two pages and others on none.
     */
    tieBreakers: OrderBy[];
}

const opposite = (order: SortOrder): SortOrder => (order === 'asc' ? 'desc' : 'asc');

/** For optional fields: blank values come last in either direction. */
const blanksLast = (sort: SortOrder) => ({ sort, nulls: 'last' as const });

type VenueViewOrderBy = Prisma.ParticipantCurrentVenueOrderByWithRelationInput & Prisma.ActivityCurrentVenueOrderByWithRelationInput;

/** Columns for the venue an activity takes place at, or a participant lives at, right now. */
const currentVenueColumns: Record<string, (order: SortOrder) => { venueView: VenueViewOrderBy }> = {
    venueName: (order) => ({ venueView: { name: blanksLast(order) } }),
    venueAddress: (order) => ({ venueView: { address: blanksLast(order) } }),
    // Ascending: venues with a location first. Rows without a venue are last either way.
    venueLocation: (order) => ({ venueView: { hasLocation: blanksLast(opposite(order)) } }),
    venueGeographicArea: (order) => ({ venueView: { geographicAreaName: blanksLast(order) } }),
    venueType: (order) => ({ venueView: { venueType: blanksLast(order) } }),
};

export const VENUE_SORT: SortDefinition<Prisma.VenueOrderByWithRelationInput> = {
    columns: {
        name: (order) => ({ name: order }),
        address: (order) => ({ address: order }),
        // Ascending: venues with a location first; descending: those without one first.
        location: (order) => ({ latitude: { sort: order, nulls: order === 'asc' ? 'last' : 'first' } }),
        geographicArea: (order) => ({ geographicArea: { name: order } }),
        venueType: (order) => ({ venueType: blanksLast(order) }),
    },
    tieBreakers: [{ name: 'asc' }, { id: 'asc' }],
};

export const PARTICIPANT_SORT: SortDefinition<Prisma.ParticipantOrderByWithRelationInput> = {
    columns: {
        name: (order) => ({ name: order }),
        // The cohort follows from the date of birth, except for the deceased. Ascending: youngest first. Either way,
        // unknown comes after the known ages, and the deceased last, by date of death.
        ageCohort: (order) => [
            { dateOfDeath: { sort: order, nulls: 'first' } },
            { dateOfBirth: blanksLast(opposite(order)) },
        ],
        populations: (order) => ({ populationNames: { names: blanksLast(order) } }),
        email: (order) => ({ email: blanksLast(order) }),
        phone: (order) => ({ phone: blanksLast(order) }),
        ...currentVenueColumns,
    },
    tieBreakers: [{ name: 'asc' }, { id: 'asc' }],
};

export const ACTIVITY_SORT: SortDefinition<Prisma.ActivityOrderByWithRelationInput> = {
    columns: {
        name: (order) => ({ name: order }),
        type: (order) => ({ activityType: { name: order } }),
        startDate: (order) => ({ startDate: order }),
        // Ongoing activities have no end date, and sort as if it were in the future.
        endDate: (order) => ({ endDate: { sort: order, nulls: order === 'asc' ? 'last' : 'first' } }),
        // In the order of the ActivityStatus enum: planned, active, completed, cancelled.
        status: (order) => ({ status: order }),
        updatedAt: (order) => ({ updatedAt: order }),
        ...currentVenueColumns,
    },
    tieBreakers: [{ startDate: 'desc' }, { id: 'asc' }],
};

/** The complete order of a list: the requested column, if any, then the tie-breakers, which are the default order. */
export function buildOrderBy<OrderBy>(definition: SortDefinition<OrderBy>, sort?: ListSort): OrderBy[] {
    return sort
        ? [definition.columns[sort.by](sort.order), definition.tieBreakers].flat() as OrderBy[]
        : definition.tieBreakers;
}

/**
 * Read the `sortBy` and `sortOrder` query parameters.
 *
 * @returns The requested sort, undefined if there is none, or what is wrong with it.
 */
export function parseSort<OrderBy>(
    query: Record<string, unknown>,
    definition: SortDefinition<OrderBy>
): { sort?: ListSort; error?: string } {
    const { sortBy, sortOrder = 'asc' } = query;
    if (sortBy === undefined) {
        return query.sortOrder === undefined ? {} : { error: 'sortOrder requires sortBy' };
    }

    const allowed = Object.keys(definition.columns);
    if (typeof sortBy !== 'string' || !allowed.includes(sortBy)) {
        return { error: `sortBy must be one of: ${allowed.join(', ')}` };
    }
    if (sortOrder !== 'asc' && sortOrder !== 'desc') {
        return { error: 'sortOrder must be asc or desc' };
    }
    return { sort: { by: sortBy, order: sortOrder } };
}
