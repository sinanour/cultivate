import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import createWrapper, { type TableWrapper } from '@cloudscape-design/components/test-utils/dom';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import type { Activity, Assignment, Participant, ParticipantAddressHistory, Venue } from '../../../types';
import { BulkEditService } from '../../../services/api/bulk-edit.service';
import { AssignmentService } from '../../../services/api/assignment.service';
import { ParticipantRoleService } from '../../../services/api/participant-role.service';
import { ActivityTypeService } from '../../../services/api/activity-type.service';
import { VenueService } from '../../../services/api/venue.service';
import { PopulationService } from '../../../services/api/population.service';
import { saveRecord, useAssociatedEdits } from '../../bulk-edit/useAssociatedEdits';
import { ActivityVenueHistoryTable } from '../ActivityVenueHistoryTable';
import { AddressHistoryTable } from '../AddressHistoryTable';
import { AssignmentTable, type AssignmentEditing } from '../AssignmentTable';
import { ParticipantActivitiesTable } from '../ParticipantActivitiesTable';
import { VenueActivitiesTable, VenueParticipantsTable } from '../VenueAssociatedTables';

const showNotification = vi.hoisted(() => vi.fn());

vi.mock('../../../services/api/bulk-edit.service');
vi.mock('../../../services/api/assignment.service');
vi.mock('../../../services/api/participant-role.service');
vi.mock('../../../services/api/activity-type.service');
vi.mock('../../../services/api/venue.service');
vi.mock('../../../services/api/population.service');
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', role: 'EDITOR' } }) }));
vi.mock('../../../hooks/useNotification', () => ({ useNotification: () => ({ showNotification }) }));
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
    useGlobalGeographicFilter: () => ({ selectedGeographicAreaId: 'area-0' }),
}));

let queryClient: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
        <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
);
const show = (ui: ReactNode) => {
    render(ui, { wrapper });
    return createWrapper().findTable()!;
};

/** Opens the editor of a body cell (rows and columns count from 1; the column is found by its header). */
function edit(table: TableWrapper, row: number, header: string) {
    const column = table.findColumnHeaders().findIndex((h) => h.getElement().textContent?.startsWith(header)) + 1;
    const button = table.findEditCellButton(row, column);
    if (!button) throw new Error(`${header} of row ${row} is not editable`);
    act(() => button.click());
    const cell = createWrapper(table.findEditingCell()!.getElement());
    return {
        cell,
        setText: (value: string) => act(() => cell.findInput()!.setInputValue(value)),
        setDate: (value: string) => act(() => cell.findDatePicker()!.setInputValue(value)),
        save: () => act(() => table.findEditingCellSaveButton()!.click()),
        text: () => table.findEditingCell()?.getElement().textContent ?? '',
    };
}
/** Chooses an option of the select in an editing cell, once its options have loaded. */
async function choose(cell: ReturnType<typeof createWrapper>, value: string) {
    const select = cell.findSelect()!;
    act(() => select.openDropdown());
    await waitFor(() => expect(select.findDropdown({ expandToViewport: true })?.findOptionByValue(value)).toBeTruthy());
    act(() => select.selectOptionByValue(value, { expandToViewport: true }));
}
/** Adds an option to the multiselect in an editing cell, once its options have loaded. */
async function add(cell: ReturnType<typeof createWrapper>, value: string) {
    const multiselect = cell.findMultiselect()!;
    act(() => multiselect.openDropdown());
    await waitFor(() => expect(multiselect.findDropdown({ expandToViewport: true })?.findOptionByValue(value)).toBeTruthy());
    act(() => multiselect.selectOptionByValue(value, { expandToViewport: true }));
}
const columnText = (table: TableWrapper, row: number, header: string) => {
    const column = table.findColumnHeaders().findIndex((h) => h.getElement().textContent?.startsWith(header)) + 1;
    return table.findBodyCell(row, column)!.getElement().textContent;
};
const editable = (table: TableWrapper, row: number, header: string) => {
    const column = table.findColumnHeaders().findIndex((h) => h.getElement().textContent?.startsWith(header)) + 1;
    return table.findEditCellButton(row, column) !== null;
};

