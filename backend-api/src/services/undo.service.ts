import { isDeepStrictEqual } from 'util';
import { Prisma, PrismaClient } from '@prisma/client';
import { AppError } from '../types/errors.types';
import { postgresErrorCode } from '../utils/prisma-error.utils';

type Db = PrismaClient | Prisma.TransactionClient;

/** A database row as JSON, keyed by column name. Restoring works on whole rows, so it needs no per-field code. */
type Row = Record<string, unknown> & { id: string };

/** One row a change touched. `before` is null for a row it created, `after` is null for a row it deleted. */
export interface RowChange {
    table: TableName;
    id: string;
    before: Row | null;
    after: Row | null;
}

export type Snapshot = Map<string, { table: TableName; row: Row }>;

export type UndoAction = 'undo' | 'redo';

/** The change the user can undo, or redo once undone. */
export interface UndoableChange {
    id: string;
    label: string;
    createdAt: Date;
    action: UndoAction;
}

/**
 * Tables holding records in their own right, parents before the tables that refer to them. They are updated in
 * place, as other records may refer to them, and have a `version` column.
 */
const RECORD_TABLES = [
    'geographic_areas',
    'activity_categories',
    'activity_types',
    'roles',
    'populations',
    'venues',
    'participants',
    'activities',
    'saved_reports',
] as const;

/** Tables whose rows link records together. Nothing refers to them, so they are restored by delete and insert. */
const LINK_TABLES = [
    'participant_address_history',
    'participant_populations',
    'activity_venue_history',
    'assignments',
    'user_geographic_authorizations',
    'saved_report_shares',
] as const;

type TableName = (typeof RECORD_TABLES)[number] | (typeof LINK_TABLES)[number];

export type UndoEntity = 'geographicArea' | 'activityCategory' | 'activityType' | 'role' | 'population' | 'venue' | 'participant' | 'activity' | 'savedReport';

interface EntityRows {
    table: (typeof RECORD_TABLES)[number];
    /** Rows that belong to the record: [table, column referring to it]. They are deleted along with it. */
    owned?: Array<[TableName, string]>;
    /** Other rows that refer to the record, which merging moves to another record. */
    referring?: Array<[TableName, string]>;
}

const ENTITIES: Record<UndoEntity, EntityRows> = {
    geographicArea: {
        table: 'geographic_areas',
        referring: [
            ['geographic_areas', 'parentGeographicAreaId'],
            ['venues', 'geographicAreaId'],
            ['user_geographic_authorizations', 'geographicAreaId'],
        ],
    },
    activityCategory: { table: 'activity_categories' },
    activityType: { table: 'activity_types', referring: [['activities', 'activityTypeId']] },
    role: { table: 'roles' },
    population: { table: 'populations', referring: [['participant_populations', 'populationId']] },
    venue: {
        table: 'venues',
        referring: [
            ['participant_address_history', 'venueId'],
            ['activity_venue_history', 'venueId'],
        ],
    },
    participant: {
        table: 'participants',
        owned: [
            ['participant_address_history', 'participantId'],
            ['participant_populations', 'participantId'],
            ['assignments', 'participantId'],
        ],
    },
    activity: {
        table: 'activities',
        owned: [
            ['activity_venue_history', 'activityId'],
            ['assignments', 'activityId'],
        ],
    },
    savedReport: { table: 'saved_reports', owned: [['saved_report_shares', 'reportId']] },
};

/**
 * References the database would silently delete or clear along with a record. Undoing the creation of a record
 * must not do that to rows added since; every other reference makes the database refuse the deletion.
 */
const SILENT_REFERENCES: Array<[(typeof RECORD_TABLES)[number], TableName, string]> = [
    ['geographic_areas', 'geographic_areas', 'parentGeographicAreaId'],
    ...ENTITIES.participant.owned!.map(([table, column]): [(typeof RECORD_TABLES)[number], TableName, string] => ['participants', table, column]),
    ...ENTITIES.activity.owned!.map(([table, column]): [(typeof RECORD_TABLES)[number], TableName, string] => ['activities', table, column]),
    ['saved_reports', 'saved_report_shares', 'reportId'],
];

const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 60_000 };

const identifier = (name: string) => Prisma.raw(`"${name.replace(/"/g, '""')}"`);
const rowKey = (table: string, id: string) => `${table}:${id}`;
const isRecordTable = (table: string) => (RECORD_TABLES as readonly string[]).includes(table);

