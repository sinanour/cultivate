import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { MaintenanceMiddleware } from '../../../middleware/maintenance.middleware';
import { BackupStore } from '../../../services/backup/backup-store';
import { BackupService } from '../../../services/backup/backup.service';
import { BackupDatabase, BackupOperation } from '../../../services/backup/backup.types';

const MINUTE = 60 * 1000;
const NOON = new Date('2026-12-25T12:00:00Z');
const later = (minutes: number) => new Date(NOON.getTime() + minutes * MINUTE);
const actor = { userId: 'u1', email: 'admin@example.com' };

class FakeDatabase implements BackupDatabase {
    readonly engine = 'postgresql';
    failure: Error | null = null;
    /** Holds operations until released */
    gate: Promise<void> = Promise.resolve();
    calls: string[] = [];

    async snapshot() {
        this.calls.push('snapshot');
        await this.gate;
        if (this.failure) throw this.failure;
        return { engine: { name: this.engine, version: '16' }, migrations: ['1'] };
    }
    async restore() {
        this.calls.push('restore');
        if (this.failure) throw this.failure;
    }
    async cleanUp() {
        this.calls.push('cleanUp');
    }
}

describe('BackupService', () => {
    let directory: string;
    let store: BackupStore;
    let database: FakeDatabase;
    let service: BackupService;
    const auditLog = { create: jest.fn() };
    const user = { findUnique: jest.fn() };
    let migrations = ['1'];

    beforeEach(async () => {
        directory = await mkdtemp(path.join(tmpdir(), 'cultivate-service-'));
        store = new BackupStore(directory);
        database = new FakeDatabase();
        migrations = ['1'];
        auditLog.create.mockReset().mockResolvedValue({});
        user.findUnique.mockReset().mockResolvedValue({ id: 'u1' });
        service = new BackupService(store, database, { auditLog, user } as unknown as PrismaClient, new MaintenanceMiddleware(), async () =>
            migrations.map((name) => ({ name, sql: '', checksum: '' }))
        );
        for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => undefined);
    });
    afterEach(async () => {
        service.stop();
        jest.restoreAllMocks();
        await rm(directory, { recursive: true, force: true });
    });

    async function finished(operation: BackupOperation): Promise<BackupOperation> {
        while (operation.state === 'RUNNING') await new Promise((resolve) => setTimeout(resolve, 5));
        return operation;
    }
    const kinds = async () => (await store.list()).map((b) => b.kind);

    describe('schedule', () => {
        it('takes the first backup as soon as it starts, after cleaning up', async () => {
            await service.start();
            expect(database.calls).toEqual(['cleanUp', 'snapshot']);
            expect(await kinds()).toEqual(['SCHEDULED']);
        });

        it('takes one backup per period', async () => {
            await service.runIfDue(NOON);
            await service.runIfDue(later(1));
            expect(await kinds()).toHaveLength(1);
            await service.runIfDue(later(12 * 60));
            expect(await kinds()).toHaveLength(2);
        });

        it('does not count manual backups as scheduled ones', async () => {
            await finished(service.startBackup(actor));
            await service.runIfDue(later(0));
            expect((await kinds()).sort()).toEqual(['MANUAL', 'SCHEDULED']);
        });

        it('does nothing when turned off, not even delete', async () => {
            await store.create({ kind: 'SCHEDULED', createdBy: null, now: later(-90 * 24 * 60) }, () => database.snapshot());
            await store.create({ kind: 'SCHEDULED', createdBy: null, now: later(-91 * 24 * 60) }, () => database.snapshot());
            await service.updateSettings({ enabled: false, frequency: 'HOURLY', hour: 0, timeZone: 'UTC', retentionDays: 1 }, actor);
            await service.runIfDue(NOON);
            expect(await kinds()).toHaveLength(2);
        });

        it('deletes expired backups after a successful one', async () => {
            const old = await store.create({ kind: 'MANUAL', createdBy: null, now: later(-8 * 24 * 60) }, () => database.snapshot());
            await service.runIfDue(NOON);
            const ids = (await store.list()).map((b) => b.id);
            expect(ids).toHaveLength(1);
            expect(ids).not.toContain(old.id);
        });

        it('keeps old backups when a new one fails, reports it, and retries after 15 minutes', async () => {
            await store.create({ kind: 'MANUAL', createdBy: null, now: later(-8 * 24 * 60) }, () => database.snapshot());
            database.failure = new Error('disk full');
            await service.runIfDue(NOON);
            expect(await kinds()).toEqual(['MANUAL']);
            expect((await service.overview(NOON)).lastFailure).toEqual({ at: NOON.toISOString(), message: 'disk full' });

            database.failure = null;
            await service.runIfDue(later(14));
            expect(await kinds()).toEqual(['MANUAL']);
            await service.runIfDue(later(15));
            expect(await kinds()).toEqual(['SCHEDULED']);
            expect((await service.overview(later(15))).lastFailure).toBeNull();
        });
    });

    describe('for administrators', () => {
        it('gives an overview', async () => {
            const { id } = await store.create({ kind: 'SCHEDULED', createdBy: null, now: later(-1) }, () => database.snapshot());
            migrations = ['1', '2'];
            expect(await service.overview(NOON)).toEqual({
                settings: { enabled: true, frequency: 'DAILY', hour: 0, timeZone: 'UTC', retentionDays: 7 },
                nextBackupAt: '2026-12-26T00:00:00.000Z',
                lastFailure: null,
                operation: null,
                backups: [{
                    id, kind: 'SCHEDULED', createdAt: later(-1).toISOString(), createdBy: null, tables: 0, rows: 0, bytes: 0,
                    compatibility: { status: 'UPGRADE', pendingMigrations: 1 },
                }],
            });
        });

        it('runs one operation at a time', async () => {
            let release = () => { };
            database.gate = new Promise((resolve) => (release = resolve));
            const operation = service.startBackup(actor);
            expect(() => service.startBackup(actor)).toThrow(expect.objectContaining({ code: 'BACKUP_BUSY', statusCode: 409 }));
            await expect(service.delete('any', actor)).rejects.toMatchObject({ code: 'BACKUP_BUSY' });
            await service.runIfDue(NOON);
            release();
            expect((await finished(operation)).state).toBe('SUCCEEDED');
            expect(await kinds()).toEqual(['MANUAL']);
            expect(operation.backupId).toBe((await store.list())[0].id);
        });

        it('restores after a safety backup, and records it', async () => {
            const { id } = await store.create({ kind: 'MANUAL', createdBy: null }, () => database.snapshot());
            database.calls = [];
            // The restored data may not have the administrator who started it
            user.findUnique.mockResolvedValue(null);
            const operation = await finished(await service.startRestore(id, actor));
            expect(operation).toMatchObject({ type: 'RESTORE', state: 'SUCCEEDED', backupId: id, error: null });
            expect(database.calls).toEqual(['snapshot', 'restore']);
            const safety = (await store.list()).find((b) => b.kind === 'PRE_RESTORE')!;
            expect(auditLog.create).toHaveBeenCalledWith({
                data: { userId: null, actionType: 'RESTORE_BACKUP', entityType: 'BACKUP', entityId: id, details: { safetyBackupId: safety.id, email: actor.email } },
            });
        });

        it('does not restore when the safety backup fails', async () => {
            const { id } = await store.create({ kind: 'MANUAL', createdBy: null }, () => database.snapshot());
            database.calls = [];
            database.failure = new Error('disk full');
            const operation = await finished(await service.startRestore(id, actor));
            expect(operation).toMatchObject({ state: 'FAILED', error: 'disk full', stage: 'BACKING_UP' });
            expect(database.calls).toEqual(['snapshot']);
        });

        it('refuses incompatible and unknown backups before doing anything', async () => {
            const { id } = await store.create({ kind: 'MANUAL', createdBy: null }, () => database.snapshot());
            migrations = [];
            await expect(service.startRestore(id, actor)).rejects.toMatchObject({ code: 'BACKUP_INCOMPATIBLE', statusCode: 409 });
            await expect(service.startRestore('nope', actor)).rejects.toMatchObject({ statusCode: 404 });
            expect((await service.overview()).operation).toBeNull();
        });

        it('forgets operations it does not know', () => {
            expect(() => service.getOperation('nope')).toThrow('Operation not found');
        });
    });
});
