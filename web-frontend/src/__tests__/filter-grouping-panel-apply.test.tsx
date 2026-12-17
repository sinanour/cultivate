import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import {
    FilterGroupingPanel,
    type FilterGroupingPanelProps,
    type FilterGroupingState,
    type FilterPropertyWithLoader,
} from '../components/common/FilterGroupingPanel';
import { ALL_TIME } from '../utils/date-range.utils';

vi.mock('../hooks/useMediaQuery', () => ({
    useMediaQuery: () => false,
}));

describe('FilterGroupingPanel - applying changes', () => {
    const properties: FilterPropertyWithLoader[] = [
        {
            key: 'email',
            propertyLabel: 'Email',
            groupValuesLabel: 'Email values',
            operators: ['=', ':'],
            loadItems: vi.fn().mockResolvedValue([]),
        },
    ];
    const dimensions = [
        { value: 'type', label: 'Activity Type' },
        { value: 'category', label: 'Activity Category' },
    ];
    let onChange: ReturnType<typeof vi.fn>;
    let onApply: ReturnType<typeof vi.fn>;
    let onResolved: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        onChange = vi.fn();
        onApply = vi.fn();
        onResolved = vi.fn();
    });

    const panel = (props: Partial<FilterGroupingPanelProps> = {}) => (
        <BrowserRouter>
            <FilterGroupingPanel
                filterProperties={properties}
                includeDateRange={false}
                onChange={onChange}
                onApply={onApply}
                onInitialResolutionComplete={onResolved}
                {...props}
            />
        </BrowserRouter>
    );

    const renderPanel = async (search: string, props: Partial<FilterGroupingPanelProps> = {}) => {
        window.history.pushState({}, '', search);
        const result = render(panel(props));
        await waitFor(() => expect(onResolved).toHaveBeenCalled());
        onChange.mockClear();
        onApply.mockClear();
        return result;
    };

    const lastChange = () => onChange.mock.calls[onChange.mock.calls.length - 1][0] as FilterGroupingState;
    const params = () => Object.fromEntries(new URL(window.location.href).searchParams);

    /** Type text in the filter input and choose it with Enter, which makes it a token. */
    const addToken = async (text: string) => {
        const user = userEvent.setup();
        const input = screen.getByRole('combobox', { name: /filter data/i });
        await user.click(input);
        await user.keyboard(text);
        // Once the suggestions have loaded, the typed text is the option Enter chooses
        await screen.findByText(new RegExp(`use: "${text}"`, 'i'));
        // Cloudscape reads the key code, which user-event leaves out
        fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
    };

    it('has no buttons of its own to apply or clear the filters', async () => {
        await renderPanel('?');
        expect(screen.queryByRole('button', { name: /^update$/i })).toBeNull();
        expect(screen.queryByRole('button', { name: /clear all/i })).toBeNull();
    });

    it('reports what it shows when it first shows', async () => {
        window.history.pushState({}, '', '?filter_email=a%40x.org');
        render(panel());
        expect(onChange).toHaveBeenCalledWith(
            expect.objectContaining({
                filterTokens: { operation: 'and', tokens: [{ propertyKey: 'email', operator: '=', value: 'a@x.org' }] },
            })
        );
        await waitFor(() => expect(onResolved).toHaveBeenCalled());
    });

    it('does not report again when the parent passes another callback', async () => {
        const { rerender } = await renderPanel('?');
        const other = vi.fn();
        rerender(panel({ onChange: other }));
        expect(other).not.toHaveBeenCalled();
        expect(onChange).not.toHaveBeenCalled();
    });

    describe('applied immediately (the default)', () => {
        it('applies a filter as soon as it is added', async () => {
            await renderPanel('?other=kept');
            await addToken('ann');

            await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
            expect(lastChange().filterTokens.tokens).toEqual([expect.objectContaining({ operator: ':', value: 'ann' })]);
            expect(params()).toEqual({ other: 'kept', filter_search: 'ann' });
            expect(onApply).toHaveBeenCalledTimes(1);
        });

        it('applies the removal of one of several filters', async () => {
            await renderPanel('?filter_email.contains=ann&filter_email=b%40x.org');

            await userEvent.setup().click(screen.getAllByRole('button', { name: /remove token/i })[0]);

            await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
            expect(lastChange().filterTokens.tokens).toHaveLength(1);
            expect(Object.keys(params())).toHaveLength(1);
        });

        it('applies the filters at once when they are cleared', async () => {
            await renderPanel('?filter_email.contains=ann&filter_email=b%40x.org');

            await userEvent.setup().click(screen.getByRole('button', { name: /clear filters/i }));

            await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
            expect(lastChange().filterTokens.tokens).toEqual([]);
            expect(new URL(window.location.href).search).toBe('');
        });

        it('applies a change of grouping', async () => {
            await renderPanel('?', { groupingMode: 'exclusive', groupingDimensions: dimensions });

            await userEvent.setup().click(screen.getByRole('button', { name: /activity category/i }));

            await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
            expect(lastChange().grouping).toBe('category');
            expect(params()).toEqual({ filter_groupBy: 'category' });
        });
    });

    describe('applied by the parent', () => {
        it('reports changes without applying them until the parent does', async () => {
            let trigger: (() => void) | undefined;
            await renderPanel('?', { applyMode: 'manual', onRegisterTrigger: (registered) => (trigger = registered) });
            await addToken('ann');

            await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
            expect(lastChange().filterTokens.tokens).toEqual([expect.objectContaining({ value: 'ann' })]);
            expect(onApply).not.toHaveBeenCalled();
            expect(new URL(window.location.href).search).toBe('');

            act(() => trigger!());

            expect(onApply).toHaveBeenCalledWith(lastChange());
            expect(params()).toEqual({ filter_search: 'ann' });
        });
    });

    describe('date range', () => {
        it('shows today without a date range, and writes none to the URL', async () => {
            window.history.pushState({}, '', '?');
            render(panel({ includeDateRange: true }));
            expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ dateRange: null }));
            expect(screen.getByText('Today (current snapshot)')).toBeTruthy();
            await waitFor(() => expect(onResolved).toHaveBeenCalled());
        });

        it('applies all time when it is chosen, and keeps it in the URL', async () => {
            await renderPanel('?', { includeDateRange: true });
            const user = userEvent.setup();

            await user.click(screen.getByRole('button', { name: /today \(current snapshot\)/i }));
            await user.click(screen.getByRole('radio', { name: 'All time' }));
            await user.click(screen.getByRole('button', { name: 'Apply' }));

            await waitFor(() => expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ dateRange: ALL_TIME })));
            expect(params()).toEqual({ filter_dateRange: 'all' });
        });

        it('restores all time from the URL', async () => {
            window.history.pushState({}, '', '?filter_dateRange=all');
            render(panel({ includeDateRange: true }));
            expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ dateRange: ALL_TIME }));
            expect(screen.getByText('All time')).toBeTruthy();
            await waitFor(() => expect(onResolved).toHaveBeenCalled());
        });

        it('shows today where all time is not offered', async () => {
            window.history.pushState({}, '', '?filter_dateRange=all');
            render(panel({ includeDateRange: true, allowAllTime: false }));
            expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ dateRange: null }));
            await waitFor(() => expect(onResolved).toHaveBeenCalled());
        });
    });
});
