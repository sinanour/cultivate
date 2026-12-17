import { describe, it, expect, vi, beforeEach } from 'vitest';
import createWrapper, { type TableWrapper } from '@cloudscape-design/components/test-utils/dom';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import type { Activity, Assignment, Venue } from '../../../types';
import { ActivityForm } from '../ActivityForm';
import { ActivityService } from '../../../services/api/activity.service';
import { ActivityTypeService } from '../../../services/api/activity-type.service';
import { AssignmentService } from '../../../services/api/assignment.service';
import { BulkEditService } from '../../../services/api/bulk-edit.service';
import { ParticipantRoleService } from '../../../services/api/participant-role.service';
import { VenueService } from '../../../services/api/venue.service';

vi.mock('../../../services/api/activity.service');
vi.mock('../../../services/api/activity-type.service');
vi.mock('../../../services/api/assignment.service');
vi.mock('../../../services/api/bulk-edit.service');
vi.mock('../../../services/api/participant.service');
vi.mock('../../../services/api/participant-role.service');
vi.mock('../../../services/api/venue.service');
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', role: 'EDITOR' } }) }));
vi.mock('../../../hooks/useNotification', () => ({ useNotification: () => ({ showNotification: vi.fn() }) }));
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
    useGlobalGeographicFilter: () => ({ selectedGeographicAreaId: null }),
}));

const hall = { id: 'v1', name: 'Hall', address: '1 Main St', geographicAreaId: 'area', version: 2 } as Venue;
const activity = {
    id: 'act',
    name: 'Study circle',
    activityTypeId: 't1',
    status: 'ACTIVE',
    startDate: '2024-01-01T00:00:00.000Z',
    isOngoing: true,
    version: 3,
} as Activity;
const assignment = {
    id: 'a1',
    activityId: 'act',
    participantId: 'p1',
    participant: { id: 'p1', name: 'Ann', version: 1 },
    roleId: 'r1',
    role: { id: 'r1', name: 'Tutor' },
} as Assignment;

function showForm(current: Activity | null) {
    const router = createMemoryRouter([
        { path: '/', element: <ActivityForm activity={current} onSuccess={vi.fn()} onCancel={vi.fn()} /> },
    ]);
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <RouterProvider router={router} />
        </QueryClientProvider>,
    );
}

const tableTitled = (title: string) =>
    createWrapper()
        .findAllTables()
        .find((t) => t.findHeaderSlot()?.getElement().textContent?.includes(title))!;

function edit(table: TableWrapper, header: string) {
    const column = table.findColumnHeaders().findIndex((h) => h.getElement().textContent?.startsWith(header)) + 1;
    act(() => table.findEditCellButton(1, column)!.click());
    return createWrapper(table.findEditingCell()!.getElement());
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ActivityTypeService.getActivityTypes).mockResolvedValue([{ id: 't1', name: 'Study Circle' }] as any);
    vi.mocked(ParticipantRoleService.getRoles).mockResolvedValue([{ id: 'r1', name: 'Tutor' }] as any);
    vi.mocked(ActivityService.getActivityVenues).mockResolvedValue([]);
    vi.mocked(ActivityService.getActivityParticipants).mockResolvedValue([assignment]);
    vi.mocked(AssignmentService.updateAssignmentById).mockResolvedValue(assignment);
    vi.mocked(VenueService.getVenue).mockResolvedValue(hall);
    vi.mocked(VenueService.getVenuesFlexible).mockResolvedValue({
        data: [hall],
        pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
});

describe('ActivityForm inline edits', () => {
    it('saves an existing activity’s assignment at once, keeping the unsaved fields of the form', async () => {
        const user = userEvent.setup();
        showForm(activity);
        await screen.findByText('Ann');
        const name = screen.getByDisplayValue('Study circle');
        await user.clear(name);
        await user.type(name, 'Renamed');

        const notes = edit(tableTitled('Participant Assignments'), 'Notes');
        act(() => notes.findInput()!.setInputValue('Brings tea'));
        await user.keyboard('{Enter}');

        await waitFor(() =>
            expect(AssignmentService.updateAssignmentById).toHaveBeenCalledExactlyOnceWith('act', 'a1', { notes: 'Brings tea' }),
        );
        await waitFor(() => expect(ActivityService.getActivityParticipants).toHaveBeenCalledTimes(2)); // reloaded
        expect(ActivityService.updateActivity).not.toHaveBeenCalled(); // the page form was not submitted
        expect(screen.getByDisplayValue('Renamed')).toBeInTheDocument();
    });

    it('changes a new activity’s pending venue in the form, to be saved with it', async () => {
        const user = userEvent.setup();
        showForm(null);
        await user.click(screen.getByRole('button', { name: 'Add Venue' }));
        const lookup = createWrapper().findAutosuggest()!;
        await user.type(lookup.findNativeInput().getElement(), 'Hall');
        await waitFor(() => expect(lookup.findDropdown()?.findOptionByValue('v1')).toBeTruthy());
        act(() => lookup.selectSuggestionByValue('v1'));
        await user.click(screen.getByRole('button', { name: 'Add' }));
        const venues = await waitFor(() => {
            const table = tableTitled('Venue Associations');
            expect(table.findRows()).toHaveLength(1);
            return table;
        });
        expect(venues.findBodyCell(1, 3)!.getElement()).toHaveTextContent('Since Activity Start');

        const date = edit(venues, 'Effective From');
        act(() => date.findDatePicker()!.setInputValue('2024/05/01'));
        act(() => venues.findEditingCellSaveButton()!.click());

        await waitFor(() => expect(venues.findBodyCell(1, 3)!.getElement()).toHaveTextContent('2024-05-01'));
        expect(ActivityService.updateActivityVenue).not.toHaveBeenCalled();
        expect(ActivityService.createActivity).not.toHaveBeenCalled();
        expect(BulkEditService.update).not.toHaveBeenCalled();
    });
});
