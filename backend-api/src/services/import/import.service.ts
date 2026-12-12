import { ActivityStatus, AreaType, Prisma, PrismaClient, VenueType } from '@prisma/client';
import { parse } from 'csv-parse/sync';
import { AppError, ValidationError } from '../../types/errors.types';
import {
    participationPeriodError,
    participationPeriodsOverlap,
    sameDay,
} from '../../utils/assignment-period.utils';
import {
    currentActivityVenues,
    currentParticipantVenues,
    GeographicScope,
} from '../geographic-scope.service';
import { setVenueFrom } from '../venue-history';
import { lifeDatesError } from '../../utils/participant.utils';
import {
    FIELDS,
    FIELDS_BY_KEY,
    fieldsFor,
    FIXABLE_FIELDS,
    ImportField,
    ROW_TYPES,
    RowType,
    rowTypeOf,
    SLOTS,
    SlotKey,
    suggestMapping,
} from './import-fields';
import {
    clean,
    DateOrder,
    detectDateOrder,
    isEmail,
    isUuid,
    keyOf,
    parseAreaType,
    parseDate,
    parseList,
    parseNumber,
    parseStatus,
    parseVenueType,
    statusFromDates,
} from './import-values';

/** Most data rows one import may have. */
export const IMPORT_MAX_ROWS = 5_000;
/** Most columns one import may have. */
export const IMPORT_MAX_COLUMNS = 200;

export interface ImportOptions {
    /** Update matched venues, participants and activities with the file's non-empty values. */
    updateExisting: boolean;
    /** Create records that match nothing (otherwise such rows are errors). */
    createMissing: boolean;
    dateOrder: DateOrder;
}

export interface ImportRunInput {
    rowType: RowType;
    headers: string[];
    /** Data rows, without the header row. Row n of the file (header = 1) is rows[n - 2]. */
    rows: string[][];
    /** Column index → field key. */
    mapping: Record<string, string>;
    /** Field key → one value for the whole import, used where a row has none. Only FIXABLE_FIELDS. */
    fixed?: Record<string, string>;
    options: ImportOptions;
    /** File row numbers (header = 1) to leave out. */
    skipRows?: number[];
}

export interface ParsedFile {
    headers: string[];
    rows: string[][];
    suggestedMappings: Record<RowType, Record<number, string>>;
    /** The order of numeric dates in the file, when the values make it clear. */
    dateOrder: DateOrder | null;
}

export type RowStatus = 'imported' | 'unchanged' | 'error' | 'skipped';
export type CountKey = 'geographicAreas' | 'venues' | 'participants' | 'activities' | 'participation' | 'homeVenues' | 'activityVenues' | 'populations';

export interface ImportRowResult {
    /** Row number in the file (the header is row 1). */
    row: number;
    status: RowStatus;
    actions: string[];
    errors: string[];
}

export interface ImportReport {
    dryRun: boolean;
    /** True when the import was written to the database. */
    committed: boolean;
    summary: { rows: number; imported: number; unchanged: number; errors: number; skipped: number };
    counts: Record<CountKey, { created: number; updated: number }>;
    rows: ImportRowResult[];
    /** An error that stopped the whole import (nothing was written). */
    fatal?: string;
}

const ROLLBACK = Symbol('rollback');
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 10 * 60_000 };

/**
 * Mapped CSV import: parse a file, then run it as a dry run (preview) or for real (commit).
 *
 * Both run the same code inside one transaction; a dry run, or a commit with any row error, rolls back.
 * Each row is planned first (reads and validation only) and then applied, so a row with an error writes
 * nothing and the preview predicts the commit. See .kiro/specs/bulk-edit-and-import/design.md.
 */
export class ImportService {
    constructor(private prisma: PrismaClient) { }

    catalog() {
        return { rowTypes: ROW_TYPES, slots: SLOTS, fields: FIELDS, maxRows: IMPORT_MAX_ROWS };
    }

    parseFile(content: Buffer): ParsedFile {
        const text = decode(content);
        let records: string[][];
        try {
            records = parse(text, {
                bom: true,
                delimiter: detectDelimiter(text),
                relax_column_count: true,
                relax_quotes: true,
                skip_empty_lines: true,
            }) as string[][];
        } catch (error) {
            throw new ValidationError(`The file could not be read as CSV: ${error instanceof Error ? error.message : error}`);
        }
        records = records.filter((r) => r.some((cell) => cell.trim() !== ''));
        if (records.length === 0) throw new ValidationError('The file is empty');
        if (records.length === 1) throw new ValidationError('The file has a header row but no data rows');
        if (records.length - 1 > IMPORT_MAX_ROWS) {
            throw new AppError(
                'TOO_MANY_ROWS',
                `The file has ${(records.length - 1).toLocaleString()} rows; one import can take at most ${IMPORT_MAX_ROWS.toLocaleString()}. Split the file and import the parts separately.`,
                413
            );
        }
        const width = Math.max(...records.map((r) => r.length));
        if (width > IMPORT_MAX_COLUMNS) {
            throw new ValidationError(`The file has ${width} columns; at most ${IMPORT_MAX_COLUMNS} are supported`);
        }
        const pad = (r: string[]) => (r.length < width ? [...r, ...Array(width - r.length).fill('')] : r);
        const headers = pad(records[0]).map((h, i) => clean(h) || `Column ${i + 1}`);
        const rows = records.slice(1).map(pad);
        const suggestedMappings = Object.fromEntries(
            ROW_TYPES.map((t) => [t.key, suggestMapping(headers, t.key)])
        ) as Record<RowType, Record<number, string>>;
        return { headers, rows, suggestedMappings, dateOrder: detectDateOrder(rows.flat()) };
    }

