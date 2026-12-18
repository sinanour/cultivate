import LineChart from '@cloudscape-design/components/line-chart';
import BarChart from '@cloudscape-design/components/bar-chart';
import type { LegendItem } from './InteractiveLegend';
import { CARTESIAN_CHART_I18N } from '../../utils/chart.constants';

interface TimeSeriesLineChartProps {
  /** One entry per period; each series value is read from the series' `dataKey` (or `name`). */
  data: ReadonlyArray<{ date: string }>;
  /** Series to draw as independent lines. Pass only the visible ones; toggling is handled by InteractiveLegend. */
  series: LegendItem[];
  yTitle: string;
  ariaLabel: string;
  height?: number;
  yTickFormatter?: (value: number) => string;
  valueFormatter?: (value: number) => string;
}

/**
 * Draws each series as its own line, without stacking. Use it for counts that are not additive across series, such as
 * unique participants or activities broken down by a dimension they can belong to more than once.
 */
export function TimeSeriesLineChart({
  data,
  series,
  yTitle,
  ariaLabel,
  height = 300,
  yTickFormatter,
  valueFormatter,
}: TimeSeriesLineChartProps) {
  const chartSeries = series.map(({ name, color, dataKey = name }) => ({
    title: name,
    color,
    valueFormatter,
    data: data.map((item) => ({
      x: item.date,
      y: Number((item as Record<string, unknown>)[dataKey] ?? 0),
    })),
  }));

  const commonProps = {
    xScaleType: 'categorical' as const,
    yTitle,
    yTickFormatter,
    height,
    ariaLabel,
    hideFilter: true,
    hideLegend: true,
    i18nStrings: CARTESIAN_CHART_I18N,
  };

  // A line needs at least two points to be visible, so draw a single period as side-by-side bars. They are grouped,
  // not stacked, because the series are independent.
  if (data.length === 1) {
    return <BarChart<string> {...commonProps} series={chartSeries.map((s) => ({ ...s, type: 'bar' as const }))} />;
  }

  return <LineChart<string> {...commonProps} series={chartSeries.map((s) => ({ ...s, type: 'line' as const }))} />;
}
