import type { AreaChartProps } from '@cloudscape-design/components/area-chart';
import type { PieChartProps } from '@cloudscape-design/components/pie-chart';

// CloudScape charts only ship default strings through I18nProvider, which the app doesn't use.

export const CARTESIAN_CHART_I18N = {
  chartAriaRoleDescription: 'chart',
  xAxisAriaRoleDescription: 'x axis',
  yAxisAriaRoleDescription: 'y axis',
  detailPopoverDismissAriaLabel: 'Dismiss',
};

export const AREA_CHART_I18N: AreaChartProps<string>['i18nStrings'] = {
  ...CARTESIAN_CHART_I18N,
  detailTotalLabel: 'Total',
};

export const PIE_CHART_I18N: PieChartProps.I18nStrings = {
  detailsValue: 'Count',
  detailsPercentage: 'Percentage',
  chartAriaRoleDescription: 'pie chart',
  segmentAriaRoleDescription: 'segment',
  detailPopoverDismissAriaLabel: 'Dismiss',
};
