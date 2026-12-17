import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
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
    let onChange: ReturnType<typeof vi.fn>;
    let onResolved: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        onChange = vi.fn();
        onResolved = vi.fn();
    });

    const renderPanel = () =>
        render(
            <BrowserRouter>
                <FilterGroupingPanel
                    filterProperties={properties}
                    includeDateRange={false}
                    onChange={onChange}
                    onInitialResolutionComplete={onResolved}
                />
            </BrowserRouter>
        );

    it('reads the operator of each token from its parameter, and "=" from the parameter without one', async () => {
        window.history.pushState({}, '', '?filter_email=a%40x.org&filter_email.notContains=gmail,yahoo&filter_email.bogus=z');
        renderPanel();
        await waitFor(() => expect(onResolved).toHaveBeenCalled());

        const state = onChange.mock.calls[0][0] as FilterGroupingState;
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

        const state = onChange.mock.calls[0][0] as FilterGroupingState;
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
                    onChange={onChange}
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
});
