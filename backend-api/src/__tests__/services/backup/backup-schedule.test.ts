import { nextBackupAt } from '../../../services/backup/backup-schedule';
import { BackupFrequency, BackupSettings, DEFAULT_BACKUP_SETTINGS } from '../../../services/backup/backup.types';

// A Friday
const NOW = new Date('2026-12-25T10:20:30Z');
const due = (frequency: BackupFrequency, last: string | null, now = NOW) =>
    nextBackupAt({ ...DEFAULT_BACKUP_SETTINGS, frequency }, last ? new Date(last) : null, now)?.toISOString();

describe('nextBackupAt', () => {
    it.each<[BackupFrequency, string, string]>([
        ['HOURLY', '2026-12-25T10:00:00.000Z', '2026-12-25T11:00:00.000Z'],
        ['EVERY_6_HOURS', '2026-12-25T06:00:00.000Z', '2026-12-25T12:00:00.000Z'],
        ['EVERY_12_HOURS', '2026-12-25T00:00:00.000Z', '2026-12-25T12:00:00.000Z'],
        ['DAILY', '2026-12-25T00:00:00.000Z', '2026-12-26T00:00:00.000Z'],
        ['WEEKLY', '2026-12-21T00:00:00.000Z', '2026-12-28T00:00:00.000Z'],
    ])('%s: is due at the last time if missed, otherwise at the next', (frequency, last, next) => {
        const justBefore = new Date(Date.parse(last) - 1).toISOString();
        expect(due(frequency, null)).toBe(last);
        expect(due(frequency, justBefore)).toBe(last);
        expect(due(frequency, last)).toBe(next);
        expect(due(frequency, '2026-12-25T10:20:00Z')).toBe(next);
    });

    it('does not drift: a late backup does not delay the next', () => {
        expect(due('DAILY', '2026-12-25T09:59:00Z')).toBe('2026-12-26T00:00:00.000Z');
    });

    it('is due once after a long downtime', () => {
        expect(due('DAILY', '2026-11-01T00:00:10Z')).toBe('2026-12-25T00:00:00.000Z');
    });

    describe('at a chosen hour', () => {
        /** The times of the backups after `from`, each taken a few seconds late. */
        const upcoming = (settings: Partial<BackupSettings>, from: string, count: number) => {
            const times: string[] = [];
            let now = new Date(from);
            for (let i = 0; i < count; i++) {
                const next = nextBackupAt({ ...DEFAULT_BACKUP_SETTINGS, ...settings }, now, now)!;
                times.push(next.toISOString().slice(0, 16));
                now = new Date(next.getTime() + 5000);
            }
            return times;
        };

        it.each<[string, Partial<BackupSettings>, string[]]>([
            ['daily', { frequency: 'DAILY', hour: 22 }, ['2026-12-25T22:00', '2026-12-26T22:00']],
            ['daily, east of UTC', { frequency: 'DAILY', hour: 2, timeZone: 'Asia/Tokyo' }, ['2026-12-25T17:00', '2026-12-26T17:00']],
            ['daily, west of UTC', { frequency: 'DAILY', hour: 22, timeZone: 'America/Phoenix' }, ['2026-12-26T05:00', '2026-12-27T05:00']],
            ['daily, half an hour off', { frequency: 'DAILY', hour: 2, timeZone: 'Asia/Kolkata' }, ['2026-12-25T20:30', '2026-12-26T20:30']],
            ['weekly, on Monday there', { frequency: 'WEEKLY', hour: 2, timeZone: 'Asia/Tokyo' }, ['2026-12-27T17:00', '2027-01-03T17:00']],
            ['every 12 hours', { frequency: 'EVERY_12_HOURS', hour: 15 }, ['2026-12-25T15:00', '2026-12-26T03:00']],
            ['every 6 hours', { frequency: 'EVERY_6_HOURS', hour: 14 }, ['2026-12-25T14:00', '2026-12-25T20:00', '2026-12-26T02:00', '2026-12-26T08:00']],
            ['hourly, whatever the hour', { frequency: 'HOURLY', hour: 14, timeZone: 'Asia/Kolkata' }, ['2026-12-25T11:00', '2026-12-25T12:00']],
        ])('runs %s', (_name, settings, times) => {
            expect(upcoming(settings, NOW.toISOString(), times.length)).toEqual(times);
        });

        it('catches up on a missed one', () => {
            const settings = { ...DEFAULT_BACKUP_SETTINGS, hour: 22, timeZone: 'America/Phoenix' };
            expect(nextBackupAt(settings, new Date('2026-12-25T04:59:00Z'), NOW)?.toISOString()).toBe('2026-12-25T05:00:00.000Z');
        });

        const newYork = { frequency: 'DAILY', timeZone: 'America/New_York' } as const;

        it('keeps the hour when clocks change', () => {
            expect(upcoming({ ...newYork, hour: 4 }, '2026-03-07T00:00:00Z', 3)).toEqual(['2026-03-07T09:00', '2026-03-08T08:00', '2026-03-09T08:00']);
        });

        it('runs once on the day that skips the hour', () => {
            expect(upcoming({ ...newYork, hour: 2 }, '2026-03-07T00:00:00Z', 3)).toEqual(['2026-03-07T07:00', '2026-03-08T07:00', '2026-03-09T06:00']);
        });

        it('runs once on the day that has the hour twice', () => {
            expect(upcoming({ ...newYork, hour: 1 }, '2026-10-31T00:00:00Z', 3)).toEqual(['2026-10-31T05:00', '2026-11-01T05:00', '2026-11-02T06:00']);
        });
    });

    it('is never due when turned off', () => {
        expect(nextBackupAt({ ...DEFAULT_BACKUP_SETTINGS, enabled: false }, null, NOW)).toBeNull();
    });
});