    async run(input: ImportRunInput, scope: GeographicScope, dryRun: boolean): Promise<ImportReport> {
        const mapped = validateMapping(input);
        const report: ImportReport = {
            dryRun,
            committed: false,
            summary: { rows: 0, imported: 0, unchanged: 0, errors: 0, skipped: 0 },
            counts: {
                geographicAreas: { created: 0, updated: 0 },
                venues: { created: 0, updated: 0 },
                participants: { created: 0, updated: 0 },
                activities: { created: 0, updated: 0 },
                participation: { created: 0, updated: 0 },
                homeVenues: { created: 0, updated: 0 },
                activityVenues: { created: 0, updated: 0 },
                populations: { created: 0, updated: 0 },
            },
            rows: [],
        };
        try {
            await this.prisma.$transaction(async (tx) => {
                const run = new ImportRun(tx, scope, input, mapped, report);
                await run.loadReferenceData();
                await run.processRows();
                if (dryRun || report.summary.errors > 0) throw ROLLBACK;
            }, TRANSACTION_OPTIONS);
            report.committed = true;
        } catch (error) {
            if (error === ROLLBACK) return report;
            if (error instanceof RowWriteError) {
                report.fatal = `Row ${error.row} could not be saved (${error.message}), so nothing was imported.`;
                return report;
            }
            throw error;
        }
        return report;
    }
}

// --------------------------------------------------------------- parsing

function decode(content: Buffer): string {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(content);
    } catch {
        // Spreadsheets saved by Excel on Windows are often Windows-1252.
        return new TextDecoder('windows-1252').decode(content);
    }
}

/** The most frequent of comma, semicolon and tab in the first line (outside quotes). */
function detectDelimiter(text: string): string {
    const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '');
    const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length - 1] as const);
    counts.sort((a, b) => b[1] - a[1]);
    return counts[0][1] > 0 ? counts[0][0] : ',';
}

// --------------------------------------------------------------- mapping

interface MappedColumn {
    index: number;
    field: ImportField;
}

const KEY_FIELDS: Partial<Record<SlotKey, string[]>> = {
    venue: ['venue.name', 'venue.address', 'venue.id'],
    participant: ['participant.name', 'participant.email', 'participant.id'],
    activity: ['activity.name', 'activity.id'],
};

function validateMapping(input: ImportRunInput): MappedColumn[] {
    const rowType = rowTypeOf(input.rowType);
    if (!rowType) throw new ValidationError(`Unknown row type ${input.rowType}`);
    const offered = new Set(fieldsFor(rowType.key).map((f) => f.key));
    const seen = new Map<string, number>();
    const columns: MappedColumn[] = [];
    for (const [indexText, key] of Object.entries(input.mapping)) {
        if (!key) continue;
        const index = Number(indexText);
        if (!Number.isInteger(index) || index < 0 || index >= input.headers.length) {
            throw new ValidationError(`Column ${indexText} does not exist`);
        }
        const field = FIELDS_BY_KEY.get(key);
        if (!field || !offered.has(key)) {
            throw new ValidationError(`“${input.headers[index]}” is mapped to a field that ${rowType.label.toLowerCase()} rows do not have`);
        }
        if (seen.has(key)) {
            throw new ValidationError(`“${input.headers[seen.get(key)!]}” and “${input.headers[index]}” are both mapped to ${field.label}`);
        }
        seen.set(key, index);
        columns.push({ index, field });
    }
    for (const [key, value] of Object.entries(input.fixed ?? {})) {
        const field = FIELDS_BY_KEY.get(key);
        if (!field || !offered.has(key) || !FIXABLE_FIELDS.has(key)) {
            throw new ValidationError(`${field?.label ?? key} cannot be given one value for ${rowType.label.toLowerCase()} rows`);
        }
        if (!clean(value)) throw new ValidationError(`Give a value for ${field.label}, or remove it`);
    }
    const required: SlotKey[] = rowType.key === 'participation' ? ['participant', 'activity'] : [rowType.slots[0]];
    for (const slot of required) {
        const keys = KEY_FIELDS[slot]!;
        if (!keys.some((k) => seen.has(k))) {
            throw new ValidationError(`Map a column to ${keys.map((k) => FIELDS_BY_KEY.get(k)!.label).join(', ').replace(/, ([^,]*)$/, ' or $1')}`);
        }
    }
    return columns;
}

// ------------------------------------------------------------ the run

type Tx = Prisma.TransactionClient;

interface Named {
    id: string;
    name: string;
    /** Extra words to tell same-named records apart in messages. */
    context?: string;
}

/** Records looked up by ID or by (case-insensitive) name. */
class Lookup {
    private byId = new Map<string, Named>();
    private byName = new Map<string, Named[]>();

    constructor(private noun: string, items: Named[]) {
        for (const item of items) this.add(item);
    }

    /** True when `value` is a name (not an ID) that matches nothing. */
    isUnknownName(value: string): boolean {
        return !isUuid(value) && !this.byName.has(keyOf(value));
    }

    add(item: Named) {
        this.byId.set(item.id, item);
        const key = keyOf(item.name);
        this.byName.set(key, [...(this.byName.get(key) ?? []), item]);
    }

    find(value: string): Named | string {
        if (isUuid(value)) return this.byId.get(value.toLowerCase()) ?? `No ${this.noun} has the ID ${value}`;
        const matches = this.byName.get(keyOf(value)) ?? [];
        if (matches.length === 1) return matches[0];
        if (matches.length === 0) return `No ${this.noun} is named “${value}”`;
        const where = matches.map((m) => m.context).filter(Boolean).slice(0, 3).join('; ');
        return `${matches.length} ${this.noun}s are named “${value}”${where ? ` (${where})` : ''}; use the ID instead`;
    }
}

type VenueSlot = 'venue' | 'homeVenue' | 'activityVenue';

/** The import's fixed values, parsed and looked up once. See FIXABLE_FIELDS for how they are used. */
interface FixedValues {
    area: Partial<Record<VenueSlot, Named>>;
    since: Partial<Record<'homeVenue' | 'activityVenue', Date>>;
    venueType?: VenueType;
    dateOfRegistration?: Date;
    populations?: Named[];
    activityType?: Named;
    status?: ActivityStatus;
    startDate?: Date;
    endDate?: Date;
    role?: Named;
    joined?: Date;
    left?: Date;
}

/** A geographic area a row refers to; a new one has no ID until the row is applied. */
interface AreaRef {
    id: string | null;
    name: string;
    /** For a new area: its type, and whether this row already plans to create it. */
    newType?: AreaType;
    planned?: boolean;
}

