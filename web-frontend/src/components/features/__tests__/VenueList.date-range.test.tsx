import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { VenueList } from '../VenueList';
import { VenueService } from '../../../services/api/venue.service';
import type { Venue } from '../../../types';

vi.mock('../../../services/api/venue.service');
vi.mock('../../../hooks/usePermissions', () => ({
    usePermissions: () => ({ canCreate: () => true, canEdit: () => true, canDelete: () => true }),
}));
vi.mock('../../../hooks/useAuth', () => ({
    useAuth: () => ({ user: { id: 'user-1', email: 'test@example.com', role: 'ADMINISTRATOR' } }),
}));
vi.mock('../../../hooks/useNotification', () => ({
    useNotification: () => ({ showNotification: vi.fn() }),
}));
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
    useGlobalGeographicFilter: () => ({ selectedGeographicAreaId: 'area-1' }),
}));

const venue = {
    id: 'venue-1',
    name: 'Community Center',
    address: '1 Main St',
    geographicAreaId: 'area-1',
    version: 1,
} as Venue;

describe('VenueList date range', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'], now: new Date('2025-06-15T12:00:00Z') });
        vi.clearAllMocks();
        serve([venue]);
    });
    afterEach(() => {
        vi.useRealTimers();
        window.history.pushState({}, '', '/');
    });

    function serve(data: Venue[], totalPages = 1) {
        vi.mocked(VenueService.getVenuesFlexible).mockResolvedValue({
            data,
            pagination: { page: 1, limit: 100, total: data.length, totalPages },
        });
    }

    /** Shows the list at an address, and waits for its first request. */
    async function show(search = '') {
        window.history.pushState({}, '', `/venues${search}`);
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <BrowserRouter>
                    <VenueList />
                </BrowserRouter>
            </QueryClientProvider>
        );
        await waitFor(() => expect(VenueService.getVenuesFlexible).toHaveBeenCalled());
        return userEvent.setup();
    }

    const requests = () => vi.mocked(VenueService.getVenuesFlexible).mock.calls.map(([options]) => options);
    const lastRequest = () => requests().at(-1)!;

    async function chooseRange(user: ReturnType<typeof userEvent.setup>, shown: RegExp, option: string) {
        await user.click(screen.getByRole('button', { name: shown }));
        await user.click(screen.getByRole('radio', { name: option }));
        await user.click(screen.getByRole('button', { name: 'Apply' }));
    }

    it('lists the venues in use today by default, and says so', async () => {
        await show();
        expect(await screen.findByText('Community Center')).toBeInTheDocument();
        expect(screen.getByText('Today (current snapshot)')).toBeInTheDocument();
        expect(requests()).toEqual([
            expect.objectContaining({ geographicAreaId: 'area-1', filter: { activeFrom: '2025-06-15', activeUntil: '2025-06-15' } }),
        ]);
        expect(window.location.search).toBe('');
    });

    it.each([
        ['an absolute range', '?filter_startDate=2024-01-01&filter_endDate=2024-12-31', { activeFrom: '2024-01-01', activeUntil: '2024-12-31' }],
        ['a relative range', '?filter_relativePeriod=-30d', { activeFrom: '2025-05-16', activeUntil: '2025-06-15' }],
        ['all time', '?filter_dateRange=all', undefined],
        [
            'a range along with a column filter',
            '?filter_startDate=2024-01-01&filter_endDate=2024-12-31&filter_name=Hall',
            { name: { eq: ['Hall'] }, activeFrom: '2024-01-01', activeUntil: '2024-12-31' },
        ],
        ['all time along with a column filter', '?filter_dateRange=all&filter_name=Hall', { name: { eq: ['Hall'] } }],
    ])('restores %s from the address, without asking for today first', async (_name, search, filter) => {
        await show(search);
        expect(requests()).toHaveLength(1);
        expect(lastRequest().filter).toEqual(filter);
    });

    it('lists all venues once all time is chosen, and keeps it in the address', async () => {
        const user = await show();
        await chooseRange(user, /today \(current snapshot\)/i, 'All time');
        await waitFor(() => expect(requests()).toHaveLength(2));
        expect(lastRequest().filter).toBeUndefined();
        expect(window.location.search).toBe('?filter_dateRange=all');
    });

    it('goes back to today when the range is cleared', async () => {
        const user = await show('?filter_dateRange=all');
        await user.click(screen.getByRole('button', { name: /all time/i }));
        await user.click(screen.getByRole('button', { name: 'Clear' }));
        await waitFor(() => expect(lastRequest().filter).toEqual({ activeFrom: '2025-06-15', activeUntil: '2025-06-15' }));
        expect(window.location.search).toBe('');
    });

    it('returns to the first page and clears the selection when the range changes', async () => {
        serve([venue], 3);
        const user = await show();
        await screen.findByText('Community Center');
        await user.click(screen.getByRole('button', { name: 'Page 2' }));
        await waitFor(() => expect(lastRequest().page).toBe(2));
        const table = createWrapper().findTable()!;
        await user.click(table.findRowSelectionArea(1)!.find('input')!.getElement());
        expect(table.findSelectedRows()).toHaveLength(1);

        await chooseRange(user, /today \(current snapshot\)/i, 'All time');
        await waitFor(() => expect(lastRequest()).toMatchObject({ page: 1, filter: undefined }));
        await waitFor(() => expect(table.findSelectedRows()).toHaveLength(0));
    });

    it('exports all venues of the area, whatever the range', async () => {
        const user = await show();
        await user.click(await screen.findByRole('button', { name: /export/i }));
        expect(VenueService.exportVenues).toHaveBeenCalledExactlyOnceWith('area-1');
    });

    it('tells an empty list that is limited to a period from one that is not', async () => {
        serve([]);
        const user = await show();
        expect(await screen.findByText('No venues match your filters.')).toBeInTheDocument();
        const createButtons = () => screen.getAllByRole('button', { name: /create venue/i }).length;
        expect(createButtons()).toBe(1);

        await chooseRange(user, /today \(current snapshot\)/i, 'All time');
        expect(await screen.findByText('No venues to display.')).toBeInTheDocument();
        expect(createButtons()).toBe(2);
    });
});