/**
 * One level of undo and redo for each user's most recent change.
 *
 * A change is recorded as the rows it touched, before and after (UndoRecorder takes the snapshots around each
 * request). Undoing puts the old rows back in one transaction, but only while every row is still as the change
 * left it, so it never overwrites what someone else has done since. Undoing records what the undo itself touched,
 * so that redoing is undoing the undo, with the same checks. The user's next change replaces either.
 */
export class UndoService {
    constructor(private prisma: PrismaClient) { }

    /**
     * The rows that make up the given records. `withReferring` adds the rows that refer to them (for merges), and
     * `also` re-reads the rows of an earlier snapshot, which may no longer refer to the records.
     */
    async snapshot(entity: UndoEntity, ids: string[], options: { withReferring?: boolean; also?: Snapshot } = {}): Promise<Snapshot> {
        const { table, owned = [], referring = [] } = ENTITIES[entity];
        const selections: Array<{ table: TableName; where: Prisma.Sql }> = [
            { table, where: Prisma.sql`t."id" = ANY(${ids})` },
            ...[...owned, ...(options.withReferring ? referring : [])].map(([linked, column]) => ({
                table: linked,
                where: Prisma.sql`t.${identifier(column)} = ANY(${ids})`,
            })),
        ];
        if (options.withReferring && entity === 'geographicArea') {
            // Merging deletes duplicate children, which clears the parent of the areas below them.
            selections.push({
                table: 'geographic_areas',
                where: Prisma.sql`t."parentGeographicAreaId" IN (SELECT "id" FROM "geographic_areas" WHERE "parentGeographicAreaId" = ANY(${ids}))`,
            });
        }
        for (const [earlierTable, earlierIds] of idsByTable([...(options.also?.values() ?? [])].map((e) => ({ table: e.table, id: e.row.id })))) {
            selections.push({ table: earlierTable, where: Prisma.sql`t."id" = ANY(${earlierIds})` });
        }

        const rows = await this.prisma.$queryRaw<Array<{ table: TableName; row: Row }>>(
            Prisma.join(
                selections.map((s) => Prisma.sql`SELECT ${s.table}::text AS "table", to_jsonb(t) AS "row" FROM ${identifier(s.table)} t WHERE ${s.where}`),
                ' UNION ALL '
            )
        );
        return new Map(rows.map((r) => [rowKey(r.table, r.row.id), r]));
    }

    /** Make the difference between two snapshots the change `userId` can undo, replacing any earlier one. */
    async record(userId: string, label: string, before: Snapshot, after: Snapshot, groupId?: string): Promise<void> {
        let changes = diff(before, after);
        if (changes.length === 0) return;

        // The snapshots are taken just outside the change's transaction. Should someone else have saved one of the
        // records in between, undoing would take their change back too, so do not offer it.
        let isolated = changes.every((c) => !c.before || !c.after || !isRecordTable(c.table) || Number(c.after.version) - Number(c.before.version) <= 1);

        const previous = groupId ? await this.prisma.undoRecord.findUnique({ where: { userId } }) : null;
        if (previous?.groupId && previous.groupId === groupId && !previous.undone) {
            const merged = new Map((previous.changes as unknown as RowChange[]).map((c) => [rowKey(c.table, c.id), c]));
            for (const change of changes) {
                const key = rowKey(change.table, change.id);
                const earlier = merged.get(key);
                if (earlier && !isDeepStrictEqual(earlier.after, change.before)) isolated = false;
                merged.set(key, { ...change, before: earlier ? earlier.before : change.before });
            }
            changes = [...merged.values()].filter((c) => !isDeepStrictEqual(c.before, c.after));
            label = previous.label;
        }

        if (!isolated || changes.length === 0) {
            await this.clear([userId]);
            return;
        }
        const data = { groupId: groupId ?? null, label, changes: changes as unknown as Prisma.InputJsonValue, createdAt: new Date() };
        // A new change gets a new ID, so a stale page cannot undo it by mistake
        await this.prisma.$transaction([
            this.prisma.undoRecord.deleteMany({ where: { userId } }),
            this.prisma.undoRecord.create({ data: { ...data, userId } }),
        ]);
    }

    async clear(userIds: string[]): Promise<void> {
        await this.prisma.undoRecord.deleteMany({ where: { userId: { in: userIds } } });
    }