interface VenueRef {
    id: string | null;
    label: string;
}

interface ParticipantRef {
    id: string | null;
    label: string;
    isNew: boolean;
}

interface ActivityRef {
    id: string | null;
    label: string;
    isNew: boolean;
    startDate: Date;
    endDate: Date | null;
}

type SlotValues = Partial<Record<SlotKey, Record<string, string>>>;

/** One row's plan: what to write, what to report, and what went wrong. */
class RowPlan {
    errors: string[] = [];
    actions: string[] = [];
    ops: Array<() => Promise<void>> = [];
    counts: Array<[CountKey, 'created' | 'updated']> = [];
    /** Geographic areas this row may create, so two slots naming the same new area create it once. */
    newAreas = new Map<string, AreaRef>();
    /** Venues this row will create, so two slots naming the same new venue create it once. */
    newVenues = new Map<string, VenueRef>();

    constructor(public line: number, public values: SlotValues) { }

    write(action: string, count: [CountKey, 'created' | 'updated'] | null, op: () => Promise<void>) {
        this.actions.push(action);
        if (count) this.counts.push(count);
        this.ops.push(op);
    }
}

class RowWriteError extends Error {
    constructor(public row: number, message: string) {
        super(message);
    }
}

const q = (text: string) => `“${text}”`;
/** Every time on the UTC day of `date`. */
const dayRange = (date: Date) => ({ gte: date, lt: new Date(date.getTime() + 86_400_000) });
const SLOT_LABEL: Record<SlotKey, string> = Object.fromEntries(SLOTS.map((s) => [s.key, s.label])) as Record<SlotKey, string>;
const MATCH_LIMIT = 50;

class ImportRun {
    private areas!: Lookup;
    private activityTypes!: Lookup;
    private roles!: Lookup;
    private populations!: Lookup;
    private fixed: FixedValues = { area: {}, since: {} };
    private now = new Date();

    constructor(
        private tx: Tx,
        private scope: GeographicScope,
        private input: ImportRunInput,
        private columns: MappedColumn[],
        private report: ImportReport
    ) { }

    private get options() {
        return this.input.options;
    }

    async loadReferenceData() {
        const areaIds = this.scope.areas;
        const [areas, types, roles, populations] = await Promise.all([
            this.tx.geographicArea.findMany({
                where: areaIds ? { id: { in: areaIds } } : {},
                select: { id: true, name: true, areaType: true, parent: { select: { name: true } } },
            }),
            this.tx.activityType.findMany({ select: { id: true, name: true } }),
            this.tx.role.findMany({ select: { id: true, name: true } }),
            this.tx.population.findMany({ select: { id: true, name: true } }),
        ]);
        this.areas = new Lookup(
            'geographic area in your scope',
            areas.map((a) => ({ id: a.id, name: a.name, context: a.parent ? `in ${a.parent.name}` : a.areaType.toLowerCase() }))
        );
        this.activityTypes = new Lookup('activity type', types);
        this.roles = new Lookup('role', roles);
        this.populations = new Lookup('population', populations);
        this.fixed = this.resolveFixed();
    }

    /** Parses the fixed values; any that cannot be used stop the import before a row is read. */
    private resolveFixed(): FixedValues {
        const fixed: FixedValues = { area: {}, since: {} };
        const problems: string[] = [];
        for (const [key, raw] of Object.entries(this.input.fixed ?? {})) {
            const value = clean(raw);
            const label = FIELDS_BY_KEY.get(key)!.label;
            const fail = (problem: string) => problems.push(`${label}: ${problem}`);
            const date = () => parseDate(value, this.options.dateOrder) ?? (fail(`${q(value)} is not a date`), undefined);
            const lookup = (from: Lookup) => {
                const found = from.find(value);
                if (typeof found === 'string') fail(found);
                else return found;
            };
            const [slot] = key.split('.') as [SlotKey];
            switch (key) {
                case 'venue.geographicArea':
                case 'homeVenue.geographicArea':
                case 'activityVenue.geographicArea':
                    fixed.area[slot as VenueSlot] = lookup(this.areas);
                    break;
                case 'homeVenue.since':
                case 'activityVenue.since':
                    fixed.since[slot as 'homeVenue' | 'activityVenue'] = date();
                    break;
                case 'venue.venueType':
                    fixed.venueType = parseVenueType(value) ?? (fail(`${q(value)} is not Public building or Private residence`), undefined);
                    break;
                case 'participant.dateOfRegistration':
                    fixed.dateOfRegistration = date();
                    break;
                case 'participant.populations': {
                    const found = parseList(value).map((name) => this.populations.find(name));
                    found.filter((p): p is string => typeof p === 'string').forEach(fail);
                    fixed.populations = found.filter((p): p is Named => typeof p !== 'string');
                    break;
                }
                case 'activity.activityType':
                    fixed.activityType = lookup(this.activityTypes);
                    break;
                case 'activity.status':
                    fixed.status = parseStatus(value) ?? (fail(`${q(value)} is not Planned, Active, Completed or Cancelled`), undefined);
                    break;
                case 'activity.startDate':
                    fixed.startDate = date();
                    break;
                case 'activity.endDate':
                    fixed.endDate = date();
                    break;
                case 'participation.role':
                    fixed.role = lookup(this.roles);
                    break;
                case 'participation.joined':
                    fixed.joined = date();
                    break;
                case 'participation.left':
                    fixed.left = date();
                    break;
            }
        }
        if (fixed.startDate && fixed.endDate && fixed.endDate < fixed.startDate) problems.push('The fixed end date is before the fixed start date');
        if (fixed.joined && fixed.left && fixed.left < fixed.joined) problems.push('The fixed Left date is before the fixed Joined date');
        if (problems.length > 0) throw new ValidationError(`Values for all rows: ${problems.join('; ')}`);
        return fixed;
    }

