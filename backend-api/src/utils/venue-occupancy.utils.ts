import { Prisma } from '@prisma/client';
import { ValidationError } from '../types/errors.types';
import { FlexibleFilter } from './query-builder.util';

/** The first and last day of a period; either may be left open. */
interface Period {
    from?: Date;
    until?: Date;
}

/** Whether a filter asks for the venues in use in a period. */
export function hasOccupancyFilter(filter: FlexibleFilter | undefined): boolean {
    return filter?.activeFrom !== undefined || filter?.activeUntil !== undefined;
}

/**
 * Splits `filter[activeFrom]` and `filter[activeUntil]` from the other venue filters.
 *
 * @returns `where`: the venues where an activity took place, or a participant lived, on a day of that period;
 * undefined without either filter. The database view venue_occupancies tells who was where when.
 * @throws ValidationError if they are not days, or in the wrong order.
 */
export function splitOccupancyFilter(filter: FlexibleFilter): { where?: Prisma.VenueWhereInput; rest: FlexibleFilter } {
    const { activeFrom, activeUntil, ...rest } = filter;
    if (!hasOccupancyFilter(filter)) return { rest };

    const from = parseDay('activeFrom', activeFrom);
    const until = parseDay('activeUntil', activeUntil);
    if (from && until && from > until) {
        throw new ValidationError('filter[activeFrom] must not be after filter[activeUntil]');
    }
    return { where: occupiedDuring({ from, until }), rest };
}

function occupiedDuring({ from, until }: Period): Prisma.VenueWhereInput {
    const overlaps: Prisma.VenueOccupancyWhereInput[] = [];
    if (until) overlaps.push({ OR: [{ firstDay: null }, { firstDay: { lte: until } }] });
    if (from) overlaps.push({ OR: [{ lastDay: null }, { lastDay: { gte: from } }] });
    return { occupancies: { some: { AND: overlaps } } };
}

/** Midnight UTC of a YYYY-MM-DD day. */
function parseDay(name: string, value: unknown): Date | undefined {
    if (value === undefined) return undefined;
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const date = new Date(`${value}T00:00:00.000Z`);
        // Date.parse takes 2025-02-30 for March 2
        if (!isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value) return date;
    }
    throw new ValidationError(`filter[${name}] must be a day (YYYY-MM-DD)`);
}