    /** The change the user can undo, or redo, now, if any. */
    async latest(userId: string): Promise<UndoableChange | null> {
        const record = await this.prisma.undoRecord.findUnique({
            where: { userId },
            select: { id: true, label: true, createdAt: true, undone: true },
        });
        return record && toChange(record);
    }

    /**
     * Undo the user's most recent change, or redo it once undone. Returns the IDs of the records that no longer
     * exist because of it, and what the user can do next: redo what was undone, or undo what was redone.
     * All or nothing: when anything was changed since, nothing is changed and the change can no longer be undone
     * or redone.
     */
    async apply(userId: string, id: string, action: UndoAction): Promise<{ label: string; removedIds: string[]; next: UndoableChange }> {
        const undoing = action === 'undo';
        try {
            return await this.prisma.$transaction(async (tx) => {
                // Deleting first makes a second, simultaneous request wait and then find nothing. A failure rolls it back.
                const [record] = await tx.$queryRaw<Array<{ label: string; changes: RowChange[] }>>`
                    DELETE FROM "undo_records" WHERE "id" = ${id} AND "userId" = ${userId} AND "undone" = ${!undoing}
                    RETURNING "label", "changes"`;
                if (!record) {
                    throw new AppError('UNDO_UNAVAILABLE', `This change can no longer be ${undoing ? 'undone' : 'redone'}.`, 409);
                }
                await restore(tx, record.changes);

                // Taking back what was just done puts the rows as they were before it back: redo undoes the undo
                const now = await readRows(tx, record.changes);
                const inverse: RowChange[] = record.changes.map((c) => ({
                    table: c.table,
                    id: c.id,
                    before: c.after,
                    after: now.get(rowKey(c.table, c.id)) ?? null,
                }));
                // A new ID, so a stale page cannot act on it by mistake
                const next = await tx.undoRecord.create({
                    data: { userId, label: record.label, changes: inverse as unknown as Prisma.InputJsonValue, undone: undoing },
                    select: { id: true, label: true, createdAt: true, undone: true },
                });
                return {
                    label: record.label,
                    removedIds: record.changes.filter((c) => !c.before && isRecordTable(c.table)).map((c) => c.id),
                    next: toChange(next),
                };
            }, TRANSACTION_OPTIONS);
        } catch (error) {
            if (isConstraintViolation(error) || (error instanceof AppError && error.code === 'UNDO_CONFLICT')) {
                await this.prisma.undoRecord.deleteMany({ where: { id, userId } });
                throw changedSince(action);
            }
            throw error;
        }
    }
}

// ------------------------------------------------------------------ helpers

function toChange({ undone, ...record }: { id: string; label: string; createdAt: Date; undone: boolean }): UndoableChange {
    return { ...record, action: undone ? 'redo' : 'undo' };
}

function diff(before: Snapshot, after: Snapshot): RowChange[] {
    const changes: RowChange[] = [];
    for (const key of new Set([...before.keys(), ...after.keys()])) {
        const old = before.get(key);
        const current = after.get(key);
        if (isDeepStrictEqual(old?.row, current?.row)) continue;
        const { table, row } = (old ?? current)!;
        changes.push({ table, id: row.id, before: old?.row ?? null, after: current?.row ?? null });
    }
    return changes;
}

function idsByTable(rows: Array<{ table: TableName; id: string }>): Map<TableName, string[]> {
    const result = new Map<TableName, string[]>();
    for (const { table, id } of rows) {
        const ids = result.get(table);
        if (ids) ids.push(id);
        else result.set(table, [id]);
    }
    return result;
}

/** The rows the changes touched as they are now. With `lock`, no one else can change them until the transaction ends. */
async function readRows(tx: Prisma.TransactionClient, changes: RowChange[], lock = false): Promise<Map<string, Row>> {
    const current = new Map<string, Row>();
    for (const [table, ids] of idsByTable(changes)) {
        const rows = await tx.$queryRaw<Array<{ row: Row }>>`
            SELECT to_jsonb(t) AS "row" FROM ${identifier(table)} t WHERE t."id" = ANY(${ids}) ORDER BY t."id" ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`;
        for (const { row } of rows) current.set(rowKey(table, row.id), row);
    }
    return current;
}