    async processRows() {
        const skip = new Set(this.input.skipRows ?? []);
        for (let i = 0; i < this.input.rows.length; i++) {
            const line = i + 2;
            const values = this.slotValues(this.input.rows[i]);
            if (Object.keys(values).length === 0) continue; // nothing mapped is filled in
            this.report.summary.rows++;
            if (skip.has(line)) {
                this.report.summary.skipped++;
                this.report.rows.push({ row: line, status: 'skipped', actions: [], errors: [] });
                continue;
            }
            const plan = new RowPlan(line, values);
            await this.planRow(plan);
            if (plan.errors.length > 0) {
                this.report.summary.errors++;
                this.report.rows.push({ row: line, status: 'error', actions: [], errors: plan.errors });
                continue;
            }
            for (const op of plan.ops) {
                try {
                    await op();
                } catch (error) {
                    throw new RowWriteError(line, error instanceof Error ? error.message.split('\n').pop()!.trim() : String(error));
                }
            }
            for (const [key, kind] of plan.counts) this.report.counts[key][kind]++;
            const status: RowStatus = plan.ops.length > 0 ? 'imported' : 'unchanged';
            this.report.summary[status]++;
            this.report.rows.push({ row: line, status, actions: plan.actions, errors: [] });
        }
    }

    private slotValues(cells: string[]): SlotValues {
        const values: SlotValues = {};
        for (const { index, field } of this.columns) {
            const raw = cells[index] ?? '';
            const value = field.name === 'notes' ? raw.trim() : clean(raw);
            if (!value) continue;
            (values[field.slot] ??= {})[field.name] = value;
        }
        return values;
    }

    private async planRow(plan: RowPlan) {
        await this.planVenue(plan, 'venue');
        const home = await this.planVenue(plan, 'homeVenue');
        const activityVenue = await this.planVenue(plan, 'activityVenue');
        const participant = await this.planParticipant(plan, home);
        const activity = await this.planActivity(plan, activityVenue);
        if (this.input.rowType === 'participation') await this.planParticipation(plan, participant, activity);
    }

    // ------------------------------------------------------- field parsing

    private date(plan: RowPlan, slot: SlotKey, name: string): Date | null | undefined {
        const value = plan.values[slot]?.[name];
        if (value === undefined) return undefined;
        const date = parseDate(value, this.options.dateOrder);
        if (!date) {
            plan.errors.push(`${this.label(slot, name)}: ${q(value)} is not a date`);
            return null;
        }
        return date;
    }

    private label(slot: SlotKey, name: string) {
        return FIELDS_BY_KEY.get(`${slot}.${name}`)?.label ?? `${SLOT_LABEL[slot]} ${name}`;
    }

    private reference(plan: RowPlan, lookup: Lookup, slot: SlotKey, name: string): Named | undefined {
        const value = plan.values[slot]?.[name];
        if (value === undefined) return undefined;
        const found = lookup.find(value);
        if (typeof found === 'string') {
            plan.errors.push(`${this.label(slot, name)}: ${found}`);
            return undefined;
        }
        return found;
    }

    private idOf(plan: RowPlan, slot: SlotKey): string | undefined {
        const value = plan.values[slot]?.id;
        if (value !== undefined && !isUuid(value)) {
            plan.errors.push(`${this.label(slot, 'id')}: ${q(value)} is not a Cultivate ID`);
            return undefined;
        }
        return value?.toLowerCase();
    }

    private failCreate(plan: RowPlan, slot: SlotKey, description: string) {
        plan.errors.push(`No ${SLOT_LABEL[slot].toLowerCase()} matches ${description}, and creating missing records is turned off`);
    }

    // ----------------------------------------------------- geographic areas

    /**
     * The geographic area a venue slot names. A name that matches nothing becomes a new top-level area when
     * missing records may be created and the user may create one: no geographic restrictions and no global
     * filter, the same rule as creating a top-level area by hand. It is created only if a venue uses it.
     */
    private geographicArea(plan: RowPlan, slot: SlotKey): AreaRef | undefined {
        const value = plan.values[slot]?.geographicArea;
        const typeText = plan.values[slot]?.geographicAreaType;
        let type: AreaType | null | undefined;
        if (typeText !== undefined) {
            type = parseAreaType(typeText);
            if (!type) plan.errors.push(`${this.label(slot, 'geographicAreaType')}: ${q(typeText)} is not a geographic area type`);
        }
        if (value === undefined || !this.areas.isUnknownName(value)) return this.reference(plan, this.areas, slot, 'geographicArea');
        const pending = plan.newAreas.get(keyOf(value));
        if (pending) return pending;
        if (!this.options.createMissing) {
            plan.errors.push(`${this.label(slot, 'geographicArea')}: no geographic area in your scope is named ${q(value)}, and creating missing records is turned off`);
            return undefined;
        }
        if (!this.scope.isUnrestricted) {
            plan.errors.push(
                `${this.label(slot, 'geographicArea')}: no geographic area in your scope is named ${q(value)}. ` +
                'New top-level areas can be created only by users without geographic restrictions, with the global geographic area filter cleared.'
            );
            return undefined;
        }
        const ref: AreaRef = { id: null, name: value, newType: type ?? AreaType.NEIGHBOURHOOD };
        plan.newAreas.set(keyOf(value), ref);
        return ref;
    }

    /** Plans the creation of a new area the first time this row uses it. */
    private useArea(plan: RowPlan, area: AreaRef) {
        if (area.id !== null || area.planned) return;
        area.planned = true;
        const type = area.newType!;
        plan.write(`Created top-level geographic area ${q(area.name)} (${type.toLowerCase()})`, ['geographicAreas', 'created'], async () => {
            const created = await this.tx.geographicArea.create({ data: { name: area.name, areaType: type } });
            area.id = created.id;
            // Later rows naming the area now find it.
            this.areas.add({ id: created.id, name: created.name, context: 'top-level' });
        });
    }

    // -------------------------------------------------------------- venues

