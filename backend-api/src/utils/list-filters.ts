import { ActivityStatus, Prisma, PrismaClient, VenueType } from '@prisma/client';
import { AGE_COHORT_VALUES, AgeCohort, buildAgeCohortFilter } from './age-cohort.utils';
import { AppError } from '../types/errors.types';

/**
 * Filtering the venue, participant and activity lists by any of their columns.
 *
 * The client names a column and an operator: `filter[<column>][<operator>]=<value>`. Repeat the parameter for
 * several values. A positive operator (eq, contains, startsWith) matches rows that meet any of its values; a
 * negative one (ne, notContains, notStartsWith) matches rows that meet none of them, including rows without a value.
 * The comparisons lt, lte, gt and gte must all hold, so that two of them make a range. Separate columns, and separate
 * operators on one column, must all hold.
 *
 * Text is compared without regard to case. A date is a day, `YYYY-MM-DD`, in UTC as the lists show it: `lte` a day
 * takes in the whole of it. A full timestamp is compared as it is.
 */

export const FILTER_OPERATORS = [
    'eq', 'ne', 'contains', 'notContains', 'startsWith', 'notStartsWith', 'lt', 'lte', 'gt', 'gte', 'blank',
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

const TEXT_OPERATORS: FilterOperator[] = ['eq', 'ne', 'contains', 'notContains', 'startsWith', 'notStartsWith'];
const ENUM_OPERATORS: FilterOperator[] = ['eq', 'ne'];
const DATE_OPERATORS: FilterOperator[] = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte'];

/** At most this many values per operator, and characters per value. */
const MAX_VALUES = 50;
const MAX_VALUE_LENGTH = 500;

type Condition = Record<string, unknown>;

interface BaseField<Where> {
    /** The rows without a value, for a column that can be blank. */
    blank?: Where;
}

interface TextField<Where> extends BaseField<Where> {
    kind: 'text';
    /** The rows whose value meets a Prisma string filter. */
    where: (condition: Condition) => Where;
    /** Up to `limit` distinct values that contain `search`, among the rows in `scope`, alphabetically. */
    suggest?: (prisma: PrismaClient, scope: Where | undefined, search: string, limit: number) => Promise<string[]>;
}

interface EnumField<Where> extends BaseField<Where> {
    kind: 'enum';
    values: readonly string[];
    /** The rows whose value is one of these. */
    oneOf: (values: string[]) => Where;
}

interface DateField<Where> extends BaseField<Where> {
    kind: 'date';
    /** The rows whose value meets a Prisma date filter. */
    where: (condition: Condition) => Where;
}

export type FilterField<Where> = TextField<Where> | EnumField<Where> | DateField<Where>;
export type FilterDefinition<Where> = Record<string, FilterField<Where>>;

/** The operators a column supports. */
export function operatorsOf<Where>(field: FilterField<Where>): FilterOperator[] {
    const operators = field.kind === 'text' ? TEXT_OPERATORS : field.kind === 'enum' ? ENUM_OPERATORS : DATE_OPERATORS;
    return field.blank ? [...operators, 'blank'] : operators;
}

const insensitive = (condition: Condition): Condition => ({ ...condition, mode: 'insensitive' });

/** Distinct values of a column, without blanks, for suggestions. */
/**
 * Any Prisma model, for its groupBy. Prisma types each model's arguments separately, so they have no common type: the
 * arguments are built from a column name below and asserted, and the rows are read by that column name.
 */
interface GroupableModel {
    groupBy(args: never): unknown;
}

async function distinctValues(
    delegate: GroupableModel,
    column: string,
    where: object | undefined,
    search: string,
    limit: number
): Promise<string[]> {
    const conditions = [where, search ? { [column]: insensitive({ contains: literal(search) }) } : undefined].filter(Boolean);
    const rows = (await delegate.groupBy(({
        by: [column],
        where: conditions.length > 0 ? { AND: conditions } : undefined,
        orderBy: { [column]: 'asc' },
        // One more, as one may be blank
        take: limit + 1,
    }) as never)) as Array<Record<string, unknown>>;
    return rows
        .map((row) => row[column])
        .filter((value): value is string => typeof value === 'string' && value.length > 0)
        .slice(0, limit);
}

type CurrentVenueWhere = Prisma.ParticipantCurrentVenueWhereInput & Prisma.ActivityCurrentVenueWhereInput;

/**
 * The columns for the venue a participant lives at, or an activity takes place at, right now.
 *
 * @param scopeOf The rows of the view that belong to rows of the list in a scope.
 */
function currentVenueFields<Where extends { venueView?: unknown }>(
    view: 'participantCurrentVenue' | 'activityCurrentVenue',
    scopeOf: (scope: Where) => CurrentVenueWhere
): FilterDefinition<Where> {
    const blank = { venueView: { is: null } } as Where;
    const column = (name: keyof CurrentVenueWhere): TextField<Where> => ({
        kind: 'text',
        where: (condition) => ({ venueView: { is: { [name]: condition } } }) as Where,
        blank,
        suggest: (prisma, scope, search, limit) =>
            distinctValues(prisma[view], name, scope && scopeOf(scope), search, limit),
    });
    return {
        venueName: column('name'),
        venueAddress: column('address'),
        venueGeographicArea: column('geographicAreaName'),
        venueType: {
            kind: 'enum',
            values: Object.values(VenueType),
            oneOf: (values) => ({ venueView: { is: { venueType: { in: values as VenueType[] } } } }) as Where,
            // Rows without a venue, and those at a venue without a type
            blank: { OR: [blank, { venueView: { is: { venueType: null } } }] } as unknown as Where,
        },
    };
}

export const VENUE_FILTERS: FilterDefinition<Prisma.VenueWhereInput> = {
    name: {
        kind: 'text',
        where: (condition) => ({ name: condition }),
        suggest: (prisma, scope, search, limit) => distinctValues(prisma.venue, 'name', scope, search, limit),
    },
    address: {
        kind: 'text',
        where: (condition) => ({ address: condition }),
        suggest: (prisma, scope, search, limit) => distinctValues(prisma.venue, 'address', scope, search, limit),
    },
    geographicArea: {
        kind: 'text',
        where: (condition) => ({ geographicArea: { name: condition } }),
        suggest: (prisma, scope, search, limit) =>
            distinctValues(prisma.geographicArea, 'name', { venues: { some: scope ?? {} } }, search, limit),
    },
    venueType: {
        kind: 'enum',
        values: Object.values(VenueType),
        oneOf: (values) => ({ venueType: { in: values as VenueType[] } }),
        blank: { venueType: null },
    },
};

export const PARTICIPANT_FILTERS: FilterDefinition<Prisma.ParticipantWhereInput> = {
    name: {
        kind: 'text',
        where: (condition) => ({ name: condition }),
        suggest: (prisma, scope, search, limit) => distinctValues(prisma.participant, 'name', scope, search, limit),
    },
    email: {
        kind: 'text',
        where: (condition) => ({ email: condition }),
        blank: { OR: [{ email: null }, { email: '' }] },
        suggest: (prisma, scope, search, limit) => distinctValues(prisma.participant, 'email', scope, search, limit),
    },
    phone: {
        kind: 'text',
        where: (condition) => ({ phone: condition }),
        blank: { OR: [{ phone: null }, { phone: '' }] },
        suggest: (prisma, scope, search, limit) => distinctValues(prisma.participant, 'phone', scope, search, limit),
    },
    ageCohort: {
        kind: 'enum',
        values: AGE_COHORT_VALUES,
        oneOf: (values) => buildAgeCohortFilter(values as AgeCohort[]),
    },
    // A participant meets a condition on the populations if one of theirs does, and is blank without any
    populations: {
        kind: 'text',
        where: (condition) => ({ participantPopulations: { some: { population: { name: condition } } } }),
        blank: { participantPopulations: { none: {} } },
        suggest: (prisma, scope, search, limit) =>
            distinctValues(prisma.population, 'name', { participantPopulations: { some: { participant: scope ?? {} } } }, search, limit),
    },
    ...currentVenueFields<Prisma.ParticipantWhereInput>('participantCurrentVenue', (scope) => ({ participant: scope })),
};

export const ACTIVITY_FILTERS: FilterDefinition<Prisma.ActivityWhereInput> = {
    name: {
        kind: 'text',
        where: (condition) => ({ name: condition }),
        suggest: (prisma, scope, search, limit) => distinctValues(prisma.activity, 'name', scope, search, limit),
    },
    type: {
        kind: 'text',
        where: (condition) => ({ activityType: { name: condition } }),
        suggest: (prisma, scope, search, limit) =>
            distinctValues(prisma.activityType, 'name', { activities: { some: scope ?? {} } }, search, limit),
    },
    startDate: { kind: 'date', where: (condition) => ({ startDate: condition }) },
    // Ongoing activities have no end date
    endDate: { kind: 'date', where: (condition) => ({ endDate: condition }), blank: { endDate: null } },
    status: {
        kind: 'enum',
        values: Object.values(ActivityStatus),
        oneOf: (values) => ({ status: { in: values as ActivityStatus[] } }),
    },
    updatedAt: { kind: 'date', where: (condition) => ({ updatedAt: condition }) },
    ...currentVenueFields<Prisma.ActivityWhereInput>('activityCurrentVenue', (scope) => ({ activity: scope })),
};

/**
 * The names the activity list takes in the older form, `filter[<name>]=<value>`. The list ignores any other name, so
 * they are rejected: a mistyped filter would otherwise return every activity.
 */
export const ACTIVITY_PLAIN_FILTERS = [
    'name', 'status', 'activityTypeIds', 'activityCategoryIds', 'populationIds', 'roleIds', 'ageCohorts',
    'activeFrom', 'activeUntil', 'startDate', 'endDate',
] as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The date filter for a day or a moment, or undefined if the value is neither. */
function dateCondition(operator: FilterOperator, value: string): Condition | undefined {
    if (DAY.test(value)) {
        const start = new Date(`${value}T00:00:00.000Z`);
        if (isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== value) return undefined;
        const next = new Date(start.getTime() + DAY_MS);
        switch (operator) {
            case 'eq': case 'ne': return { gte: start, lt: next };
            case 'lt': return { lt: start };
            case 'lte': return { lt: next };
            case 'gt': return { gte: next };
            case 'gte': return { gte: start };
        }
        return undefined;
    }

    const moment = new Date(value);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || isNaN(moment.getTime())) return undefined;
    switch (operator) {
        case 'eq': case 'ne': return { equals: moment };
        case 'lt': case 'lte': case 'gt': case 'gte': return { [operator]: moment };
    }
    return undefined;
}

