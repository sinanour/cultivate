import { randomUUID } from 'crypto';
import { Readable, Writable } from 'stream';
import { Prisma, PrismaClient } from '@prisma/client';
import { MaintenanceMiddleware } from '../../middleware/maintenance.middleware';
import { AppError, NotFoundError } from '../../types/errors.types';
import { logger } from '../../utils/logger';
import { nextBackupAt } from './backup-schedule';
import { BackupStore } from './backup-store';
import { BackupDatabase, BackupImport, BackupKind, BackupManifest, BackupOperation, BackupSettings, StoredBackup } from './backup.types';
import { checkCompatibility, Compatibility, Migration, readMigrations } from './migrations';

const TICK_MS = 60 * 1000;
const RETRY_MS = 15 * 60 * 1000;

/** Who asked for something. */
export interface Actor {
    userId: string;
    email: string;
}

export interface BackupSummary {
    id: string;
    kind: BackupKind;
    createdAt: string;
    createdBy: string | null;
    /** Null for a backup that was taken here */
    imported: BackupImport | null;
    tables: number;
    rows: number;
    bytes: number;
    compatibility: Compatibility;
}

export interface BackupOverview {
    settings: BackupSettings;
    /** When the next automatic backup is due; null when they are off. In the past when one is about to run. */
    nextBackupAt: string | null;
    /** The last automatic backup, if it failed */
    lastFailure: { at: string; message: string } | null;
    /** What is running, or what ran last since the server started */
    operation: BackupOperation | null;
    backups: BackupSummary[];
}

/** Takes, schedules, lists and restores backups, one operation at a time. */
export class BackupService {
    private operation: BackupOperation | null = null;
    private lastFailure: { at: Date; message: string } | null = null;
    private timer: NodeJS.Timeout | null = null;

    constructor(
        private store: BackupStore,
        private database: BackupDatabase,
        private prisma: PrismaClient,
        private maintenance: MaintenanceMiddleware,
        private loadMigrations: () => Promise<Migration[]> = readMigrations
    ) { }

    // ---------------------------------------------------------------- Schedule

    /** Starts taking scheduled backups, after removing what an interrupted backup or restore left behind. */
    async start(): Promise<void> {
        for (const part of [this.store, this.database]) {
            await part.cleanUp().catch((error) => logger.warn('Could not clean up after an earlier backup or restore:', error));
        }
        this.timer = setInterval(() => void this.runIfDue(), TICK_MS);
        this.timer.unref();
        await this.runIfDue();
    }

    stop(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
    }

    /** Takes the scheduled backup if it is time, then deletes the expired ones. Never throws. */
    async runIfDue(now = new Date()): Promise<void> {
        if (this.isBusy()) return;
        if (this.lastFailure && now.getTime() - this.lastFailure.at.getTime() < RETRY_MS) return;
        try {
            const settings = await this.store.readSettings();
            const due = nextBackupAt(settings, lastScheduled(await this.store.list()), now);
            // Another operation may have started while the volume was read
            if (!due || due > now || this.isBusy()) return;

            const operation = this.begin('BACKUP');
            await this.run(operation, async () => {
                await this.backUp(operation, 'SCHEDULED', null, now);
                const expired = await this.store.prune(settings.retentionDays, now);
                if (expired.length > 0) logger.info(`Deleted ${expired.length} expired backup(s): ${expired.join(', ')}`);
            });
            if (operation.state === 'FAILED') throw new Error(operation.error ?? 'The backup failed');
            this.lastFailure = null;
        } catch (error) {
            this.lastFailure = { at: now, message: (error as Error).message };
        }
    }

    // ---------------------------------------------------------------- For administrators

    async overview(now = new Date()): Promise<BackupOverview> {
        const [settings, backups, migrations] = await Promise.all([this.store.readSettings(), this.store.list(), this.migrationNames()]);
        return {
            settings,
            nextBackupAt: nextBackupAt(settings, lastScheduled(backups), now)?.toISOString() ?? null,
            lastFailure: this.lastFailure && { at: this.lastFailure.at.toISOString(), message: this.lastFailure.message },
            operation: this.operation,
            backups: backups.map((backup) => this.summarize(backup, migrations)),
        };
    }

    async updateSettings(settings: BackupSettings, actor: Actor): Promise<BackupSettings> {
        await this.store.writeSettings(settings);
        await this.audit(actor, 'UPDATE_BACKUP_SETTINGS', 'settings', { ...settings });
        return settings;
    }

    async delete(id: string, actor: Actor): Promise<void> {
        // One being restored must stay, and one being pruned is going already
        this.assertIdle();
        await this.store.delete(id);
        await this.audit(actor, 'DELETE_BACKUP', id);
    }

    /**
     * A backup as a file to download. It is checked before anything is sent, so that a damaged one is an error rather than
     * a file that turns out to be useless elsewhere.
     */
    async exportBackup(id: string, actor: Actor): Promise<{ fileName: string; write: (destination: Writable) => Promise<void> }> {
        const manifest = await this.store.get(id);
        try {
            await this.store.verify(manifest);
        } catch (error) {
            throw new AppError('BACKUP_DAMAGED', (error as Error).message, 409);
        }
        // Before it is sent, as it holds all personal data and what is sent cannot be taken back
        await this.audit(actor, 'EXPORT_BACKUP', id);
        return { fileName: `cultivate-backup-${id}.tar.gz`, write: (destination) => this.store.export(manifest, destination) };
    }

    /** The largest file that `importBackup` accepts. */
    get maxImportBytes(): number {
        return this.store.maxImportBytes;
    }

