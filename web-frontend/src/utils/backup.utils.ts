import type { Backup, BackupFrequency } from '../services/api/backup.service';

export const BACKUPS_QUERY_KEY = ['backups'];

export const BACKUP_KINDS: Record<Backup['kind'], string> = {
    SCHEDULED: 'Automatic',
    MANUAL: 'Manual',
    PRE_RESTORE: 'Before a restore',
};

/** The name of a downloaded backup: the server's own, which another origin would not get to see. */
export const backupFileName = (id: string): string => `cultivate-backup-${id}.tar.gz`;

export function formatBytes(bytes: number): string {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export const formatHour = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

/** The times of day at which automatic backups run that are timed from this hour. */
export function backupTimes(frequency: BackupFrequency, hour: number): string {
    if (frequency === 'HOURLY') return 'Every hour, on the hour';
    if (frequency === 'WEEKLY') return `Mondays at ${formatHour(hour)}`;
    const apart = { EVERY_6_HOURS: 6, EVERY_12_HOURS: 12, DAILY: 24 }[frequency];
    const times: string[] = [];
    for (let h = hour % apart; h < 24; h += apart) times.push(formatHour(h));
    return `Every day at ${new Intl.ListFormat('en').format(times)}`;
}

export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The time zones to choose from: the user's own, UTC and `current` first. */
export function timeZones(current: string): string[] {
    return [...new Set([localTimeZone(), 'UTC', current, ...Intl.supportedValuesOf('timeZone')])];
}
