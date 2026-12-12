import AreaChart from '@cloudscape-design/components/area-chart';
import BarChart from '@cloudscape-design/components/bar-chart';
import type { LegendItem } from './InteractiveLegend';
import { AREA_CHART_I18N, CARTESIAN_CHART_I18N } from '../../utils/chart.constants';

interface TimeSeriesAreaChartProps {
  /** One entry per period; each series value is read from the series' `dataKey` (or `name`). */
  data: ReadonlyArray<{ date: string }>;
  /** Series to stack. Pass only the visible ones; toggling is handled by InteractiveLegend. */
  series: LegendItem[];
  yTitle: string;
  ariaLabel: string;
  height?: number;
  yTickFormatter?: (value: number) => string;
  valueFormatter?: (value: number) => string;
}

export function TimeSeriesAreaChart({
  data,
  series,
  yTitle,
  ariaLabel,
  height = 300,
  yTickFormatter,
  valueFormatter,
}: TimeSeriesAreaChartProps) {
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
  };

  // An area needs at least two points to be visible, so draw a single period as a stacked bar.
  if (data.length === 1) {
    return (
      <BarChart<string>
        {...commonProps}
        series={chartSeries.map((s) => ({ ...s, type: 'bar' as const }))}
        stackedBars
        i18nStrings={CARTESIAN_CHART_I18N}
      />
    );
  }

  return (
    <AreaChart<string>
      {...commonProps}
      series={chartSeries.map((s) => ({ ...s, type: 'area' as const }))}
      detailTotalFormatter={valueFormatter}
      i18nStrings={AREA_CHART_I18N}
    />
  );
}
