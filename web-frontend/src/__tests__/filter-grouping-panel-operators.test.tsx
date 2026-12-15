import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import {
    FilterGroupingPanel,
    type FilterGroupingControls,
    type FilterGroupingState,
    type FilterPropertyWithLoader,
} from '../components/common/FilterGroupingPanel';

vi.mock('../hooks/useMediaQuery', () => ({
    useMediaQuery: () => false,
}));

describe('FilterGroupingPanel - operators in the URL', () => {
    const properties: FilterPropertyWithLoader[] = [
        {
            key: 'email',
            propertyLabel: 'Email',
            groupValuesLabel: 'Email values',
            operators: ['=', '!=', ':', '!:', '^', '!^'],
            loadItems: vi.fn().mockResolvedValue([]),
        },
    ];
    let onUpdate: ReturnType<typeof vi.fn>;
    let onResolved: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        onUpdate = vi.fn();
        onResolved = vi.fn();
    });

    const renderPanel = () =>
        render(
            <BrowserRouter>
                <FilterGroupingPanel
                    filterProperties={properties}
                    includeDateRange={false}
                    onUpdate={onUpdate}
                    onInitialResolutionComplete={onResolved}
                />
            </BrowserRouter>
        );

    it('reads the operator of each token from its parameter, and "=" from the parameter without one', async () => {
        window.history.pushState({}, '', '?filter_email=a%40x.org&filter_email.notContains=gmail,yahoo&filter_email.bogus=z');
        renderPanel();
        await waitFor(() => expect(onResolved).toHaveBeenCalled());

        const state = onUpdate.mock.calls[0][0] as FilterGroupingState;
        expect(state.filterTokens.tokens).toEqual([
            { propertyKey: 'email', operator: '=', value: 'a@x.org' },
            { propertyKey: 'email', operator: '!:', value: 'gmail' },
            { propertyKey: 'email', operator: '!:', value: 'yahoo' },
        ]);
    });

    it('reads text typed without choosing a property', async () => {
        window.history.pushState({}, '', '?filter_search=ann&filter_search.notContains=smith');
        renderPanel();
        await waitFor(() => expect(onResolved).toHaveBeenCalled());

        const state = onUpdate.mock.calls[0][0] as FilterGroupingState;
        expect(state.filterTokens.tokens).toEqual([
            { operator: ':', value: 'ann' },
            { operator: '!:', value: 'smith' },
        ]);
    });

    it('writes the operator of each token to the URL', async () => {
        window.history.pushState({}, '', '?other=kept');
        let controls: FilterGroupingControls | undefined;
        render(
            <BrowserRouter>
                <FilterGroupingPanel
                    filterProperties={properties}
                    includeDateRange={false}
                    onUpdate={onUpdate}
                    onRegisterControls={(registered) => (controls = registered)}
                />
            </BrowserRouter>
        );
        await waitFor(() => expect(controls).toBeDefined());

        act(() =>
            controls!.apply({
                dateRange: null,
                grouping: null,
                filterTokens: {
                    operation: 'and',
                    tokens: [
                        { propertyKey: 'email', operator: '=', value: 'a@x.org' },
                        { propertyKey: 'email', operator: '^', value: 'ann' },
                        { propertyKey: 'email', operator: '!:', value: 'gmail' },
                        { propertyKey: 'email', operator: '!:', value: 'yahoo, inc' },
                        { operator: ':', value: 'ann' },
                        { operator: '!:', value: 'smith' },
                    ],
                },
            })
        );

        const params = new URL(window.location.href).searchParams;
        expect(Object.fromEntries(params)).toEqual({
            other: 'kept',
            filter_email: 'a@x.org',
            'filter_email.startsWith': 'ann',
            'filter_email.notContains': 'gmail,yahoo\\, inc',
            filter_search: 'ann',
            'filter_search.notContains': 'smith',
        });
    });

    it('applies the filters when Enter is pressed in the filter input', async () => {
        window.history.pushState({}, '', '?');
        renderPanel();
        await waitFor(() => expect(onResolved).toHaveBeenCalled());

        const user = userEvent.setup();
        const input = screen.getByRole('combobox', { name: /filter data/i });
        // Cloudscape reads the key code, which user-event leaves out
        const pressEnter = () => fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
        await user.click(input);
        await user.keyboard('ann');
        // Once the suggestions have loaded, the typed text is the option Enter chooses
        await screen.findByText(/use: "ann"/i);
        pressEnter();

        await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
        const state = onUpdate.mock.calls[0][0] as FilterGroupingState;
        expect(state.filterTokens.tokens).toEqual([expect.objectContaining({ operator: ':', value: 'ann' })]);
        expect(new URL(window.location.href).searchParams.get('filter_search')).toBe('ann');

        // Nothing changed since: Enter applies nothing more
        pressEnter();
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(onUpdate).toHaveBeenCalledTimes(1);
    });

    it('applies the filters at once when they are cleared', async () => {
        window.history.pushState({}, '', '?filter_email.contains=ann&filter_email=b%40x.org');
        renderPanel();
        await waitFor(() => expect(onResolved).toHaveBeenCalled());
        onUpdate.mockClear();

        await userEvent.setup().click(screen.getByRole('button', { name: /clear filters/i }));

        await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
        const state = onUpdate.mock.calls[0][0] as FilterGroupingState;
        expect(state.filterTokens.tokens).toEqual([]);
        expect(new URL(window.location.href).search).toBe('');
        // Nothing is left to apply
        expect(screen.getByRole('button', { name: /^update$/i })).toBeDisabled();
    });

    it('does not apply the filters when one of several is removed', async () => {
        window.history.pushState({}, '', '?filter_email.contains=ann&filter_email=b%40x.org');
        renderPanel();
        await waitFor(() => expect(onResolved).toHaveBeenCalled());
        onUpdate.mockClear();

        await userEvent.setup().click(screen.getAllByRole('button', { name: /remove token/i })[0]);

        expect(onUpdate).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: /^update$/i })).toBeEnabled();
    });
});
