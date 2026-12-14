import { describe, it, expect, vi, beforeEach } from 'vitest';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { ActivityList } from '../ActivityList';
import { ParticipantList } from '../ParticipantList';
import { ActivityService } from '../../../services/api/activity.service';
import { ParticipantService } from '../../../services/api/participant.service';
import { BulkEditService } from '../../../services/api/bulk-edit.service';
import { VenueService } from '../../../services/api/venue.service';
import type { Venue } from '../../../types';

const permissions = vi.hoisted(() => ({ canEdit: true }));
const showNotification = vi.hoisted(() => vi.fn());

vi.mock('../VenueLocationPopover', () => ({ VenueLocationPopover: ({ children }: any) => children }));
vi.mock('../../../services/api/activity.service');
vi.mock('../../../services/api/participant.service');
vi.mock('../../../services/api/venue.service');
vi.mock('../../../services/api/bulk-edit.service');
vi.mock('../../../hooks/usePermissions', () => ({
    usePermissions: () => ({ canCreate: () => true, canEdit: () => permissions.canEdit, canDelete: () => true }),
}));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', role: 'EDITOR' } }) }));
vi.mock('../../../hooks/useNotification', () => ({ useNotification: () => ({ showNotification }) }));
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
    useGlobalGeographicFilter: () => ({ selectedGeographicAreaId: 'area-0' }),
}));

const venue = {
    id: 'venue-1',
    name: 'Community Center',
    address: '123 Main St',
    geographicAreaId: 'area-1',
    geographicArea: { id: 'area-1', name: 'Downtown' },
    venueType: 'PUBLIC_BUILDING',
    version: 7,
} as Venue;

const common = { version: 1, createdAt: '2024-01-01', updatedAt: '2024-01-01' };
const rowsOf = (extra: object) => [
    { id: '1', name: 'First', currentVenue: venue, ...common, ...extra },
    { id: '2', name: 'Second', currentVenue: venue, ...common, ...extra },
    { id: '3', name: 'Unplaced', currentVenue: null, ...common, ...extra },
];
const page = (data: any[]) => ({ data, pagination: { page: 1, limit: 100, total: data.length, totalPages: 1 } });

