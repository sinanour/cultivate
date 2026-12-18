import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';
import { InteractiveLegend, type LegendItem } from '../InteractiveLegend';
import { useInteractiveLegend } from '../../../hooks/useInteractiveLegend';

const series: LegendItem[] = [
  { name: 'Total', color: '#5F6B7A', dataKey: 'total', locked: true },
  { name: 'Youth', color: '#0088FE', dataKey: 'youth' },
  { name: 'Adult', color: '#00C49F', dataKey: 'adult' },
];

describe('InteractiveLegend with a locked item', () => {
  it('shows the locked item without a toggle', () => {
    render(<InteractiveLegend chartId="test" series={series} />);

    expect(screen.getByTestId('locked-legend-item')).toHaveTextContent('Total');
    expect(screen.queryByRole('button', { name: /Toggle Total/ })).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });

  it('lets every other series be hidden, since the locked one stays visible', () => {
    const onVisibilityChange = vi.fn();
    render(<InteractiveLegend chartId="test" series={series} onVisibilityChange={onVisibilityChange} />);

    fireEvent.click(screen.getByRole('button', { name: /Toggle Youth/ }));
    fireEvent.click(screen.getByRole('button', { name: /Toggle Adult/ }));

    expect(onVisibilityChange).toHaveBeenLastCalledWith({ Total: true, Youth: false, Adult: false });
  });

  it('ignores clicks on the locked item', () => {
    const onVisibilityChange = vi.fn();
    render(<InteractiveLegend chartId="test" series={series} onVisibilityChange={onVisibilityChange} />);
    const callsBefore = onVisibilityChange.mock.calls.length;

    fireEvent.click(screen.getByTestId('locked-legend-item'));

    expect(onVisibilityChange.mock.calls.length).toBe(callsBefore);
  });
});

describe('useInteractiveLegend with a locked item', () => {
  it('always returns the locked series as visible', () => {
    const { result } = renderHook(() => useInteractiveLegend('test', series));

    act(() => result.current.handleVisibilityChange({ Total: false, Youth: false, Adult: true }));

    expect(result.current.getVisibleSeries().map((s) => s.name)).toEqual(['Total', 'Adult']);
    expect(result.current.isSeriesVisible('Total')).toBe(true);
    expect(result.current.isSeriesVisible('Youth')).toBe(false);
  });
});

describe('InteractiveLegend with series added after it mounted', () => {
  it('hides a new series on its first click', () => {
    const onVisibilityChange = vi.fn();
    const { rerender } = render(
      <InteractiveLegend chartId="test" series={[series[0]]} onVisibilityChange={onVisibilityChange} />
    );

    // The groups arrive with the data, after the legend first rendered with only the total
    rerender(<InteractiveLegend chartId="test" series={series} onVisibilityChange={onVisibilityChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Youth series off' }));

    expect(screen.getByRole('button', { name: 'Toggle Youth series on' })).toHaveAttribute('aria-pressed', 'false');
    expect(onVisibilityChange).toHaveBeenLastCalledWith({ Total: true, Youth: false });
  });
});
