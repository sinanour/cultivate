import { describe, it, expect, vi, beforeEach } from 'vitest';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { ActivityList } from '../ActivityList';
import { ParticipantList } from '../ParticipantList';
import { VenueList } from '../VenueList';
import { ActivityService } from '../../../services/api/activity.service';
import { ParticipantService } from '../../../services/api/participant.service';
import { VenueService } from '../../../services/api/venue.service';

vi.mock('../VenueLocationPopover', () => ({ VenueLocationPopover: ({ children }: any) => children }));
vi.mock('../../../services/api/activity.service');
vi.mock('../../../services/api/participant.service');
vi.mock('../../../services/api/venue.service');
vi.mock('../../../hooks/usePermissions', () => ({
    usePermissions: () => ({ canCreate: () => true, canEdit: () => true, canDelete: () => true }),
}));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', role: 'EDITOR' } }) }));
vi.mock('../../../hooks/useNotification', () => ({ useNotification: () => ({ showNotification: vi.fn() }) }));
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
    useGlobalGeographicFilter: () => ({ selectedGeographicAreaId: null }),
}));

const rows = ['First', 'Second'].map((name, i) => ({
    id: String(i), name, address: '1 St', activityTypeId: 't', startDate: '2024-01-01', status: 'ACTIVE', currentVenue: null,
    version: 1, createdAt: '2024-01-01', updatedAt: '2024-01-01',
}));
const venueColumns = { Location: 'venueLocation', 'Geographic Area': 'venueGeographicArea', 'Venue Type': 'venueType' };

describe.each([
    ['VenueList', VenueList, () => VenueService.getVenuesFlexible, 'Name', 'ascending', {
        Name: 'name', Address: 'address', Location: 'location', 'Geographic Area': 'geographicArea', 'Venue Type': 'venueType',
    }],
    ['ParticipantList', ParticipantList, () => ParticipantService.getParticipantsFlexible, 'Name', 'ascending', {
        Name: 'name', 'Age Cohort': 'ageCohort', Populations: 'populations', Email: 'email', Phone: 'phone',
        Home: 'venueName', 'Home Address': 'venueAddress', ...venueColumns,
    }],
    ['ActivityList', ActivityList, () => ActivityService.getActivitiesFlexible, 'Start date', 'descending', {
        Name: 'name', Type: 'type', 'Start date': 'startDate', 'End date': 'endDate', Status: 'status',
        'Last Updated': 'updatedAt',
        'Venue Name': 'venueName', 'Venue Address': 'venueAddress', ...venueColumns,
    }],
])('%s sorting', (_name, List, service, defaultColumn, defaultDirection, columns) => {
    const fetchList = () => vi.mocked(service()) as ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.clearAllMocks();
        fetchList().mockResolvedValue({ data: rows, pagination: { page: 1, limit: 100, total: 300, totalPages: 3 } });
    });

    const show = async () => {
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <BrowserRouter><List /></BrowserRouter>
            </QueryClientProvider>,
        );
        await screen.findByText('First');
        const table = createWrapper().findTable()!;
        const headers = () => table.findColumnHeaders().map((h) => h.getElement());
        const title = (header: HTMLElement) => header.textContent!.trim();
        return {
            table,
            header: (text: string) => headers().find((h) => title(h) === text)!,
            sortable: () => headers().flatMap((h, i) => (table.findColumnSortingArea(i + 1) ? [title(h)] : [])),
            sortBy: (text: string) =>
                act(() => table.findColumnSortingArea(headers().findIndex((h) => title(h) === text) + 1)!.click()),
        };
    };
    const lastRequest = () => fetchList().mock.lastCall![0];

    it('can sort by every column with data', async () => {
        const { sortable, sortBy } = await show();
        expect(sortable()).toEqual(Object.keys(columns));
        for (const [text, by] of Object.entries(columns).filter(([t]) => t !== defaultColumn)) {
            sortBy(text);
            await waitFor(() => expect(lastRequest()).toMatchObject({ page: 1, sort: { by, order: 'asc' } }));
            sortBy(text);
            await waitFor(() => expect(lastRequest()).toMatchObject({ page: 1, sort: { by, order: 'desc' } }));
        }
    });

    it('shows the default order without requesting it, and reverses it on the first click', async () => {
        const { header, sortBy } = await show();
        expect(lastRequest().sort).toBeUndefined();
        expect(header(defaultColumn)).toHaveAttribute('aria-sort', defaultDirection);
        sortBy(defaultColumn);
        const order = defaultDirection === 'ascending' ? 'desc' : 'asc';
        await waitFor(() => expect(lastRequest().sort).toEqual({ by: (columns as Record<string, string>)[defaultColumn], order }));
    });

    it('returns to the first page and clears the selection, and keeps the sort on other pages', async () => {
        const { table, sortBy } = await show();
        act(() => table.findPagination()!.findPageNumberByIndex(3)!.click());
        await waitFor(() => expect(lastRequest()).toMatchObject({ page: 3 }));
        act(() => table.findRowSelectionArea(1)!.click());
        expect(table.findSelectedRows()).toHaveLength(1);

        const requests = fetchList().mock.calls.length;
        sortBy('Venue Type');
        await waitFor(() => expect(lastRequest()).toMatchObject({ page: 1, sort: { by: 'venueType', order: 'asc' } }));
        expect(fetchList().mock.calls).toHaveLength(requests + 1); // not once more for the old page
        expect(table.findSelectedRows()).toHaveLength(0);

        act(() => table.findPagination()!.findPageNumberByIndex(2)!.click());
        await waitFor(() => expect(lastRequest()).toMatchObject({ page: 2, sort: { by: 'venueType', order: 'asc' } }));
    });
});
