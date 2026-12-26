/** The types of the backup format: see .kiro/specs/backup-and-restore/design.md. */

/** Raised only when an older version of Cultivate could no longer read the result. */
export const BACKUP_FORMAT_VERSION = 1;

/** Column types that mean the same in any database engine. */
export const COLUMN_TYPES = [
    'string',
    'boolean',
    'int32',
    'int64',
    'double',
    'decimal',
    'timestamp',
    'timestamptz',
    'date',
    'json',
    'list',
    'binary',
] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

export interface BackupColumn {
    name: string;
    type: ColumnType;
    nullable: boolean;
    /** The source database's name for the type, for information */
    nativeType: string;
}

export interface BackupTable {
    name: string;
    /** Path within the backup */
    file: string;
    rows: number;
    bytes: number;
    sha256: string;
    columns: BackupColumn[];
}

export type BackupKind = 'SCHEDULED' | 'MANUAL' | 'PRE_RESTORE';

export interface BackupEngine {
    name: string;
    version: string;
}

export interface BackupManifest {
    formatVersion: number;
    id: string;
    kind: BackupKind;
    createdAt: string;
    /** Email of the administrator who asked for it; null for scheduled backups */
    createdBy: string | null;
    engine: BackupEngine;
    /** Names of the applied migrations, in the order they were applied */
    migrations: string[];
    tables: BackupTable[];
}

/** When and by whom a backup was imported to this installation. */
export interface BackupImport {
    at: string;
    /** Email of the administrator */
    by: string;
}

/** A backup on the volume. */
export interface StoredBackup extends BackupManifest {
    /** Set if the backup comes from another installation, or was at least brought here as a file */
    imported?: BackupImport;
}

export const BACKUP_FREQUENCIES = ['HOURLY', 'EVERY_6_HOURS', 'EVERY_12_HOURS', 'DAILY', 'WEEKLY'] as const;
export type BackupFrequency = (typeof BACKUP_FREQUENCIES)[number];

export interface BackupSettings {
    enabled: boolean;
    frequency: BackupFrequency;
    /** Hour of the day (0 to 23) that backups are timed from, in `timeZone`. Hourly backups do not use it. */
    hour: number;
    /** IANA name, so that the hour stays the same all year where clocks change */
    timeZone: string;
    retentionDays: number;
}

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = { enabled: true, frequency: 'DAILY', hour: 0, timeZone: 'UTC', retentionDays: 7 };

/** A backup or restore, running or finished. */
export interface BackupOperation {
    id: string;
    type: 'BACKUP' | 'RESTORE';
    state: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
    stage: 'BACKING_UP' | 'RESTORING';
    /** The backup being restored, or the one that was taken */
    backupId: string | null;
    error: string | null;
    startedAt: string;
    finishedAt: string | null;
}

/** A cell as the database layer and the Parquet layer exchange it: see the table of types in the design. */
export type Cell = string | number | bigint | boolean | Uint8Array | null;

/** Rows of a table, in batches: each row has its cells in the order of the table's columns. */
export type RowBatches = AsyncIterable<Cell[][]>;

/** A table as a database offers it to be backed up. */
export interface TableSource {
    name: string;
    columns: BackupColumn[];
    rows: RowBatches;
}

/** A backed-up table as it is offered to a database to be restored. */
export interface TableData {
    name: string;
    columns: BackupColumn[];
    rows(): RowBatches;
}

/** What a database engine must be able to do to be backed up and restored. */
export interface BackupDatabase {
    readonly engine: string;
    /** Calls `consume` for each table of one consistent snapshot, one table at a time. */
    snapshot(consume: (table: TableSource) => Promise<void>): Promise<{ engine: BackupEngine; migrations: string[] }>;
    /** Replaces all data with the backup's, upgraded to the current schema, or fails and changes nothing. */
    restore(backup: { migrations: string[]; tables: TableData[] }): Promise<void>;
    /** Removes what an interrupted restore left behind. */
    cleanUp(): Promise<void>;
}
