import { BackupFrequency, BackupSettings } from './backup.types';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Hours between backups on one day. Weekly backups are daily ones, on Mondays only. */
const HOURS_APART: Record<Exclude<BackupFrequency, 'HOURLY'>, number> = { EVERY_6_HOURS: 6, EVERY_12_HOURS: 12, DAILY: 24, WEEKLY: 24 };

/** When backups are scheduled around `now`, in order: at least one time before it, or at it, and one after. */
function slotsAround({ frequency, hour, timeZone }: BackupSettings, now: Date): number[] {
    if (frequency === 'HOURLY') {
        const last = Math.floor(now.getTime() / HOUR) * HOUR;
        return [last, last + HOUR];
    }
    const clock = new WallClock(timeZone);
    const today = Math.floor(clock.at(now.getTime()) / DAY) * DAY;
    const slots: number[] = [];
    for (let day = today - 7 * DAY; day <= today + 7 * DAY; day += DAY) {
        if (frequency === 'WEEKLY' && new Date(day).getUTCDay() !== 1) continue;
        for (let h = hour % HOURS_APART[frequency]; h < 24; h += HOURS_APART[frequency]) slots.push(clock.instant(day + h * HOUR));
    }
    return slots;
}

/**
 * When the next scheduled backup should run, which is in the past if one was missed. Null when they are turned off.
 * @param lastScheduled when the newest scheduled backup was taken, if there is one
 */
export function nextBackupAt(settings: BackupSettings, lastScheduled: Date | null, now: Date): Date | null {
    if (!settings.enabled) return null;
    const slots = slotsAround(settings, now);
    const next = slots.findIndex((slot) => slot > now.getTime());
    const last = slots[next - 1];
    const done = lastScheduled !== null && lastScheduled.getTime() >= last;
    return new Date(done ? slots[next] : last);
}

/** What clocks show in a time zone. Such a "wall time" is written as the moment at which clocks in UTC show the same. */
class WallClock {
    private format: Intl.DateTimeFormat;

    constructor(timeZone: string) {
        this.format = new Intl.DateTimeFormat('en-US', {
            timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
        });
    }

    at(instant: number): number {
        const parts = Object.fromEntries(this.format.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
        return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    }

    /**
     * When clocks show this. The first time if they do so twice, as they are set back; and if they skip it, as they are
     * set forward, when they would have shown it: so there is always exactly one backup for each scheduled time.
     */
    instant(wall: number): number {
        const [before, after] = [wall - DAY, wall + DAY].map((near) => wall - (this.at(near) - near));
        return [before, after].find((instant) => this.at(instant) === wall) ?? before;
    }
}
