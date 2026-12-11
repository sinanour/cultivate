import { ActivityStatus, AreaType, VenueType } from '@prisma/client';

/** How to read ambiguous numeric dates such as 03/04/2024. ISO dates (2024-04-03) are always unambiguous. */
export type DateOrder = 'MDY' | 'DMY';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/;
const NUMERIC_DATE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/;

export const isUuid = (value: string) => UUID.test(value);

/** Trim and collapse runs of whitespace. */
export const clean = (value: string) => value.trim().replace(/\s+/g, ' ');

/** Case- and whitespace-insensitive comparison key. */
export const keyOf = (value: string) => clean(value).toLowerCase();

function utcDate(year: number, month: number, day: number): Date | null {
    const date = new Date(Date.UTC(year, month - 1, day));
    // Reject rollovers such as 31/02.
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

/** Two-digit years: up to this year's two digits means 20xx, otherwise 19xx. */
function fullYear(year: string): number {
    if (year.length === 4) return Number(year);
    const yy = Number(year);
    return yy <= new Date().getUTCFullYear() % 100 ? 2000 + yy : 1900 + yy;
}

/** Parse a date to UTC midnight; null when it is not a recognisable date. */
export function parseDate(value: string, order: DateOrder): Date | null {
    const v = value.trim();
    let m = ISO_DATE.exec(v);
    if (m) return utcDate(Number(m[1]), Number(m[2]), Number(m[3]));
    m = NUMERIC_DATE.exec(v);
    if (m) {
        const [a, b] = [Number(m[1]), Number(m[2])];
        const [month, day] = order === 'MDY' ? [a, b] : [b, a];
        return utcDate(fullYear(m[3]), month, day);
    }
    // Dates with month names ("5 March 2024", "Mar 5, 2024").
    if (/[a-z]/i.test(v) && /\d{4}/.test(v)) {
        const parsed = new Date(`${v} UTC`);
        if (!Number.isNaN(parsed.getTime())) {
            return utcDate(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, parsed.getUTCDate());
        }
    }
    return null;
}

/**
 * Guess the order of numeric dates from the values: a first part over 12 means day-first, a second part
 * over 12 means month-first. Null when the values do not say (or contradict each other).
 */
export function detectDateOrder(values: Iterable<string>): DateOrder | null {
    let dayFirst = false;
    let monthFirst = false;
    for (const value of values) {
        const m = NUMERIC_DATE.exec(value.trim());
        if (!m) continue;
        if (Number(m[1]) > 12) dayFirst = true;
        if (Number(m[2]) > 12) monthFirst = true;
    }
    if (dayFirst === monthFirst) return null;
    return dayFirst ? 'DMY' : 'MDY';
}

export function parseNumber(value: string): number | null {
    const v = value.trim().replace(/\s/g, '');
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(v)) return null;
    return Number(v);
}

const VENUE_TYPES: Record<string, VenueType> = {
    publicbuilding: VenueType.PUBLIC_BUILDING,
    public: VenueType.PUBLIC_BUILDING,
    privateresidence: VenueType.PRIVATE_RESIDENCE,
    private: VenueType.PRIVATE_RESIDENCE,
    residence: VenueType.PRIVATE_RESIDENCE,
    home: VenueType.PRIVATE_RESIDENCE,
};

const AREA_TYPES: Record<string, AreaType> = {
    ...Object.fromEntries(Object.values(AreaType).map((t) => [t.toLowerCase(), t])),
    neighborhood: AreaType.NEIGHBOURHOOD,
};

/** An area type from its name, case and spacing ignored ("Neighborhood" is accepted too). */
export function parseAreaType(value: string): AreaType | null {
    return AREA_TYPES[value.toLowerCase().replace(/[^a-z]/g, '')] ?? null;
}

export function parseVenueType(value: string): VenueType | null {
    return VENUE_TYPES[value.toLowerCase().replace(/[^a-z]/g, '')] ?? null;
}

const STATUSES: Record<string, ActivityStatus> = {
    planned: ActivityStatus.PLANNED,
    active: ActivityStatus.ACTIVE,
    ongoing: ActivityStatus.ACTIVE,
    completed: ActivityStatus.COMPLETED,
    complete: ActivityStatus.COMPLETED,
    finished: ActivityStatus.COMPLETED,
    cancelled: ActivityStatus.CANCELLED,
    canceled: ActivityStatus.CANCELLED,
};

export function parseStatus(value: string): ActivityStatus | null {
    return STATUSES[value.toLowerCase().replace(/[^a-z]/g, '')] ?? null;
}

/** Split a list cell on commas, semicolons or pipes. */
export function parseList(value: string): string[] {
    return value.split(/[,;|]/).map(clean).filter(Boolean);
}

/** The status a new activity gets from its dates when the file does not give one. */
export function statusFromDates(startDate: Date, endDate: Date | null, today = new Date()): ActivityStatus {
    if (endDate && endDate < today) return ActivityStatus.COMPLETED;
    if (startDate <= today) return ActivityStatus.ACTIVE;
    return ActivityStatus.PLANNED;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (value: string) => EMAIL.test(value);