/**
 * Text as a pattern that matches only itself. Prisma compares text without regard to case with ILIKE, for equals as
 * well, and passes the text on as it is: without this, "_" and "%" would match any character.
 */
const literal = (text: string) => text.replace(/[\\%_]/g, '\\$&');

const textConditions: Partial<Record<FilterOperator, (value: string) => Condition>> = {
    eq: (value) => insensitive({ equals: literal(value) }),
    ne: (value) => insensitive({ equals: literal(value) }),
    contains: (value) => insensitive({ contains: literal(value) }),
    notContains: (value) => insensitive({ contains: literal(value) }),
    startsWith: (value) => insensitive({ startsWith: literal(value) }),
    notStartsWith: (value) => insensitive({ startsWith: literal(value) }),
};

const NEGATIVE = new Set<FilterOperator>(['ne', 'notContains', 'notStartsWith']);

/** The values given for an operator: one, several, or more than the query parser makes into an array. */
function valuesOf(raw: unknown): string[] | undefined {
    const values = Array.isArray(raw) ? raw : raw !== null && typeof raw === 'object' ? Object.values(raw) : [raw];
    return values.every((value) => typeof value === 'string') ? (values as string[]) : undefined;
}

/** The rows that meet one operator of a column, or what is wrong with it. */
function conditionFor<Where>(
    name: string,
    field: FilterField<Where>,
    operator: FilterOperator,
    values: string[]
): { where?: Where; error?: string } {
    const anyOf = (wheres: Where[]): Where => (wheres.length === 1 ? wheres[0] : ({ OR: wheres } as Where));
    // Rows that do not meet the condition, including those without a value
    const not = (where: Where): Where => (field.blank ? ({ OR: [{ NOT: where }, field.blank] } as Where) : ({ NOT: where } as Where));

    if (operator === 'blank') {
        if (values.length !== 1 || !['true', 'false'].includes(values[0])) {
            return { error: `filter[${name}][blank] must be true or false` };
        }
        return { where: values[0] === 'true' ? field.blank : ({ NOT: field.blank } as Where) };
    }

    if (values.some((value) => value.trim().length === 0)) {
        return { error: `filter[${name}][${operator}] must not be empty` };
    }

    switch (field.kind) {
        case 'text': {
            const where = anyOf(values.map((value) => field.where(textConditions[operator]!(value))));
            return { where: NEGATIVE.has(operator) ? not(where) : where };
        }
        case 'enum': {
            const invalid = values.filter((value) => !field.values.includes(value));
            if (invalid.length > 0) {
                return { error: `filter[${name}] values must be among: ${field.values.join(', ')}` };
            }
            const where = field.oneOf(values);
            return { where: operator === 'ne' ? not(where) : where };
        }
        case 'date': {
            const conditions = values.map((value) => dateCondition(operator, value));
            if (conditions.some((condition) => !condition)) {
                return { error: `filter[${name}][${operator}] must be a date (YYYY-MM-DD) or an ISO 8601 timestamp` };
            }
            const wheres = conditions.map((condition) => field.where(condition!));
            if (operator === 'eq') return { where: anyOf(wheres) };
            if (operator === 'ne') return { where: not(anyOf(wheres)) };
            // All comparisons hold, so that they make a range
            return { where: wheres.length === 1 ? wheres[0] : ({ AND: wheres } as Where) };
        }
    }
}