describe.each([
    ['ActivityList', ActivityList, /This activity has no venue/, 'activities', 'currentVenueId', 'Venue Name', 'Venue Address'],
    ['ParticipantList', ParticipantList, /This participant has no home address/, 'participants', 'currentHomeVenueId', 'Home', 'Home Address'],
])('%s current venue columns', (_name, List, missingReason, entity, venueField, nameHeader, addressHeader) => {
    beforeEach(() => {
        vi.clearAllMocks();
        permissions.canEdit = true;
        vi.mocked(ActivityService.getActivitiesFlexible).mockResolvedValue(
            page(rowsOf({ activityTypeId: 't', startDate: '2024-01-01', status: 'ACTIVE', isOngoing: true })),
        );
        vi.mocked(ParticipantService.getParticipantsFlexible).mockResolvedValue(page(rowsOf({})));
    });

    const show = async () => {
        const user = userEvent.setup();
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <BrowserRouter><List /></BrowserRouter>
            </QueryClientProvider>,
        );
        await screen.findByText('First');
        return user;
    };
    const row = (name: string) => screen.getByText(name).closest('tr')!;
    /** The cell of a row under the given column header. */
    const cell = (name: string, header: string) => {
        const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
        return row(name).children[headers.findIndex((h) => h?.startsWith(header))] as HTMLElement;
    };
    const editVenueAddress = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
        await user.click(within(cell('First', addressHeader)).getByRole('button'));
        const input = screen.getByDisplayValue('123 Main St');
        await user.clear(input);
        await user.type(input, `${text}{Enter}`);
    };

    it('shows the current venue, or dashes without one', async () => {
        await show();
        expect(within(row('First')).getByRole('link', { name: 'Community Center' })).toHaveAttribute('href', '/venues/venue-1');
        expect(within(row('First')).getByRole('link', { name: 'Downtown' })).toHaveAttribute('href', '/geographic-areas/area-1');
        expect(cell('First', addressHeader)).toHaveTextContent('123 Main St');
        expect(cell('First', 'Venue Type')).toHaveTextContent('Public Building');
        expect(within(row('First')).getByRole('button', { name: 'Edit location of Community Center' })).toBeInTheDocument();
        for (const header of [nameHeader, addressHeader, 'Location', 'Geographic Area', 'Venue Type']) {
            expect(cell('Unplaced', header)).toHaveTextContent('-');
        }
    });

    it('saves an edit to the venue and shows it on every row that shares it', async () => {
        vi.mocked(BulkEditService.update).mockResolvedValue({ updated: 1, items: [{ ...venue, address: '9 New St', version: 8 }] });
        const user = await show();
        // The refetch never finishes, so what shows is the merged result of the save.
        vi.mocked(ActivityService.getActivitiesFlexible).mockReturnValue(new Promise(() => {}));
        vi.mocked(ParticipantService.getParticipantsFlexible).mockReturnValue(new Promise(() => {}));

        await editVenueAddress(user, '9 New St');
        expect(BulkEditService.update).toHaveBeenCalledExactlyOnceWith('venues', ['venue-1'], { address: '9 New St' }, {
            versions: { 'venue-1': 7 },
            geographicAreaId: 'area-0',
        });
        await waitFor(() => expect(screen.getAllByText('9 New St')).toHaveLength(2));
    });

    it('keeps the cell open when saving fails', async () => {
        vi.mocked(BulkEditService.update).mockRejectedValue(new Error('Version conflict'));
        const user = await show();
        await editVenueAddress(user, '9 New St');
        await waitFor(() => expect(showNotification).toHaveBeenCalledWith('error', 'Version conflict', 'Not saved'));
        expect(screen.getByDisplayValue('9 New St')).toBeInTheDocument();
    });

    it('still saves the other columns to the record itself', async () => {
        vi.mocked(BulkEditService.update).mockResolvedValue({ updated: 1, items: [] });
        const user = await show();
        await user.click(within(cell('First', 'Name')).getByRole('button'));
        await user.type(screen.getByDisplayValue('First'), '!{Enter}');
        expect(vi.mocked(BulkEditService.update).mock.calls[0].slice(1, 3)).toEqual([['1'], { name: 'First!' }]);
    });

    it.each([addressHeader, 'Geographic Area', 'Venue Type'])('does not edit %s without a venue', async (header) => {
        const user = await show();
        await user.click(within(cell('Unplaced', header)).getByRole('button'));
        expect(within(cell('Unplaced', header)).getAllByText(missingReason).length).toBeGreaterThan(0);
        expect(within(cell('Unplaced', header)).queryByRole('textbox')).toBeNull();
    });

    describe('venue lookup', () => {
        const hall = { ...venue, id: 'venue-2', name: 'Local Hall', address: '5 Side St', venueType: 'PRIVATE_RESIDENCE' } as Venue;
        beforeEach(() => {
            vi.mocked(VenueService.getVenuesFlexible).mockResolvedValue(page([venue, hall]));
        });

        it.each([['First', 'Community Center'], ['Unplaced', '']])('sets the venue of %s and fills in its other columns', async (name, shown) => {
            const saved = { ...rowsOf({}).find((r) => r.name === name)!, currentVenue: hall, version: 2 };
            vi.mocked(BulkEditService.update).mockResolvedValue({ updated: 1, items: [saved] });
            const user = await show();
            vi.mocked(ActivityService.getActivitiesFlexible).mockReturnValue(new Promise(() => {}));
            vi.mocked(ParticipantService.getParticipantsFlexible).mockReturnValue(new Promise(() => {}));

            await user.click(within(cell(name, nameHeader)).getByRole('button'));
            const input = screen.getByRole('combobox', { name: new RegExp(nameHeader) });
            expect(input).toHaveValue(shown);
            await user.clear(input);
            await user.type(input, 'Local');
            const table = createWrapper().findTable()!;
            const lookup = createWrapper(table.findEditingCell()!.getElement()).findAutosuggest()!;
            act(() => lookup.selectSuggestionByValue('venue-2', { expandToViewport: true }));
            expect(input).toHaveValue('Local Hall');
            await user.click(table.findEditingCellSaveButton()!.getElement());

            const id = saved.id;
            expect(BulkEditService.update).toHaveBeenCalledExactlyOnceWith(entity, [id], { [venueField]: 'venue-2' }, {
                versions: { [id]: 1 },
                geographicAreaId: 'area-0',
            });
            await waitFor(() => expect(cell(name, addressHeader)).toHaveTextContent('5 Side St'));
            expect(cell(name, nameHeader)).toHaveTextContent('Local Hall');
            expect(cell(name, 'Venue Type')).toHaveTextContent('Private Residence');
            // Unlike an edit of the venue itself, this leaves other rows alone.
            expect(cell('Second', nameHeader)).toHaveTextContent('Community Center');
        });

        it('opens from the cell but not from the link', async () => {
            const user = await show();
            await user.click(within(cell('First', nameHeader)).getByRole('link'));
            expect(screen.queryByRole('combobox', { name: new RegExp(nameHeader) })).toBeNull();
            await user.click(cell('First', nameHeader));
            expect(screen.getByRole('combobox', { name: new RegExp(nameHeader) })).toBeInTheDocument();
        });
    });

    const locationHeader = () => screen.getAllByRole('columnheader').find((h) => h.textContent?.startsWith('Location'))!;

    it('reaches the location pin with the arrow keys', async () => {
        await show();
        // CloudScape reads the keyCode, which user-event does not set for arrow keys.
        const press = (keyCode: number) => fireEvent.keyDown(document.activeElement!, { keyCode });
        const [left, down] = [37, 40];
        const pin = within(cell('First', 'Location')).getByRole('button', { name: 'Edit location of Community Center' });
        act(() => within(cell('First', 'Venue Type')).getByRole('button').focus());
        press(left); // the area's edit button
        press(left); // the area's link
        press(left);
        expect(pin).toHaveFocus();
        press(down);
        expect(within(cell('Second', 'Location')).getByRole('button')).toHaveFocus();
    });

    it('marks the location column as editable', async () => {
        await show();
        expect(within(locationHeader()).getByRole('img', { name: 'editable' })).toBeInTheDocument();
    });

    it('is read-only for users who cannot edit', async () => {
        permissions.canEdit = false;
        await show();
        expect(within(cell('First', nameHeader)).queryByRole('button')).toBeNull();
        expect(within(locationHeader()).queryByRole('img', { name: 'editable' })).toBeNull();
    });
});