    private async planVenue(plan: RowPlan, slot: 'venue' | 'homeVenue' | 'activityVenue'): Promise<VenueRef | undefined> {
        const v = plan.values[slot];
        if (!v) return undefined;
        const primary = slot === 'venue';
        const errorsBefore = plan.errors.length;
        const area = this.geographicArea(plan, slot);
        let venueType: VenueType | null | undefined;
        if (v.venueType !== undefined) {
            venueType = parseVenueType(v.venueType);
            if (!venueType) plan.errors.push(`Venue type: ${q(v.venueType)} is not Public building or Private residence`);
        }
        const coordinate = (name: 'latitude' | 'longitude', limit: number) => {
            if (v[name] === undefined) return undefined;
            const n = parseNumber(v[name]);
            if (n === null || Math.abs(n) > limit) {
                plan.errors.push(`${this.label(slot, name)}: ${q(v[name])} is not between -${limit} and ${limit}`);
                return undefined;
            }
            return n;
        };
        const latitude = coordinate('latitude', 90);
        const longitude = coordinate('longitude', 180);
        const id = primary ? this.idOf(plan, slot) : undefined;
        if (plan.errors.length > errorsBefore) return undefined;

        const what = SLOT_LABEL[slot].toLowerCase();
        let existing: { id: string; name: string; address: string; geographicAreaId: string; venueType: VenueType | null; latitude: Prisma.Decimal | null; longitude: Prisma.Decimal | null } | null = null;
        let pendingKey: string | undefined;
        if (id) {
            existing = await this.tx.venue.findFirst({ where: { id, ...this.scope.venueWhere() } });
            if (!existing) {
                plan.errors.push(`No venue with the ID ${id} is in your geographic area`);
                return undefined;
            }
        } else {
            if (!v.name && !v.address) {
                plan.errors.push(`${SLOT_LABEL[slot]}: give a name or an address to find or create the ${what}`);
                return undefined;
            }
            pendingKey = [v.name, v.address, area && (area.id ?? `new:${area.name}`)].map((x) => (x ? keyOf(x) : '')).join('|');
            const pending = plan.newVenues.get(pendingKey);
            if (pending) return pending;
            // No venue can be in an area that does not exist yet.
            const matches = area && area.id === null ? [] : await this.tx.venue.findMany({
                where: {
                    AND: [
                        this.scope.venueWhere(),
                        v.name ? { name: { equals: v.name, mode: 'insensitive' } } : {},
                        v.address ? { address: { equals: v.address, mode: 'insensitive' } } : {},
                        area ? { geographicAreaId: area.id! } : {},
                    ],
                },
                take: 2,
            });
            if (matches.length > 1) {
                plan.errors.push(
                    `More than one venue in your geographic area matches ${q(v.name ?? v.address)}; add the ${v.name ? 'address' : 'name'}${area ? '' : ' or geographic area'} to tell them apart`
                );
                return undefined;
            }
            existing = matches[0] ?? null;
        }

        if (existing) {
            const ref: VenueRef = { id: existing.id, label: existing.name };
            if (primary && this.options.updateExisting) {
                const changes: Prisma.VenueUpdateInput = {};
                const changed: string[] = [];
                const set = <K extends keyof Prisma.VenueUpdateInput>(key: K, label: string, value: Prisma.VenueUpdateInput[K], same: boolean) => {
                    if (value === undefined || same) return;
                    changes[key] = value;
                    changed.push(label);
                };
                set('name', 'name', v.name, v.name === existing.name);
                set('address', 'address', v.address, v.address === existing.address);
                // A new area's ID is known only once it is created, so the connect is filled in when applied.
                set('geographicArea', 'geographic area', area && { connect: { id: area.id ?? '' } }, area?.id === existing.geographicAreaId);
                set('venueType', 'type', venueType ?? undefined, venueType === existing.venueType);
                set('latitude', 'latitude', latitude, latitude !== undefined && existing.latitude?.toNumber() === latitude);
                set('longitude', 'longitude', longitude, longitude !== undefined && existing.longitude?.toNumber() === longitude);
                if (changed.length > 0) {
                    const venueId = existing.id;
                    if (changes.geographicArea && area) this.useArea(plan, area);
                    plan.write(`Updated venue ${q(v.name ?? existing.name)} (${changed.join(', ')})`, ['venues', 'updated'], async () => {
                        if (changes.geographicArea && area) changes.geographicArea = { connect: { id: area.id! } };
                        await this.tx.venue.update({ where: { id: venueId }, data: { ...changes, version: { increment: 1 } } });
                    });
                }
            }
            return ref;
        }

        if (id) return undefined;
        const description = q(v.name ?? v.address);
        if (!this.options.createMissing) {
            this.failCreate(plan, slot, description);
            return undefined;
        }
        // Fixed values fill in only what a new venue lacks.
        const createIn: AreaRef | undefined = area ?? this.fixed.area[slot];
        const missing = [!v.address && 'an address', !createIn && 'a geographic area', primary && !v.name && 'a name'].filter(Boolean);
        if (missing.length > 0) {
            plan.errors.push(`To create the ${what} ${description}, give ${missing.join(' and ')}`);
            return undefined;
        }
        const name = v.name ?? v.address!;
        const ref: VenueRef = { id: null, label: name };
        plan.newVenues.set(pendingKey!, ref);
        this.useArea(plan, createIn!);
        plan.write(`Created venue ${q(name)} in ${createIn!.name}`, ['venues', 'created'], async () => {
            const created = await this.tx.venue.create({
                data: {
                    name,
                    address: v.address!,
                    geographicAreaId: createIn!.id!,
                    // A new home is a private residence unless the file says otherwise.
                    venueType: venueType ?? (primary ? this.fixed.venueType : undefined) ?? (slot === 'homeVenue' ? VenueType.PRIVATE_RESIDENCE : null),
                    latitude,
                    longitude,
                },
            });
            ref.id = created.id;
        });
        return ref;
    }

    // -------------------------------------------------------- participants