async function restore(tx: Prisma.TransactionClient, changes: RowChange[]): Promise<void> {
    const versions = await assertUnchanged(tx, changes);
    const of = (table: TableName) => changes.filter((c) => c.table === table);
    const ids = (selected: RowChange[]) => selected.map((c) => c.id);

    for (const table of LINK_TABLES) await deleteRows(tx, table, ids(of(table).filter((c) => c.after)));

    for (const table of RECORD_TABLES) {
        // Versions keep rising, so pages showing the undone state cannot save over the restored one
        const restored = of(table).flatMap((c) =>
            c.before ? [{ ...c.before, version: (versions.get(rowKey(table, c.id)) ?? Number(c.before.version)) + 1 } as Row] : []
        );
        const existing = new Set(ids(of(table).filter((c) => c.after)));
        const insert = () => insertRows(tx, table, restored.filter((r) => !existing.has(r.id)));
        const update = () => updateRows(tx, table, restored.filter((r) => existing.has(r.id)));
        // Areas refer to each other, so parents must exist first. Elsewhere, updates first free the unique values
        // (such as an email address taken over in a merge) that the recreated records need.
        if (table === 'geographic_areas') {
            await insert();
            await update();
        } else {
            await update();
            await insert();
        }
    }

    for (const table of [...RECORD_TABLES].reverse()) {
        const created = ids(of(table).filter((c) => !c.before));
        if (created.length === 0) continue;
        for (const [parent, referrer, column] of SILENT_REFERENCES) {
            if (parent !== table) continue;
            const added = await tx.$queryRaw<unknown[]>`
                SELECT 1 FROM ${identifier(referrer)} WHERE ${identifier(column)} = ANY(${created}) AND NOT ("id" = ANY(${created})) LIMIT 1`;
            if (added.length > 0) throw changedSince();
        }
        await deleteRows(tx, table, created);
    }

    for (const table of LINK_TABLES) await insertRows(tx, table, of(table).flatMap((c) => (c.before ? [c.before] : [])));
}

/** Lock the changed rows and check that each is still as the change left it. Returns the current versions. */
async function assertUnchanged(tx: Prisma.TransactionClient, changes: RowChange[]): Promise<Map<string, number>> {
    const current = await readRows(tx, changes, true);
    const versions = new Map<string, number>();
    for (const change of changes) {
        const key = rowKey(change.table, change.id);
        const row = current.get(key) ?? null;
        if (!isDeepStrictEqual(row, change.after)) throw changedSince();
        if (row && isRecordTable(change.table)) versions.set(key, Number(row.version));
    }
    return versions;
}

async function deleteRows(db: Db, table: TableName, ids: string[]): Promise<void> {
    if (ids.length > 0) await db.$executeRaw`DELETE FROM ${identifier(table)} WHERE "id" = ANY(${ids})`;
}

async function insertRows(db: Db, table: TableName, rows: Row[]): Promise<void> {
    if (rows.length === 0) return;
    const columns = Prisma.join(Object.keys(rows[0]).map(identifier));
    await db.$executeRaw`
        INSERT INTO ${identifier(table)} (${columns})
        SELECT ${columns} FROM jsonb_populate_recordset(NULL::${identifier(table)}, ${JSON.stringify(rows)}::jsonb)`;
}

async function updateRows(db: Db, table: TableName, rows: Row[]): Promise<void> {
    if (rows.length === 0) return;
    const assignments = Prisma.join(
        Object.keys(rows[0]).filter((c) => c !== 'id').map((c) => Prisma.sql`${identifier(c)} = r.${identifier(c)}`)
    );
    await db.$executeRaw`
        UPDATE ${identifier(table)} t SET ${assignments}
        FROM jsonb_populate_recordset(NULL::${identifier(table)}, ${JSON.stringify(rows)}::jsonb) r
        WHERE t."id" = r."id"`;
}

function changedSince(action: UndoAction = 'undo'): AppError {
    return new AppError(
        'UNDO_CONFLICT',
        `The records have been changed or used elsewhere since, so this change can no longer be ${action === 'undo' ? 'undone' : 'redone'}. Nothing was changed.`,
        409
    );
}

/** Unique (23505) and foreign key (23503, 23001) violations: something the old rows need was taken or removed. */
function isConstraintViolation(error: unknown): boolean {
    return (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2002' || error.code === 'P2003' || (error.code === 'P2010' && ['23505', '23503', '23001'].includes(postgresErrorCode(error) ?? '')))
    );
}
