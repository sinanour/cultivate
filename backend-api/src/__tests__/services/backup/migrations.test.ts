import { checkCompatibility, readMigrations } from '../../../services/backup/migrations';

describe('readMigrations', () => {
    it('reads the application\'s migrations in order, without other files', async () => {
        const migrations = await readMigrations();
        const names = migrations.map((m) => m.name);
        expect(names[0]).toBe('20260128020732_init');
        expect(names).toEqual([...names].sort());
        expect(names).not.toContain('migration_lock.toml');
        expect(migrations[0].sql).toContain('CREATE TABLE "users"');
        expect(migrations[0].checksum).toMatch(/^[0-9a-f]{64}$/);
    });
});

describe('checkCompatibility', () => {
    const available = ['1', '2', '3'];
    const backup = (migrations: string[], extra = {}) => ({ formatVersion: 1, engine: { name: 'postgresql', version: '15' }, migrations, ...extra });
    const check = (manifest: ReturnType<typeof backup>) => checkCompatibility(manifest, available, 'postgresql');

    it('accepts the current schema and older ones', () => {
        expect(check(backup(['1', '2', '3']))).toEqual({ status: 'CURRENT' });
        expect(check(backup(['1']))).toEqual({ status: 'UPGRADE', pendingMigrations: 2 });
        // A migration merged out of order
        expect(check(backup(['1', '3']))).toEqual({ status: 'UPGRADE', pendingMigrations: 1 });
    });

    it('does not depend on the version of the engine', () => {
        expect(check(backup(['1', '2', '3'], { engine: { name: 'postgresql', version: '42' } }))).toEqual({ status: 'CURRENT' });
    });

    it('refuses unknown migrations, newer formats and other engines', () => {
        expect(check(backup(['1', '2', '3', '4']))).toEqual({ status: 'INCOMPATIBLE', reason: expect.stringContaining('(4)') });
        expect(check(backup(['1'], { formatVersion: 2 }))).toEqual({ status: 'INCOMPATIBLE', reason: expect.stringContaining('newer version') });
        expect(check(backup(['1'], { engine: { name: 'sqlite', version: '3' } }))).toEqual({ status: 'INCOMPATIBLE', reason: expect.stringContaining('sqlite') });
    });
});
