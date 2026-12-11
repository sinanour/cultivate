import type { DateOrder, ImportCatalog, ImportRowType } from '../services/api/import.service';

/** Pure helpers for the import page's mapping step. The server re-checks everything. */

const STORAGE_PREFIX = 'cultivate.importMapping';

/** Fields that identify a record, per row type: at least one of each group must be mapped. */
const KEY_FIELDS: Record<ImportRowType, string[][]> = {
    venues: [['venue.name', 'venue.address', 'venue.id']],
    participants: [['participant.name', 'participant.email', 'participant.id']],
    activities: [['activity.name', 'activity.id']],
    participation: [
        ['participant.name', 'participant.email', 'participant.id'],
        ['activity.name', 'activity.id'],
    ],
};

const normalize = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, '');

export function mappingStorageKey(rowType: ImportRowType, headers: string[]): string {
    return `${STORAGE_PREFIX}.${rowType}.${headers.map(normalize).join('|')}`;
}

/** The mapping last used for a file with the same headers, if any. */
export function loadSavedMapping(rowType: ImportRowType, headers: string[]): Record<string, string> | null {
    try {
        const saved = localStorage.getItem(mappingStorageKey(rowType, headers));
        return saved ? (JSON.parse(saved) as Record<string, string>) : null;
    } catch {
        return null;
    }
}

export function saveMapping(rowType: ImportRowType, headers: string[], mapping: Record<string, string>): void {
    try {
        localStorage.setItem(mappingStorageKey(rowType, headers), JSON.stringify(mapping));
    } catch {
        // Storage full or unavailable: the mapping is just not remembered.
    }
}

/** Keep only mappings to fields the row type offers. */
export function mappingFor(rowType: ImportRowType, catalog: ImportCatalog, mapping: Record<string, string>): Record<string, string> {
    const slots = new Set(catalog.rowTypes.find((t) => t.key === rowType)?.slots ?? []);
    const offered = new Set(catalog.fields.filter((f) => slots.has(f.slot)).map((f) => f.key));
    return Object.fromEntries(Object.entries(mapping).filter(([, key]) => offered.has(key)));
}

/** One "value for all rows": a fixable field and the value to use where a row has none. */
export interface FixedValue {
    key: string;
    value: string;
}

/** The fixed values as the import request takes them, leaving out unfinished entries. */
export function fixedRecord(fixed: FixedValue[]): Record<string, string> | undefined {
    const entries = fixed.filter((f) => f.key && f.value.trim()).map((f) => [f.key, f.value] as const);
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** Entry index → message, for fixed values without a field or a value. */
export function fixedValueProblems(fixed: FixedValue[]): Record<number, string> {
    const problems: Record<number, string> = {};
    fixed.forEach((f, i) => {
        if (!f.key) problems[i] = 'Choose a field, or remove this entry';
        else if (!f.value.trim()) problems[i] = 'Choose a value, or remove this entry';
    });
    return problems;
}

/** Keep only fixed values for fields the row type offers. */
export function fixedValuesFor(rowType: ImportRowType, catalog: ImportCatalog, fixed: FixedValue[]): FixedValue[] {
    const slots = new Set(catalog.rowTypes.find((t) => t.key === rowType)?.slots ?? []);
    return fixed.filter((f) => {
        const field = catalog.fields.find((x) => x.key === f.key);
        return !f.key || (field !== undefined && slots.has(field.slot));
    });
}

export interface MappingProblems {
    /** Column index → message */
    columns: Record<string, string>;
    /** Problems with the mapping as a whole */
    general: string[];
}

export function mappingProblems(
    rowType: ImportRowType,
    catalog: ImportCatalog,
    headers: string[],
    mapping: Record<string, string>
): MappingProblems {
    const label = (key: string) => catalog.fields.find((f) => f.key === key)?.label ?? key;
    const columns: Record<string, string> = {};
    const firstColumn = new Map<string, string>();
    for (const [column, key] of Object.entries(mapping)) {
        if (!key) continue;
        const first = firstColumn.get(key);
        if (first !== undefined) columns[column] = `${label(key)} is already mapped from “${headers[Number(first)]}”`;
        else firstColumn.set(key, column);
    }
    const general = KEY_FIELDS[rowType]
        .filter((group) => !group.some((key) => firstColumn.has(key)))
        .map((group) => `Map a column to ${group.map(label).join(', ').replace(/, ([^,]*)$/, ' or $1')}.`);
    return { columns, general };
}

/** A header-only CSV with the row type's field labels, which the importer maps by itself. */
export function templateCsv(rowType: ImportRowType, catalog: ImportCatalog): string {
    const slots = catalog.rowTypes.find((t) => t.key === rowType)?.slots ?? [];
    const labels = slots.flatMap((slot) => catalog.fields.filter((f) => f.slot === slot && f.kind !== 'id').map((f) => f.label));
    return `${labels.map((l) => (/[",]/.test(l) ? `"${l.replace(/"/g, '""')}"` : l)).join(',')}\n`;
}

/** First few distinct non-empty values of a column. */
export function sampleValues(rows: string[][], column: number, count = 3): string[] {
    const values: string[] = [];
    for (const row of rows) {
        const value = row[column]?.trim();
        if (value && !values.includes(value)) values.push(value);
        if (values.length === count) break;
    }
    return values;
}

/** The order of day and month in the browser's locale (e.g. MDY for en-US, DMY for en-GB). */
export function localeDateOrder(locale?: string): DateOrder {
    const parts = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(new Date(2024, 11, 31));
    const order = parts.filter((p) => p.type === 'day' || p.type === 'month').map((p) => p.type);
    return order[0] === 'day' ? 'DMY' : 'MDY';
}
