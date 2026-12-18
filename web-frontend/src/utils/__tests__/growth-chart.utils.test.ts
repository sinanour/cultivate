import { describe, it, expect } from 'vitest';
import { buildGrowthChartData, calculateGrowthDeltas, groupDataKey } from '../growth-chart.utils';
import type { GrowthMetrics } from '../../types';

const point = (date: string, uniqueActivities: number, uniqueParticipants: number, totalParticipation: number) => ({
  date,
  uniqueActivities,
  uniqueParticipants,
  totalParticipation,
});

describe('groupDataKey', () => {
  it('prefixes the group name with the metric', () => {
    expect(groupDataKey('uniqueActivities', 'Youth')).toBe('uniqueActivities_Youth');
  });
});

describe('buildGrowthChartData', () => {
  it('returns no rows without metrics', () => {
    expect(buildGrowthChartData(undefined, [])).toEqual([]);
  });

  it('keeps the totals under their own keys when there is no breakdown', () => {
    const metrics: GrowthMetrics = { timeSeries: [point('2025-01', 2, 5, 7), point('2025-02', 3, 6, 9)] };

    expect(buildGrowthChartData(metrics, [])).toEqual([
      { date: '2025-01', uniqueActivities: 2, uniqueParticipants: 5, totalParticipation: 7 },
      { date: '2025-02', uniqueActivities: 3, uniqueParticipants: 6, totalParticipation: 9 },
    ]);
  });

  it('puts the totals and every group in one row per period, without deriving the total from the groups', () => {
    // One activity serves both cohorts, so the cohorts add up to more than the total
    const metrics: GrowthMetrics = {
      timeSeries: [point('2025-01', 1, 4, 4)],
      groupedTimeSeries: {
        Youth: [point('2025-01', 1, 1, 1)],
        'Junior Youth': [point('2025-01', 1, 3, 3)],
      },
    };

    const [row] = buildGrowthChartData(metrics, ['Junior Youth', 'Youth']);

    expect(row.uniqueActivities).toBe(1);
    expect(row.uniqueParticipants).toBe(4);
    expect(row.totalParticipation).toBe(4);
    expect(row.uniqueActivities_Youth).toBe(1);
    expect(row['uniqueActivities_Junior Youth']).toBe(1);
    expect(row['uniqueParticipants_Junior Youth']).toBe(3);
    expect(row.totalParticipation_Youth).toBe(1);
  });

  it('sorts periods and fills a period missing from a series with zero', () => {
    const metrics: GrowthMetrics = {
      timeSeries: [point('2025-02', 2, 2, 2), point('2025-01', 1, 1, 1)],
      groupedTimeSeries: {
        A: [point('2025-01', 1, 1, 1)],
        B: [point('2025-03', 5, 5, 5)],
      },
    };

    const rows = buildGrowthChartData(metrics, ['A', 'B']);

    expect(rows.map((r) => r.date)).toEqual(['2025-01', '2025-02', '2025-03']);
    expect(rows.map((r) => r.uniqueActivities_A)).toEqual([1, 0, 0]);
    expect(rows.map((r) => r.uniqueActivities_B)).toEqual([0, 0, 5]);
    // A period only a group has still gets a zero total rather than none
    expect(rows[2].uniqueActivities).toBe(0);
  });

  it('only includes the groups it is asked for', () => {
    const metrics: GrowthMetrics = {
      timeSeries: [point('2025-01', 1, 1, 1)],
      groupedTimeSeries: { A: [point('2025-01', 1, 1, 1)] },
    };

    expect(buildGrowthChartData(metrics, [])[0]).not.toHaveProperty('uniqueActivities_A');
  });

  it('tolerates a response without a time series', () => {
    const metrics = { groupedTimeSeries: { A: [point('2025-01', 1, 1, 1)] } } as unknown as GrowthMetrics;

    expect(buildGrowthChartData(metrics, ['A'])).toEqual([
      {
        date: '2025-01',
        uniqueActivities: 0,
        uniqueParticipants: 0,
        totalParticipation: 0,
        uniqueActivities_A: 1,
        uniqueParticipants_A: 1,
        totalParticipation_A: 1,
      },
    ]);
  });
});

describe('calculateGrowthDeltas', () => {
  it('is zero with fewer than two periods', () => {
    const zero = { uniqueActivities: 0, uniqueParticipants: 0, totalParticipation: 0 };
    expect(calculateGrowthDeltas(undefined)).toEqual(zero);
    expect(calculateGrowthDeltas([point('2025-01', 4, 4, 4)])).toEqual(zero);
  });

  it('is the change from the first period to the last', () => {
    const deltas = calculateGrowthDeltas([point('2025-01', 4, 10, 20), point('2025-02', 9, 9, 9), point('2025-03', 6, 7, 25)]);
    expect(deltas).toEqual({ uniqueActivities: 2, uniqueParticipants: -3, totalParticipation: 5 });
  });
});
