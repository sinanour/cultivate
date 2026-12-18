import type { GrowthMetrics, GrowthPeriodData } from '../types';

export type GrowthMetricKey = 'uniqueParticipants' | 'uniqueActivities' | 'totalParticipation';

const METRIC_KEYS: GrowthMetricKey[] = ['uniqueParticipants', 'uniqueActivities', 'totalParticipation'];

/** One chart row per period: the totals under their own metric keys, and each group under `${metric}_${group}`. */
export type GrowthChartRow = { date: string } & Record<string, number | string>;

export function groupDataKey(metric: GrowthMetricKey, groupName: string): string {
  return `${metric}_${groupName}`;
}

/**
 * Merges the totals and the grouped series into one row per period, so every chart can read any series by its key.
 * Periods missing from a series count as zero.
 */
export function buildGrowthChartData(metrics: GrowthMetrics | undefined, groupNames: string[]): GrowthChartRow[] {
  if (!metrics) return [];

  const timeSeries = metrics.timeSeries ?? [];
  const grouped = metrics.groupedTimeSeries ?? {};

  const dates = new Set<string>(timeSeries.map((item) => item.date));
  groupNames.forEach((name) => grouped[name]?.forEach((item) => dates.add(item.date)));

  const totalsByDate = new Map(timeSeries.map((item) => [item.date, item]));
  const groupsByDate = new Map(
    groupNames.map((name) => [name, new Map((grouped[name] ?? []).map((item) => [item.date, item]))])
  );

  return Array.from(dates)
    .sort()
    .map((date) => {
      const row: GrowthChartRow = { date };
      const totals = totalsByDate.get(date);
      METRIC_KEYS.forEach((metric) => {
        row[metric] = totals?.[metric] ?? 0;
      });
      groupNames.forEach((name) => {
        const item = groupsByDate.get(name)?.get(date);
        METRIC_KEYS.forEach((metric) => {
          row[groupDataKey(metric, name)] = item?.[metric] ?? 0;
        });
      });
      return row;
    });
}

/** Change in each total from the first period to the last; zero when there are fewer than two periods. */
export function calculateGrowthDeltas(timeSeries: GrowthPeriodData[] | undefined): Record<GrowthMetricKey, number> {
  const deltas: Record<GrowthMetricKey, number> = { uniqueParticipants: 0, uniqueActivities: 0, totalParticipation: 0 };
  if (!timeSeries || timeSeries.length < 2) return deltas;

  const first = timeSeries[0];
  const last = timeSeries[timeSeries.length - 1];
  METRIC_KEYS.forEach((metric) => {
    deltas[metric] = last[metric] - first[metric];
  });
  return deltas;
}