const venue = (id: string, address: string, version: number): Venue => ({
    id,
    name: `Venue ${id}`,
    address,
    geographicAreaId: 'area-1',
    version,
    createdAt: '',
    updatedAt: '',
});

beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.mocked(BulkEditService.update).mockImplementation(async (_e, ids) => ({ updated: 1, items: [{ id: ids[0], version: 99 }] }));
    vi.mocked(ParticipantRoleService.getRoles).mockResolvedValue([
        { id: 'r1', name: 'Tutor' },
        { id: 'r2', name: 'Helper' },
    ] as any);
    vi.mocked(ActivityTypeService.getActivityTypes).mockResolvedValue([{ id: 't1', name: 'Study Circle' }] as any);
    vi.mocked(PopulationService.getPopulations).mockResolvedValue([
        { id: 'pop1', name: 'Fathers' },
        { id: 'pop2', name: 'Youth' },
    ] as any);
});

describe('useAssociatedEdits', () => {
    it('saves a record with its version, outside the global geographic filter', async () => {
        await saveRecord('participants', { id: 'p1', version: 4 }, { phone: '555' });
        expect(BulkEditService.update).toHaveBeenCalledExactlyOnceWith('participants', ['p1'], { phone: '555' }, {
            versions: { p1: 4 },
            geographicAreaId: null,
        });
    });

    it('waits for the table to reload, then marks related data stale without refetching it', async () => {
        const fetchParticipant = vi.fn().mockResolvedValue({ id: 'p1' });
        const fetchPopulations = vi.fn().mockResolvedValue([]);
        const refresh = vi.fn().mockResolvedValue(undefined);
        const { result } = renderHook(
            () => {
                useQuery({ queryKey: ['participant', 'p1'], queryFn: fetchParticipant, staleTime: Infinity });
                useQuery({ queryKey: ['populations'], queryFn: fetchPopulations, staleTime: Infinity });
                return useAssociatedEdits<{ id: string }>({ refresh });
            },
            { wrapper },
        );
        await waitFor(() => expect(fetchParticipant).toHaveBeenCalled());
        const save = vi.fn().mockResolvedValue(undefined);

        await act(() => result.current({ phone: save })({ id: 'p1' }, { id: 'phone', cell: () => null }, '555'));

        expect(save).toHaveBeenCalledWith('555', { id: 'p1' });
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(queryClient.getQueryState(['participant', 'p1'])!.isInvalidated).toBe(true);
        expect(queryClient.getQueryState(['populations'])!.isInvalidated).toBe(false);
        expect(fetchParticipant).toHaveBeenCalledTimes(1); // not refetched, so an edit page keeps its unsaved fields
    });

    it('saves nothing for a cell closed without a change, or with nothing to save', async () => {
        const refresh = vi.fn();
        const { result } = renderHook(() => useAssociatedEdits<{ id: string }>({ refresh }), { wrapper });
        const submit = result.current({ phone: () => undefined });
        await submit({ id: 'p1' }, { id: 'phone', cell: () => null }, undefined);
        await submit({ id: 'p1' }, { id: 'phone', cell: () => null }, '555');
        expect(refresh).not.toHaveBeenCalled();
    });

    it('keeps the cell open and says why when saving fails', async () => {
        const refresh = vi.fn();
        const { result } = renderHook(() => useAssociatedEdits<{ id: string }>({ refresh }), { wrapper });
        const submit = result.current({ phone: () => Promise.reject(new Error('Changed by someone else')) });
        await expect(submit({ id: 'p1' }, { id: 'phone', cell: () => null }, '555')).rejects.toThrow('Changed by someone else');
        expect(showNotification).toHaveBeenCalledWith('error', 'Changed by someone else', 'Not saved');
        expect(refresh).not.toHaveBeenCalled();
    });
});