export interface ParsedColumnFilters<Where> {
    /** The rows that meet every column filter; undefined without any. */
    where?: Where;
    /** The columns filtered by. */
    columns: string[];
    /** The other entries of the filter parameter, in the older form `filter[<name>]=<value>`. */
    rest: Record<string, unknown>;
}

/**
 * Read the column filters of a list from its parsed `filter` parameter. Entries with operators are column filters;
 * other entries are left for the list's older filters.
 *
 * @param plainNames The names of the list's older filters. If given, any other name without an operator is an error.
 * @returns The filters, or what is wrong with them.
 */
export function parseColumnFilters<Where>(
    filter: Record<string, unknown> | undefined,
    definition: FilterDefinition<Where>,
    plainNames?: readonly string[]
): ParsedColumnFilters<Where> & { errors: string[] } {
    const rest: Record<string, unknown> = {};
    const wheres: Where[] = [];
    const columns: string[] = [];
    const errors: string[] = [];

    for (const [name, entry] of Object.entries(filter ?? {})) {
        if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
            if (plainNames && !plainNames.includes(name)) {
                errors.push(
                    Object.prototype.hasOwnProperty.call(definition, name)
                        ? `filter[${name}] needs an operator, as in filter[${name}][eq]. Operators: ${operatorsOf(definition[name]).join(', ')}`
                        : `filter[${name}] is not a filter of this list. Filters: ${plainNames.join(', ')}; ` +
                          `columns, with an operator: ${Object.keys(definition).join(', ')}`
                );
                continue;
            }
            rest[name] = entry;
            continue;
        }

        const field = Object.prototype.hasOwnProperty.call(definition, name) ? definition[name] : undefined;
        if (!field) {
            errors.push(`filter[${name}] is not a column that can be filtered with operators. Columns: ${Object.keys(definition).join(', ')}`);
            continue;
        }

        const allowed = operatorsOf(field);
        for (const [operator, raw] of Object.entries(entry)) {
            if (!allowed.includes(operator as FilterOperator)) {
                errors.push(`filter[${name}] operators must be among: ${allowed.join(', ')}`);
                continue;
            }
            const values = valuesOf(raw);
            if (!values || values.length === 0 || values.length > MAX_VALUES || values.some((v) => v.length > MAX_VALUE_LENGTH)) {
                errors.push(`filter[${name}][${operator}] must have 1 to ${MAX_VALUES} values of at most ${MAX_VALUE_LENGTH} characters`);
                continue;
            }
            const { where, error } = conditionFor(name, field, operator as FilterOperator, values);
            if (error) errors.push(error);
            else if (where) wheres.push(where);
        }
        columns.push(name);
    }

    return {
        where: wheres.length === 0 ? undefined : wheres.length === 1 ? wheres[0] : ({ AND: wheres } as Where),
        columns,
        rest,
        errors,
    };
}

