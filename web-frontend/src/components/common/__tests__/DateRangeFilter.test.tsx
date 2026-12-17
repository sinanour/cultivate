import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DATE_RANGE_PLACEHOLDER, DateRangeFilter } from '../DateRangeFilter';
import { fromPickerValue, toPickerValue } from '../date-range-picker.utils';
import { ALL_TIME, type DateRange } from '../../../utils/date-range.utils';

/** Render the filter and open its relative ranges. */
async function openRelativeRanges(props: Partial<React.ComponentProps<typeof DateRangeFilter>> = {}) {
  const onChange = vi.fn();
  render(<DateRangeFilter value={null} onChange={onChange} {...props} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: new RegExp(DATE_RANGE_PLACEHOLDER.replace(/[()]/g, '\\$&'), 'i') }));
  return { onChange, user };
}

describe('DateRangeFilter', () => {
  it('shows today without a range', () => {
    render(<DateRangeFilter value={null} onChange={vi.fn()} />);
    expect(screen.getByText(DATE_RANGE_PLACEHOLDER)).toBeTruthy();
  });

  it('shows all time when it is chosen', () => {
    render(<DateRangeFilter value={ALL_TIME} onChange={vi.fn()} />);
    expect(screen.getByText('All time')).toBeTruthy();
  });

  it('offers all time among the relative ranges', async () => {
    const { onChange, user } = await openRelativeRanges();
    await user.click(screen.getByRole('radio', { name: 'All time' }));
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onChange).toHaveBeenCalledWith(ALL_TIME);
  });

  it('does not offer all time where the page cannot show it', async () => {
    await openRelativeRanges({ allowAllTime: false });
    expect(screen.getByRole('radio', { name: 'Last 30 days' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'All time' })).toBeNull();
  });

  it.each<[string, DateRange | null]>([
    ['today', null],
    ['all time', ALL_TIME],
    ['a preset relative range', { type: 'relative', amount: 90, unit: 'day' }],
    ['a custom relative range', { type: 'relative', amount: 3, unit: 'week' }],
    ['an absolute range', { type: 'absolute', startDate: '2024-01-01', endDate: '2024-12-31' }],
  ])('keeps %s through the picker', (_name, range) => {
    expect(fromPickerValue(toPickerValue(range))).toEqual(range);
  });

  it('selects the preset of a relative range, not the custom range', () => {
    expect(toPickerValue({ type: 'relative', amount: 30, unit: 'day' })).toMatchObject({ key: 'previous-30-days' });
    expect(toPickerValue({ type: 'relative', amount: 3, unit: 'week' })).toMatchObject({ key: undefined });
  });
});