describe('venue history tables', () => {
    // Shown most recent first: the dated record, then the undated one.
    const history = [
        { id: 'h1', activityId: 'act', venueId: 'v1', venue: venue('v1', '1 Old Rd', 3), effectiveFrom: null },
        { id: 'h2', activityId: 'act', venueId: 'v2', venue: venue('v2', '2 New Rd', 5), effectiveFrom: '2024-06-01T00:00:00.000Z' },
    ];
    let editing: { onUpdate: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn>; onVenueSaved: ReturnType<typeof vi.fn> };
    beforeEach(() => {
        editing = { onUpdate: vi.fn().mockResolvedValue(undefined), refresh: vi.fn().mockResolvedValue(undefined), onVenueSaved: vi.fn() };
    });
    const showActivityHistory = () =>
        show(<ActivityVenueHistoryTable venueHistory={history} activityStartDate="2024-01-01T00:00:00.000Z" editing={editing} />);

    it('is read-only without editing', () => {
        const table = show(<ActivityVenueHistoryTable venueHistory={history} />);
        expect(['Venue', 'Address', 'Effective From'].some((h) => editable(table, 1, h))).toBe(false);
    });

    it('saves another date for a record, then reloads the history', async () => {
        const table = showActivityHistory();
        const date = edit(table, 1, 'Effective From');
        expect(date.text()).toContain('Leave empty for the activity start (2024-01-01)');
        date.setDate('2024/07/01');
        date.save();
        await waitFor(() => expect(editing.refresh).toHaveBeenCalled());
        expect(editing.onUpdate).toHaveBeenCalledExactlyOnceWith(history[1], { effectiveFrom: '2024-07-01T00:00:00.000Z' });
    });

    it('rejects a date another record already has', () => {
        const table = showActivityHistory();
        const date = edit(table, 2, 'Effective From');
        date.setDate('2024/06/01');
        expect(date.text()).toContain('Another record already starts on this date');
        date.save();
        expect(editing.onUpdate).not.toHaveBeenCalled();
    });

    it('rejects leaving a second record without a date', () => {
        const table = showActivityHistory();
        const date = edit(table, 1, 'Effective From');
        date.setDate('');
        expect(date.text()).toContain('Another venue already applies since the activity start');
    });

    it('edits the address of the venue itself', async () => {
        const table = showActivityHistory();
        const address = edit(table, 1, 'Address');
        address.setText('9 New St');
        address.save();
        await waitFor(() => expect(editing.refresh).toHaveBeenCalled());
        expect(BulkEditService.update).toHaveBeenCalledExactlyOnceWith('venues', ['v2'], { address: '9 New St' }, {
            versions: { v2: 5 },
            geographicAreaId: null,
        });
        expect(editing.onVenueSaved).toHaveBeenCalledWith({ id: 'v2', version: 99 });
        expect(editing.onUpdate).not.toHaveBeenCalled();
    });

    it('looks up another venue for a record', async () => {
        vi.mocked(VenueService.getVenuesFlexible).mockResolvedValue({
            data: [venue('v3', '3 Hill Rd', 1)],
            pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
        });
        const user = userEvent.setup();
        const table = showActivityHistory();
        const { cell, save } = edit(table, 1, 'Venue');
        const lookup = cell.findAutosuggest()!;
        const input = lookup.findNativeInput().getElement();
        expect(input).toHaveValue('Venue v2');
        await user.clear(input);
        await user.type(input, 'Venue v3');
        await waitFor(() => expect(lookup.findDropdown({ expandToViewport: true })?.findOptionByValue('v3')).toBeTruthy());
        act(() => lookup.selectSuggestionByValue('v3', { expandToViewport: true }));
        save();
        await waitFor(() => expect(editing.onUpdate).toHaveBeenCalledExactlyOnceWith(history[1], { venueId: 'v3' }));
    });

    it('names the undated record of an address history the initial address', () => {
        const addresses = history.map(({ activityId: _, ...r }) => ({ ...r, participantId: 'p' })) as ParticipantAddressHistory[];
        const table = show(<AddressHistoryTable addressHistory={addresses} editing={editing} />);
        expect(table.findBodyCell(2, 3)!.getElement()).toHaveTextContent('Initial Address');
        const date = edit(table, 1, 'Effective From');
        expect(date.text()).toContain('Leave empty for the initial address');
        date.setDate('');
        expect(date.text()).toContain('Another record is already the initial address');
    });
});

