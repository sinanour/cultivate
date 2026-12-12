import BarChart from '@cloudscape-design/components/bar-chart';
import type { LegendItem } from './InteractiveLegend';
import { CARTESIAN_CHART_I18N } from '../../utils/chart.constants';

interface GroupedBarChartProps {
  /** One entry per category; each series value is read from the series' `dataKey` (or `name`). */
  data: ReadonlyArray<{ name: string } & Record<string, string | number>>;
  /** Series to draw. Pass only the visible ones; toggling is handled by InteractiveLegend. */
  series: LegendItem[];
  ariaLabel: string;
  height?: number;
}

export function GroupedBarChart({ data, series, ariaLabel, height = 400 }: GroupedBarChartProps) {
  return (
    <BarChart<string>
      series={series.map(({ name, color, dataKey = name }) => ({
        type: 'bar' as const,
        title: name,
        color,
        data: data.map((item) => ({ x: item.name, y: Number(item[dataKey] ?? 0) })),
      }))}
      xScaleType="categorical"
      height={height}
      ariaLabel={ariaLabel}
      i18nStrings={CARTESIAN_CHART_I18N}
      hideFilter
      hideLegend
    />
  );
}