/**
 * The column filters of a list, as the route read them, or else read from the filter parameter. For services, which
 * may also be called without the route.
 *
 * @throws AppError if the filters are invalid.
 */
export function columnFiltersOf<Where>(
    filter: Record<string, unknown> | undefined,
    columnFilters: { where?: unknown; columns: string[] } | undefined,
    definition: FilterDefinition<Where>
): ParsedColumnFilters<Where> {
    if (columnFilters) return { where: columnFilters.where as Where | undefined, columns: columnFilters.columns, rest: filter ?? {} };
    const { errors, ...parsed } = parseColumnFilters(filter, definition);
    if (errors.length > 0) throw new AppError('VALIDATION_ERROR', 'Invalid filter parameters', 400, { errors });
    return parsed;
}

/** Where to look for values to suggest: the global area filter, and the areas the user may see. */
export interface FilterValuesScope {
    geographicAreaId?: string;
    authorizedAreaIds: string[];
    hasGeographicRestrictions: boolean;
}

/**
 * Up to `limit` distinct values of a list column that contain `search`, among the rows in `scope`, for suggestions.
 *
 * @returns The values, or undefined if the column offers none.
 */
export async function suggestFilterValues<Where>(
    prisma: PrismaClient,
    definition: FilterDefinition<Where>,
    column: string,
    scope: Where | undefined,
    search: string,
    limit: number
): Promise<string[] | undefined> {
    const field = Object.prototype.hasOwnProperty.call(definition, column) ? definition[column] : undefined;
    if (!field) return undefined;
    if (field.kind === 'enum') return [...field.values];
    if (field.kind !== 'text' || !field.suggest) return undefined;
    return field.suggest(prisma, scope, search, limit);
}