describe('AssignmentTable', () => {
    const ann = {
        id: 'p1',
        name: 'Ann',
        email: 'ann@example.org',
        dateOfBirth: '1990-01-01',
        ageCohort: 'Adult',
        populations: [{ id: 'pop1', name: 'Fathers' }],
        version: 4,
    } as Participant;
    const bob = { id: 'p2', name: 'Bob', ageCohort: 'Youth', version: 2 } as Participant;
    const tutor = { id: 'r1', name: 'Tutor' };
    const helper = { id: 'r2', name: 'Helper' };
    const assignments = [
        { id: 'a1', activityId: 'act', participantId: 'p1', participant: ann, roleId: 'r1', role: tutor, effectiveFrom: null, effectiveTo: null },
        { id: 'a2', activityId: 'act', participantId: 'p2', participant: bob, roleId: 'r1', role: tutor, effectiveFrom: '2024-03-01T00:00:00.000Z' },
        { id: 'a3', activityId: 'act', participantId: 'p1', participant: ann, roleId: 'r2', role: helper, notes: 'Brings tea' },
    ] as Assignment[];
    const activity = { startDate: '2024-01-01T00:00:00.000Z', endDate: '2024-12-31T00:00:00.000Z' };
    let editing: AssignmentEditing & { onUpdate: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn> };
    beforeEach(() => {
        editing = { onUpdate: vi.fn().mockResolvedValue(undefined), refresh: vi.fn().mockResolvedValue(undefined), onParticipantSaved: vi.fn() };
    });
    const showAssignments = (props: Partial<Parameters<typeof AssignmentTable>[0]> = {}) =>
        show(<AssignmentTable assignments={assignments} activity={activity} empty="None" editing={editing} {...props} />);

    it('is read-only without editing', () => {
        const table = showAssignments({ editing: undefined });
        expect(['Participant', 'Email', 'Role', 'Joined', 'Left', 'Notes'].some((h) => editable(table, 1, h))).toBe(false);
    });

    it('saves the participant’s own details to the participant', async () => {
        const table = showAssignments();
        const email = edit(table, 1, 'Email');
        email.setText('ann@example.com');
        email.save();
        await waitFor(() => expect(editing.refresh).toHaveBeenCalled());
        expect(BulkEditService.update).toHaveBeenCalledExactlyOnceWith('participants', ['p1'], { email: 'ann@example.com' }, {
            versions: { p1: 4 },
            geographicAreaId: null,
        });
        expect(editing.onParticipantSaved).toHaveBeenCalledWith({ id: 'p1', version: 99 });
    });

    it('shows and edits the participant’s populations in a column of their own', async () => {
        const table = showAssignments();
        expect(columnText(table, 1, 'Participant')).toBe('Ann');
        expect(columnText(table, 1, 'Populations')).toBe('Fathers');
        expect(columnText(table, 2, 'Populations')).toBe('-');
        const { cell, save } = edit(table, 1, 'Populations');
        await add(cell, 'pop2');
        save();
        await waitFor(() => expect(editing.refresh).toHaveBeenCalled());
        expect(BulkEditService.update).toHaveBeenCalledExactlyOnceWith('participants', ['p1'], { addPopulationIds: ['pop2'] }, {
            versions: { p1: 4 },
            geographicAreaId: null,
        });
    });

    it('edits the date of birth through the age cohort', async () => {
        const table = showAssignments();
        const age = edit(table, 1, 'Age Cohort');
        expect(age.text()).toContain('Date of Birth');
        age.setDate('1991/02/03');
        age.save();
        await waitFor(() =>
            expect(BulkEditService.update).toHaveBeenCalledWith('participants', ['p1'], { dateOfBirth: '1991-02-03' }, expect.anything()),
        );
    });

    it('saves the period and notes to the assignment', async () => {
        const table = showAssignments();
        const left = edit(table, 1, 'Left');
        expect(left.text()).toContain('Leave empty for the activity end (2024-12-31)');
        left.setDate('2024/06/30');
        left.save();
        await waitFor(() => expect(editing.onUpdate).toHaveBeenCalledWith(assignments[0], { effectiveTo: '2024-06-30T00:00:00.000Z' }));

        const notes = edit(table, 3, 'Notes');
        notes.setText('  ');
        notes.save();
        await waitFor(() => expect(editing.onUpdate).toHaveBeenCalledWith(assignments[2], { notes: null }));
        expect(BulkEditService.update).not.toHaveBeenCalled();
    });

    it.each([
        ['Joined', 1, '2023/12/01', 'cannot be before the activity start date'],
        ['Left', 1, '2025/01/01', 'cannot be after the activity end date'],
        ['Left', 2, '2024/02/01', 'must be on or after the joined date'],
    ])('rejects a %s date of row %i outside the period it may have (%s)', (header, row, value, message) => {
        const table = showAssignments();
        const date = edit(table, row, header);
        date.setDate(value);
        expect(date.text()).toContain(message);
        date.save();
        expect(editing.onUpdate).not.toHaveBeenCalled();
    });

    it('rejects a role in which the participant already takes part at the time', async () => {
        const table = showAssignments();
        const { cell, text, save } = edit(table, 3, 'Role');
        await choose(cell, 'r1');
        expect(text()).toContain('overlapping period');
        save();
        expect(editing.onUpdate).not.toHaveBeenCalled();
    });

    it('does not submit the page form it is in', async () => {
        const onSubmit = vi.fn((e) => e.preventDefault());
        render(
            <form onSubmit={onSubmit}>
                <AssignmentTable assignments={assignments} activity={activity} empty="None" editing={editing} />
            </form>,
            { wrapper },
        );
        const table = createWrapper().findTable()!;
        const { cell } = edit(table, 1, 'Notes');
        const input = cell.findInput()!;
        act(() => input.setInputValue('Leads singing'));
        fireEvent.submit(input.findNativeInput().getElement());
        await waitFor(() => expect(editing.onUpdate).toHaveBeenCalledWith(assignments[0], { notes: 'Leads singing' }));
        expect(onSubmit).not.toHaveBeenCalled();
    });
});