    private async planParticipant(plan: RowPlan, home: VenueRef | undefined): Promise<ParticipantRef | undefined> {
        const v = plan.values.participant;
        if (!v) {
            if (plan.values.homeVenue && this.input.rowType !== 'venues') {
                plan.errors.push('A home venue is given but no participant');
            }
            return undefined;
        }
        const errorsBefore = plan.errors.length;
        const id = this.idOf(plan, 'participant');
        if (v.email !== undefined && !isEmail(v.email)) plan.errors.push(`Email: ${q(v.email)} is not an email address`);
        const dateOfBirth = this.date(plan, 'participant', 'dateOfBirth');
        const dateOfDeath = this.date(plan, 'participant', 'dateOfDeath');
        const datesError = lifeDatesError(dateOfBirth, dateOfDeath, this.now);
        if (datesError) plan.errors.push(datesError);
        const dateOfRegistration = this.date(plan, 'participant', 'dateOfRegistration');
        const homeSince = this.date(plan, 'homeVenue', 'since');
        const populations = v.populations ? parseList(v.populations).map((name) => this.populations.find(name)) : [];
        for (const p of populations) if (typeof p === 'string') plan.errors.push(`Populations: ${p}`);
        for (const [name, max] of [['name', 200], ['nickname', 100], ['phone', 20], ['notes', 1000]] as const) {
            if (v[name] && v[name].length > max) plan.errors.push(`${this.label('participant', name)}: at most ${max} characters`);
        }
        if (plan.errors.length > errorsBefore) return undefined;

        // Find the participant: by ID, else email, else name (and date of birth).
        let existing: Prisma.ParticipantGetPayload<object> | null = null;
        let currentVenueId: string | null = null;
        if (id || v.email) {
            const found = await this.tx.participant.findFirst({
                where: id ? { id } : { email: { equals: v.email, mode: 'insensitive' } },
            });
            const current = found ? (await currentParticipantVenues(this.tx, [found.id])).get(found.id) : null;
            if (found && this.scope.includesCurrentVenue(current)) {
                existing = found;
                currentVenueId = current?.venueId ?? null;
            } else if (id) {
                plan.errors.push(`No participant with the ID ${id} is in your geographic area`);
                return undefined;
            } else if (found) {
                plan.errors.push(`A participant outside your geographic area already has the email ${v.email}`);
                return undefined;
            }
        }
        // By name: when the row has an email that matched nobody, only participants without an email are
        // candidates, so two different people with the same name are not merged.
        if (!existing && v.name) {
            const candidates = await this.tx.participant.findMany({
                where: {
                    name: { equals: v.name, mode: 'insensitive' },
                    ...(dateOfBirth ? { dateOfBirth: dayRange(dateOfBirth) } : {}),
                    ...(v.email ? { email: null } : {}),
                },
                take: MATCH_LIMIT,
            });
            const current = await currentParticipantVenues(this.tx, candidates.map((c) => c.id));
            const inScope = candidates.filter((c) => this.scope.includesCurrentVenue(current.get(c.id)));
            if (inScope.length > 1) {
                plan.errors.push(
                    `${inScope.length} participants in your geographic area are named ${q(v.name)}; add their email, date of birth or ID`
                );
                return undefined;
            }
            if (inScope.length === 1) {
                existing = inScope[0];
                currentVenueId = current.get(existing.id)?.venueId ?? null;
            }
        }
        if (!existing && !v.name) {
            plan.errors.push(
                v.email && !this.options.createMissing
                    ? `No participant in your geographic area has the email ${v.email}`
                    : 'To create a participant, give their name'
            );
            return undefined;
        }

        const scalars = {
            name: v.name,
            nickname: v.nickname,
            email: v.email,
            phone: v.phone,
            notes: v.notes,
            dateOfBirth: dateOfBirth ?? undefined,
            dateOfDeath: dateOfDeath ?? undefined,
            dateOfRegistration: dateOfRegistration ?? undefined,
        };
        const ref: ParticipantRef = { id: existing?.id ?? null, label: existing && !v.name ? existing.name : v.name!, isNew: !existing };

        if (existing) {
            if (!this.options.updateExisting) return ref;
            const mergedDatesError =
                (dateOfBirth || dateOfDeath) &&
                lifeDatesError(dateOfBirth ?? existing.dateOfBirth, dateOfDeath ?? existing.dateOfDeath, this.now);
            if (mergedDatesError) {
                plan.errors.push(mergedDatesError);
                return undefined;
            }
            const changes: Prisma.ParticipantUpdateInput = {};
            const changed: string[] = [];
            for (const [key, value] of Object.entries(scalars) as Array<[keyof typeof scalars, string | Date | undefined]>) {
                if (value === undefined) continue;
                const old = existing[key];
                const same = value instanceof Date ? sameDay(value, old as Date | null) : value === old;
                if (!same) {
                    (changes as Record<string, unknown>)[key] = value;
                    changed.push(this.label('participant', key).toLowerCase());
                }
            }
            if (changes.email && (await this.emailTaken(changes.email as string, existing.id))) {
                plan.errors.push(`Another participant already has the email ${changes.email}`);
                return undefined;
            }
            if (changed.length > 0) {
                const participantId = existing.id;
                plan.write(`Updated participant ${q(ref.label)} (${changed.join(', ')})`, ['participants', 'updated'], async () => {
                    await this.tx.participant.update({ where: { id: participantId }, data: { ...changes, version: { increment: 1 } } });
                });
            }
        } else {
            if (!this.options.createMissing) {
                this.failCreate(plan, 'participant', q(v.name!));
                return undefined;
            }
            if (!this.scope.isUnrestricted && !home) {
                plan.errors.push(
                    `To create the participant ${q(v.name!)}, give their home venue: new participants must be in your geographic area`
                );
                return undefined;
            }
            if (v.email && (await this.emailTaken(v.email))) {
                plan.errors.push(`A participant outside your geographic area already has the email ${v.email}`);
                return undefined;
            }
            plan.write(`Created participant ${q(v.name!)}`, ['participants', 'created'], async () => {
                const created = await this.tx.participant.create({
                    data: { ...scalars, name: v.name!, dateOfRegistration: scalars.dateOfRegistration ?? this.fixed.dateOfRegistration },
                });
                ref.id = created.id;
            });
        }

        // Home venue: a new history record when it changed (or a dated one was given).
        if (home && (ref.isNew || home.id !== currentVenueId)) {
            const effectiveFrom = homeSince ?? this.fixed.since.homeVenue ?? (ref.isNew ? null : this.now);
            plan.write(`Set the home venue of ${q(ref.label)} to ${q(home.label)}`, ['homeVenues', ref.isNew ? 'created' : 'updated'], async () => {
                await setVenueFrom(this.tx, 'participant', ref.id!, home.id!, effectiveFrom);
            });
        }

        // Populations: added, never removed. New participants without any in the file get the fixed ones.
        if (ref.isNew && populations.length === 0 && this.fixed.populations) populations.push(...this.fixed.populations);
        const populationIds = [...new Set(populations.map((p) => (p as Named).id))];
        if (populationIds.length > 0) {
            const already = existing
                ? new Set(
                    (await this.tx.participantPopulation.findMany({
                        where: { participantId: existing.id, populationId: { in: populationIds } },
                        select: { populationId: true },
                    })).map((m) => m.populationId)
                )
                : new Set<string>();
            for (const populationId of populationIds.filter((p) => !already.has(p))) {
                const population = populations.find((p) => (p as Named).id === populationId) as Named;
                plan.write(`Added ${q(ref.label)} to the population ${q(population.name)}`, ['populations', 'created'], async () => {
                    await this.tx.participantPopulation.create({ data: { participantId: ref.id!, populationId } });
                });
            }
        }
        return ref;
    }