    /** Adds a backup from such a file, or fails and keeps nothing of it. It is not restored. */
    async importBackup(archive: Readable, actor: Actor): Promise<BackupSummary> {
        const migrations = await this.migrationNames();
        const backup = await this.store.import(archive, actor.email).catch((error) => {
            if (error.code !== 'ENOSPC') throw error;
            throw new AppError('STORAGE_FULL', 'There is not enough space for this backup on the backup volume.', 507);
        });
        logger.info(`Imported backup ${backup.id}`);
        await this.audit(actor, 'IMPORT_BACKUP', backup.id);
        return this.summarize(backup, migrations);
    }

    /** Starts a backup, and returns without waiting for it. */
    startBackup(actor: Actor): BackupOperation {
        const operation = this.begin('BACKUP');
        void this.run(operation, async () => {
            const { id } = await this.backUp(operation, 'MANUAL', actor.email);
            await this.audit(actor, 'CREATE_BACKUP', id);
        });
        return operation;
    }

    /** Starts replacing all data with a backup's, and returns without waiting for it. */
    async startRestore(id: string, actor: Actor): Promise<BackupOperation> {
        const manifest = await this.store.get(id);
        const compatibility = checkCompatibility(manifest, await this.migrationNames(), this.database.engine);
        if (compatibility.status === 'INCOMPATIBLE') {
            throw new AppError('BACKUP_INCOMPATIBLE', `This backup cannot be restored. ${compatibility.reason}`, 409);
        }
        const operation = this.begin('RESTORE', id);
        void this.run(operation, () => this.maintenance.during(() => this.restore(operation, manifest, actor)));
        return operation;
    }

    /** What became of an operation. The server only remembers the last one. */
    getOperation(id: string): BackupOperation {
        if (this.operation?.id !== id) throw new NotFoundError('Operation not found');
        return this.operation;
    }

    // ---------------------------------------------------------------- Operations

    private async backUp(operation: BackupOperation, kind: BackupKind, createdBy: string | null, now?: Date): Promise<BackupManifest> {
        const manifest = await this.store.create({ kind, createdBy, now }, (add) => this.database.snapshot(add));
        if (operation.type === 'BACKUP') operation.backupId = manifest.id;
        logger.info(`Backup ${manifest.id} complete: ${sum(manifest.tables.map((t) => t.rows))} rows`);
        return manifest;
    }

    private async restore(operation: BackupOperation, manifest: BackupManifest, actor: Actor): Promise<void> {
        logger.info(`Restoring backup ${manifest.id}`);
        // Before the safety backup, so that a damaged backup costs nothing
        await this.store.verify(manifest);
        operation.stage = 'BACKING_UP';
        const safety = await this.backUp(operation, 'PRE_RESTORE', actor.email);
        operation.stage = 'RESTORING';
        await this.database.restore({ migrations: manifest.migrations, tables: this.store.tables(manifest) });
        logger.info(`Restored backup ${manifest.id}; the data before it is in ${safety.id}`);
        await this.audit(actor, 'RESTORE_BACKUP', manifest.id, { safetyBackupId: safety.id });
    }

    private begin(type: BackupOperation['type'], backupId: string | null = null): BackupOperation {
        this.assertIdle();
        this.operation = {
            id: randomUUID(), type, state: 'RUNNING', stage: 'BACKING_UP', backupId, error: null, startedAt: new Date().toISOString(), finishedAt: null,
        };
        return this.operation;
    }

    /** Runs an operation and records how it ended. Never throws. */
    private async run(operation: BackupOperation, work: () => Promise<void>): Promise<void> {
        try {
            await work();
            operation.state = 'SUCCEEDED';
        } catch (error) {
            logger.error(`${operation.type === 'BACKUP' ? 'Backup' : 'Restore'} failed:`, error);
            operation.error = (error as Error).message;
            operation.state = 'FAILED';
        }
        operation.finishedAt = new Date().toISOString();
    }

    private isBusy(): boolean {
        return this.operation?.state === 'RUNNING';
    }

    private assertIdle(): void {
        if (!this.isBusy()) return;
        const running = this.operation!.type === 'BACKUP' ? 'backup' : 'restore';
        throw new AppError('BACKUP_BUSY', `A ${running} is running. Try again when it has finished.`, 409);
    }

    private summarize(backup: StoredBackup, migrations: string[]): BackupSummary {
        return {
            id: backup.id,
            kind: backup.kind,
            createdAt: backup.createdAt,
            createdBy: backup.createdBy,
            imported: backup.imported ?? null,
            tables: backup.tables.length,
            rows: sum(backup.tables.map((table) => table.rows)),
            bytes: sum(backup.tables.map((table) => table.bytes)),
            compatibility: checkCompatibility(backup, migrations, this.database.engine),
        };
    }

    private async migrationNames(): Promise<string[]> {
        return (await this.loadMigrations()).map(({ name }) => name);
    }

    /** Never throws: what it records has already happened. */
    private async audit(actor: Actor, actionType: string, entityId: string, details: Prisma.InputJsonObject = {}): Promise<void> {
        try {
            // After a restore the administrator may not exist any more, or not yet
            const user = await this.prisma.user.findUnique({ where: { id: actor.userId }, select: { id: true } });
            await this.prisma.auditLog.create({
                data: { userId: user?.id ?? null, actionType, entityType: 'BACKUP', entityId, details: { ...details, email: actor.email } },
            });
        } catch (error) {
            logger.error('Failed to create audit log:', error);
        }
    }
}

/** When the last scheduled backup was taken here. One imported from elsewhere says nothing about this schedule. */
function lastScheduled(backups: StoredBackup[]): Date | null {
    const last = backups.find(({ kind, imported }) => kind === 'SCHEDULED' && !imported);
    return last ? new Date(last.createdAt) : null;
}

const sum = (numbers: number[]): number => numbers.reduce((total, n) => total + n, 0);