describe('ParticipantActivitiesTable', () => {
    const study = {
        id: 'act1',
        name: 'Study circle',
        activityTypeId: 't1',
        status: 'ACTIVE',
        startDate: '2024-01-01T00:00:00.000Z',
        isOngoing: true,
        version: 2,
    } as Activity;
    const rows = [{ id: 'a1', activityId: 'act1', activity: study, participantId: 'p1', roleId: 'r1', role: { id: 'r1', name: 'Tutor' } }] as Assignment[];

    it('saves the activity’s own fields to the activity, and the period to the assignment', async () => {
        const refresh = vi.fn().mockResolvedValue(undefined);
        vi.mocked(AssignmentService.updateAssignmentById).mockResolvedValue({} as Assignment);
        const table = show(<ParticipantActivitiesTable assignments={rows} canEdit refresh={refresh} />);

        const status = edit(table, 1, 'Status');
        await choose(status.cell, 'COMPLETED');
        status.save();
        await waitFor(() =>
            expect(BulkEditService.update).toHaveBeenCalledExactlyOnceWith('activities', ['act1'], { status: 'COMPLETED' }, {
                versions: { act1: 2 },
                geographicAreaId: null,
            }),
        );

        const joined = edit(table, 1, 'Joined');
        joined.setDate('2024/02/01');
        joined.save();
        await waitFor(() =>
            expect(AssignmentService.updateAssignmentById).toHaveBeenCalledExactlyOnceWith('act1', 'a1', {
                effectiveFrom: '2024-02-01T00:00:00.000Z',
            }),
        );
        expect(refresh).toHaveBeenCalledTimes(2);
    });

    it('leaves the activity’s dates read-only, and everything for read-only users', () => {
        let table = show(<ParticipantActivitiesTable assignments={rows} canEdit refresh={vi.fn()} />);
        expect(editable(table, 1, 'Dates')).toBe(false);
        expect(editable(table, 1, 'Role')).toBe(true);
        document.body.innerHTML = '';
        table = show(<ParticipantActivitiesTable assignments={rows} canEdit={false} refresh={vi.fn()} />);
        expect(['Activity', 'Type', 'Role', 'Status', 'Joined', 'Left', 'Notes'].some((h) => editable(table, 1, h))).toBe(false);
    });
});