    private async emailTaken(email: string, exceptId?: string): Promise<boolean> {
        const found = await this.tx.participant.findFirst({
            where: { email: { equals: email, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
            select: { id: true },
        });
        return !!found;
    }

    // ---------------------------------------------------------- activities

    private async planActivity(plan: RowPlan, venue: VenueRef | undefined): Promise<ActivityRef | undefined> {
        const v = plan.values.activity;
        if (!v) {
            if (plan.values.activityVenue) plan.errors.push('An activity venue is given but no activity');
            return undefined;
        }
        const errorsBefore = plan.errors.length;
        const id = this.idOf(plan, 'activity');
        const type = this.reference(plan, this.activityTypes, 'activity', 'activityType');
        let status: ActivityStatus | undefined;
        if (v.status !== undefined) {
            status = parseStatus(v.status) ?? undefined;
            if (!status) plan.errors.push(`Status: ${q(v.status)} is not Planned, Active, Completed or Cancelled`);
        }
        const startDate = this.date(plan, 'activity', 'startDate');
        const endDate = this.date(plan, 'activity', 'endDate');
        const venueSince = this.date(plan, 'activityVenue', 'since');
        let additional: number | undefined;
        if (v.additionalParticipantCount !== undefined) {
            const n = parseNumber(v.additionalParticipantCount);
            if (n === null || !Number.isInteger(n) || n <= 0) {
                plan.errors.push(`Additional participants: ${q(v.additionalParticipantCount)} is not a positive whole number`);
            } else additional = n;
        }
        if (v.name && v.name.length > 200) plan.errors.push('Activity name: at most 200 characters');
        if (v.notes && v.notes.length > 2000) plan.errors.push('Activity notes: at most 2000 characters');
        if (plan.errors.length > errorsBefore) return undefined;

        let existing: Prisma.ActivityGetPayload<object> | null = null;
        let currentVenueId: string | null = null;
        if (id) {
            const found = await this.tx.activity.findUnique({ where: { id } });
            const current = found ? (await currentActivityVenues(this.tx, [found.id])).get(found.id) : null;
            if (!found || !this.scope.includesCurrentVenue(current)) {
                plan.errors.push(`No activity with the ID ${id} is in your geographic area`);
                return undefined;
            }
            existing = found;
            currentVenueId = current?.venueId ?? null;
        } else if (v.name) {
            const candidates = await this.tx.activity.findMany({
                where: {
                    name: { equals: v.name, mode: 'insensitive' },
                    ...(startDate ? { startDate: dayRange(startDate) } : {}),
                    ...(type ? { activityTypeId: type.id } : {}),
                },
                take: MATCH_LIMIT,
            });
            const current = await currentActivityVenues(this.tx, candidates.map((c) => c.id));
            const inScope = candidates.filter((c) => this.scope.includesCurrentVenue(current.get(c.id)));
            if (inScope.length > 1) {
                plan.errors.push(
                    `${inScope.length} activities in your geographic area are named ${q(v.name)}; add the start date, activity type or ID`
                );
                return undefined;
            }
            if (inScope.length === 1) {
                existing = inScope[0];
                currentVenueId = current.get(existing.id)?.venueId ?? null;
            }
        } else {
            plan.errors.push('Give the activity name or ID');
            return undefined;
        }

        let ref: ActivityRef;
        if (existing) {
            const nextStart = startDate ?? existing.startDate;
            const nextEnd = endDate === undefined ? existing.endDate : endDate;
            ref = { id: existing.id, label: existing.name, isNew: false, startDate: existing.startDate, endDate: existing.endDate };
            if (!this.options.updateExisting) return ref;
            if (nextEnd && nextEnd < nextStart) {
                plan.errors.push(`The end date of ${q(existing.name)} would be before its start date`);
                return undefined;
            }
            const changes: Prisma.ActivityUpdateInput = {};
            const changed: string[] = [];
            if (v.name !== undefined && v.name !== existing.name) {
                changes.name = v.name;
                changed.push('name');
            }
            if (type && type.id !== existing.activityTypeId) {
                changes.activityType = { connect: { id: type.id } };
                changed.push('type');
            }
            if (status && status !== existing.status) {
                changes.status = status;
                changed.push('status');
            }
            if (startDate && !sameDay(startDate, existing.startDate)) {
                changes.startDate = startDate;
                changed.push('start date');
            }
            if (endDate && !sameDay(endDate, existing.endDate)) {
                changes.endDate = endDate;
                changed.push('end date');
            }
            if (v.notes !== undefined && v.notes !== existing.notes) {
                changes.notes = v.notes;
                changed.push('notes');
            }
            if (additional !== undefined && additional !== existing.additionalParticipantCount) {
                changes.additionalParticipantCount = additional;
                changed.push('additional participants');
            }
            ref.startDate = nextStart;
            ref.endDate = nextEnd;
            if (changed.length > 0) {
                const activityId = existing.id;
                plan.write(`Updated activity ${q(v.name ?? existing.name)} (${changed.join(', ')})`, ['activities', 'updated'], async () => {
                    await this.tx.activity.update({ where: { id: activityId }, data: { ...changes, version: { increment: 1 } } });
                });
            }
        } else {
            const description = q(v.name!);
            if (!this.options.createMissing) {
                this.failCreate(plan, 'activity', description);
                return undefined;
            }
            // Fixed values fill in only what a new activity lacks; they never took part in matching above.
            const newType = type ?? this.fixed.activityType;
            const newStart = startDate ?? this.fixed.startDate;
            const newEnd = endDate === undefined ? this.fixed.endDate : endDate;
            const missing = [!newType && 'its activity type', !newStart && 'its start date'].filter(Boolean);
            if (missing.length > 0) {
                plan.errors.push(`To create the activity ${description}, give ${missing.join(' and ')}`);
                return undefined;
            }
            if (!this.scope.isUnrestricted && !venue) {
                plan.errors.push(`To create the activity ${description}, give its venue: new activities must be in your geographic area`);
                return undefined;
            }
            if (newEnd && newEnd < newStart!) {
                plan.errors.push(`The end date of ${description} is before its start date`);
                return undefined;
            }
            ref = { id: null, label: v.name!, isNew: true, startDate: newStart!, endDate: newEnd ?? null };
            const data = {
                name: v.name!,
                activityTypeId: newType!.id,
                startDate: newStart!,
                endDate: newEnd ?? null,
                status: status ?? this.fixed.status ?? statusFromDates(newStart!, newEnd ?? null, this.now),
                notes: v.notes,
                additionalParticipantCount: additional,
            };
            plan.write(`Created activity ${description}`, ['activities', 'created'], async () => {
                const created = await this.tx.activity.create({ data });
                ref.id = created.id;
            });
        }

        if (venue && (ref.isNew || venue.id !== currentVenueId)) {
            const effectiveFrom = venueSince ?? this.fixed.since.activityVenue ?? (ref.isNew ? null : this.now);
            plan.write(`Set the venue of ${q(ref.label)} to ${q(venue.label)}`, ['activityVenues', ref.isNew ? 'created' : 'updated'], async () => {
                await setVenueFrom(this.tx, 'activity', ref.id!, venue.id!, effectiveFrom);
            });
        }
        return ref;
    }

    // ------------------------------------------------------- participation

    private async planParticipation(plan: RowPlan, participant: ParticipantRef | undefined, activity: ActivityRef | undefined) {
        const v = plan.values.participation ?? {};
        const role =
            v.role !== undefined ? this.reference(plan, this.roles, 'participation', 'role') : this.fixed.role ?? this.defaultRole(plan);
        const givenJoined = this.date(plan, 'participation', 'joined');
        const givenLeft = this.date(plan, 'participation', 'left');
        if (v.notes && v.notes.length > 1000) plan.errors.push('Participation notes: at most 1000 characters');
        if (!participant || !activity || !role || plan.errors.length > 0) {
            if (plan.errors.length === 0) plan.errors.push('Each row needs both a participant and an activity');
            return;
        }

        const periods =
            participant.id && activity.id
                ? await this.tx.assignment.findMany({
                    where: { activityId: activity.id, participantId: participant.id, roleId: role.id },
                })
                : [];
        const what = `${q(participant.label)} in ${q(activity.label)} as ${role.name}`;
        // The period this row is about: the one starting on its Joined date. Without one in the row, a period
        // from the activity's start, else one starting on the fixed Joined date.
        const fixedJoined = givenJoined === undefined ? this.fixed.joined : undefined;
        const same =
            periods.find((p) => sameDay(p.effectiveFrom, givenJoined ?? null)) ??
            (fixedJoined ? periods.find((p) => sameDay(p.effectiveFrom, fixedJoined)) : undefined);
        const joined = same ? same.effectiveFrom : givenJoined ?? fixedJoined ?? null;
        // A fixed Left date is for new periods only.
        const left = givenLeft !== undefined ? givenLeft : same ? same.effectiveTo : this.fixed.left ?? null;
        const periodError = participationPeriodError(activity, joined, left);
        if (periodError) {
            plan.errors.push(`${periodError} (${activity.label})`);
            return;
        }
        const others = periods.filter((p) => p !== same);
        if (others.some((p) => participationPeriodsOverlap(activity, p, { effectiveFrom: joined, effectiveTo: left }))) {
            plan.errors.push(`${what}: overlaps another participation period of theirs in the same role`);
            return;
        }
        if (same) {
            if (!this.options.updateExisting) return;
            const changed: string[] = [];
            const data: Prisma.AssignmentUpdateInput = {};
            if (v.left !== undefined && !sameDay(left, same.effectiveTo)) {
                data.effectiveTo = left;
                changed.push('left date');
            }
            if (v.notes !== undefined && v.notes !== same.notes) {
                data.notes = v.notes;
                changed.push('notes');
            }
            if (changed.length > 0) {
                plan.write(`Updated the participation of ${what} (${changed.join(', ')})`, ['participation', 'updated'], async () => {
                    await this.tx.assignment.update({ where: { id: same.id }, data });
                });
            }
            return;
        }
        if (!this.options.createMissing) {
            plan.errors.push(`${what}: no such participation, and creating missing records is turned off`);
            return;
        }
        plan.write(`Added ${what}`, ['participation', 'created'], async () => {
            await this.tx.assignment.create({
                data: {
                    activityId: activity.id!,
                    participantId: participant.id!,
                    roleId: role.id,
                    effectiveFrom: joined,
                    effectiveTo: left,
                    notes: v.notes,
                },
            });
        });
    }

    private defaultRole(plan: RowPlan): Named | undefined {
        const found = this.roles.find('Participant');
        if (typeof found === 'string') {
            plan.errors.push('Map a Role column: there is no role named Participant to default to');
            return undefined;
        }
        return found;
    }
}
