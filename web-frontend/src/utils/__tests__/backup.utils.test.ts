import { describe, expect, it } from 'vitest';
import { backupTimes, formatBytes, localTimeZone, timeZones } from '../backup.utils';
import { formatDateTime } from '../date.utils';

describe('formatBytes', () => {
  it.each([[0, '0 B'], [1023, '1023 B'], [1024, '1.0 KB'], [1536000, '1.5 MB'], [200 * 1024 ** 2, '200 MB'], [5 * 1024 ** 5, '5120 TB']])('%d is %s', (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});

describe('backupTimes', () => {
  it.each([
    ['EVERY_6_HOURS', 14, 'Every day at 02:00, 08:00, 14:00, and 20:00'],
    ['EVERY_12_HOURS', 15, 'Every day at 03:00 and 15:00'],
    ['DAILY', 22, 'Every day at 22:00'],
    ['WEEKLY', 5, 'Mondays at 05:00'],
    ['HOURLY', 5, 'Every hour, on the hour'],
  ] as const)('%s from %d', (frequency, hour, text) => {
    expect(backupTimes(frequency, hour)).toBe(text);
  });
});

describe('timeZones', () => {
  it('offers the likely ones first, and each once', () => {
    const zones = timeZones('Asia/Tokyo');
    expect(zones[0]).toBe(localTimeZone());
    expect(zones.slice(0, 3)).toContain('UTC');
    expect(zones.slice(0, 3)).toContain('Asia/Tokyo');
    expect(new Set(zones).size).toBe(zones.length);
    expect(zones.length).toBeGreaterThan(100);
  });
});

describe('formatDateTime', () => {
  it('uses the local time zone', () => {
    expect(formatDateTime(new Date(2026, 0, 2, 3, 4).toISOString())).toBe('2026-01-02 03:04');
  });
});