describe('venue tables', () => {
    it('edits the details of a venue’s residents', async () => {
        const refresh = vi.fn().mockResolvedValue(undefined);
        const deceased = { id: 'p1', name: 'Ann', dateOfBirth: '1930-01-01', dateOfDeath: '2020-02-03', ageCohort: 'Deceased', version: 7 };
        const table = show(<VenueParticipantsTable participants={[deceased as Participant]} canEdit refresh={refresh} />);
        const age = edit(table, 1, 'Age Cohort');
        expect(age.text()).toContain('Date of Death');
        age.setDate('');
        age.save();
        await waitFor(() => expect(refresh).toHaveBeenCalled());
        expect(BulkEditService.update).toHaveBeenCalledExactlyOnceWith('participants', ['p1'], { dateOfDeath: null }, {
            versions: { p1: 7 },
            geographicAreaId: null,
        });
    });

    it('shows and edits the populations of a venue’s residents in a column of their own', async () => {
        const refresh = vi.fn().mockResolvedValue(undefined);
        const ann = { id: 'p1', name: 'Ann', populations: [{ id: 'pop1', name: 'Fathers' }, { id: 'pop2', name: 'Youth' }], version: 3 };
        const table = show(<VenueParticipantsTable participants={[ann as Participant]} canEdit refresh={refresh} />);
        expect(columnText(table, 1, 'Name')).toBe('Ann');
        expect(columnText(table, 1, 'Populations')).toBe('FathersYouth');
        const { cell, save } = edit(table, 1, 'Populations');
        act(() => cell.findMultiselect()!.findToken(1)!.findDismiss().click());
        save();
        await waitFor(() => expect(refresh).toHaveBeenCalled());
        expect(BulkEditService.update).toHaveBeenCalledExactlyOnceWith('participants', ['p1'], { removePopulationIds: ['pop1'] }, {
            versions: { p1: 3 },
            geographicAreaId: null,
        });
    });

    it('edits the activities at a venue', async () => {
        const refresh = vi.fn().mockResolvedValue(undefined);
        const activity = { id: 'act1', name: 'Study circle', status: 'ACTIVE', version: 2 } as Activity;
        const table = show(<VenueActivitiesTable activities={[activity]} canEdit refresh={refresh} />);
        const name = edit(table, 1, 'Activity Name');
        name.setText('Study circle 2');
        name.save();
        await waitFor(() => expect(refresh).toHaveBeenCalled());
        expect(BulkEditService.update).toHaveBeenCalledWith('activities', ['act1'], { name: 'Study circle 2' }, expect.anything());
        // The link still leads to the activity
        expect(screen.getByRole('link', { name: 'Study circle' })).toHaveAttribute('href', '/activities/act1');
    });
});
