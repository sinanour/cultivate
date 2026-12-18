import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { GroupedBarChart } from '../GroupedBarChart';
import { TimeSeriesAreaChart } from '../TimeSeriesAreaChart';
import { TimeSeriesLineChart } from '../TimeSeriesLineChart';

const bars = [
  { name: 'Started', color: '#0088FE', dataKey: 'Started' },
  { name: 'Completed', color: '#00C49F', dataKey: 'Completed' },
];
const barData = [
  { name: 'Workshop', Started: 3, Completed: 1 },
  { name: 'Meeting', Started: 2, Completed: 0 },
];
const areas = [
  { name: 'Youth', color: '#0088FE', dataKey: 'count_Youth' },
  { name: 'Adults', color: '#00C49F', dataKey: 'count_Adults' },
];
const areaData = [
  { date: '2026-01', count_Youth: 1, count_Adults: 2 },
  { date: '2026-02', count_Youth: 3, count_Adults: 4 },
];

describe('GroupedBarChart', () => {
  it('draws every series it is given, without the built-in filter and legend', () => {
    const { container } = render(<GroupedBarChart data={barData} series={bars} ariaLabel="Lifecycle" />);
    const chart = createWrapper(container).findBarChart()!;
    expect(chart.findSeries()).toHaveLength(2);
    expect(chart.findLegend()).toBeNull();
    expect(chart.findDefaultFilter()).toBeNull();
    expect(container.querySelector('[aria-label="Lifecycle"]')).not.toBeNull();
  });

  it('drops series that are toggled off', () => {
    const { container, rerender } = render(<GroupedBarChart data={barData} series={bars} ariaLabel="Lifecycle" />);
    rerender(<GroupedBarChart data={barData} series={[bars[1]]} ariaLabel="Lifecycle" />);
    expect(createWrapper(container).findBarChart()!.findSeries()).toHaveLength(1);
  });
});

describe('TimeSeriesAreaChart', () => {
  it('draws one area per series', () => {
    const { container } = render(
      <TimeSeriesAreaChart data={areaData} series={areas} yTitle="Count" ariaLabel="Over time" />
    );
    expect(createWrapper(container).findAreaChart()!.findSeries()).toHaveLength(2);
  });

  it('falls back to stacked bars for a single period, where an area would be invisible', () => {
    const { container } = render(
      <TimeSeriesAreaChart data={areaData.slice(0, 1)} series={areas} yTitle="Count" ariaLabel="Over time" />
    );
    expect(createWrapper(container).findAreaChart()).toBeNull();
    expect(createWrapper(container).findBarChart()!.findSeries()).toHaveLength(2);
  });
});

describe('TimeSeriesLineChart', () => {
  const lines = [
    { name: 'Total', color: '#5F6B7A', dataKey: 'total' },
    ...areas,
  ];
  const lineData = areaData.map((row) => ({ ...row, total: 4 }));

  it('draws one independent line per series, without the built-in filter and legend', () => {
    const { container } = render(
      <TimeSeriesLineChart data={lineData} series={lines} yTitle="Count" ariaLabel="Unique over time" />
    );
    const wrapper = createWrapper(container);
    const chart = wrapper.findLineChart()!;
    expect(chart.findSeries()).toHaveLength(3);
    expect(chart.findLegend()).toBeNull();
    expect(chart.findDefaultFilter()).toBeNull();
    expect(wrapper.findAreaChart()).toBeNull();
  });

  it('drops series that are toggled off', () => {
    const { container, rerender } = render(
      <TimeSeriesLineChart data={lineData} series={lines} yTitle="Count" ariaLabel="Unique over time" />
    );
    rerender(<TimeSeriesLineChart data={lineData} series={[lines[0]]} yTitle="Count" ariaLabel="Unique over time" />);
    expect(createWrapper(container).findLineChart()!.findSeries()).toHaveLength(1);
  });

  it('falls back to grouped bars for a single period, where a line would be invisible', () => {
    const { container } = render(
      <TimeSeriesLineChart data={lineData.slice(0, 1)} series={lines} yTitle="Count" ariaLabel="Unique over time" />
    );
    const wrapper = createWrapper(container);
    expect(wrapper.findLineChart()).toBeNull();
    const bars = wrapper.findBarChart()!;
    expect(bars.findSeries()).toHaveLength(3);
  });
});
