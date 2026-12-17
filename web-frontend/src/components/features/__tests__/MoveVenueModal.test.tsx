import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { MoveVenueModal } from '../MoveVenueModal';
import { VenueService, type VenueMovePlan, type VenueMoveResult } from '../../../services/api/venue.service';

vi.mock('../../../services/api/venue.service', () => ({
    VenueService: {
        getMovePreview: vi.fn(),
        moveOccupants: vi.fn(),
        getVenue: vi.fn(),
        getVenueById: vi.fn(),
        getVenuesFlexible: vi.fn(),
    },
}));
// A plain input stands in for the searchable venue dropdown
vi.mock('../../common/AsyncEntitySelect', () => ({
    AsyncEntitySelect: ({ value, onChange, ariaLabel }: { value: string; onChange: (v: string) => void; ariaLabel: string }) => (
        <input aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} />
    ),
}));
vi.mock('../../../hooks/usePermissions', () => ({ usePermissions: () => ({ canEdit: () => true }) }));
const showNotification = vi.fn();
vi.mock('../../../hooks/useNotification', () => ({ useNotification: () => ({ showNotification }) }));

const service = vi.mocked(VenueService);

const plan = (overrides: Partial<VenueMovePlan> = {}): VenueMovePlan => ({
    effectiveFrom: '2025-09-01',
    activities: [
        { id: 'a1', name: 'Study circle', since: null, status: 'ACTIVE', startDate: '2024-01-01', endDate: null },
        { id: 'a2', name: 'Children class', since: null, status: 'PLANNED', startDate: '2026-01-01', endDate: null },
    ],
    participants: [
        { id: 'p1', name: 'Alice', since: null },
        { id: 'p2', name: 'Bob', since: '2025-06-01' },
    ],
    staying: { activities: [], participants: [{ id: 'p3', name: 'Carol', since: null }] },
    earliestEffectiveFrom: '2025-06-02',
    ...overrides,
});

const result = (overrides: Partial<VenueMoveResult> = {}): VenueMoveResult => ({
    destinationVenueId: 'new-home',
    effectiveFrom: '2025-09-01',
    moved: { activities: [{ id: 'a1', name: 'Study circle', since: null }], participants: [{ id: 'p1', name: 'Alice', since: null }] },
    completed: [],
    cancelled: [],
    ...overrides,
});

describe('MoveVenueModal', () => {
    let queryClient: QueryClient;

    beforeEach(() => {
        vi.clearAllMocks();
        queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        service.getMovePreview.mockImplementation(async (_id, effectiveFrom) => plan({ effectiveFrom }));
        service.getVenue.mockResolvedValue({ id: 'new-home', name: 'New Home' } as never);
    });

    const renderModal = (props: Partial<Parameters<typeof MoveVenueModal>[0]> = {}) => {
        const onDismiss = vi.fn();
        const onMoved = vi.fn();
        const rendered = render(
            <QueryClientProvider client={queryClient}>
                <MoveVenueModal venue={{ id: 'old-home', name: 'Old Home' }} visible onDismiss={onDismiss} onMoved={onMoved} {...props} />
            </QueryClientProvider>
        );
        const wrapper = createWrapper(rendered.container.ownerDocument.body);
        // The picker's input takes YYYY/MM/DD
        const setDate = (value: string) => act(() => wrapper.findDatePicker()!.setInputValue(value.replace(/-/g, '/')));
        const moveButton = () => screen.getByRole('button', { name: 'Move' });
        return { ...rendered, onDismiss, onMoved, setDate, moveButton, wrapper };
    };

    it('offers refreshing the venues and adding a venue beside the venue picker', () => {
        renderModal();
        expect(screen.getByRole('button', { name: 'Refresh venue list' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Add new venue' })).toBeEnabled();
    });

    it('previews who moves and who stays for the chosen date, defaulting to today', async () => {
        const { setDate } = renderModal();
        await waitFor(() => expect(service.getMovePreview).toHaveBeenCalled());
        expect(service.getMovePreview.mock.calls[0][1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);

        setDate('2025-09-01');
        await waitFor(() => expect(service.getMovePreview).toHaveBeenCalledWith('old-home', '2025-09-01'));
        // By default every activity carries over and everyone moves
        expect(await screen.findByText('(2 of 2 carrying over)')).toBeInTheDocument();
        expect(screen.getByText('(2 of 2 moving)')).toBeInTheDocument();
        expect(screen.getByText('Not affected: 1 participant')).toBeInTheDocument();
    });

    it('moves everyone, carrying every activity over, by default', async () => {
        service.moveOccupants.mockResolvedValue(result());
        const { setDate, moveButton, onDismiss, onMoved } = renderModal();
        setDate('2025-09-01');
        await screen.findByText('(2 of 2 moving)');
        expect(moveButton()).toBeDisabled(); // no venue chosen yet

        fireEvent.change(screen.getByLabelText('New venue'), { target: { value: 'new-home' } });
        await waitFor(() => expect(moveButton()).toBeEnabled());
        fireEvent.click(moveButton());

        await waitFor(() =>
            expect(service.moveOccupants).toHaveBeenCalledWith('old-home', {
                destinationVenueId: 'new-home',
                effectiveFrom: '2025-09-01',
                activities: [{ id: 'a1', action: 'move' }, { id: 'a2', action: 'move' }],
                participantIds: ['p1', 'p2'],
            })
        );
        await waitFor(() => expect(onDismiss).toHaveBeenCalled());
        expect(onMoved).toHaveBeenCalledWith('new-home');
        expect(showNotification).toHaveBeenCalledWith('success', 'Moved 1 activity and 1 participant to “New Home” from 2025-09-01.');
    });

    it('completes or cancels the activities chosen, and leaves out the participants cleared', async () => {
        service.moveOccupants.mockResolvedValue(
            result({ moved: { activities: [], participants: [{ id: 'p1', name: 'Alice', since: null }] }, completed: [{ id: 'a1', name: 'Study circle', since: null }], cancelled: [{ id: 'a2', name: 'Children class', since: null }] })
        );
        const { setDate, moveButton, wrapper } = renderModal();
        setDate('2025-09-01');
        await screen.findByText('(2 of 2 moving)');
        fireEvent.change(screen.getByLabelText('New venue'), { target: { value: 'new-home' } });

        const [first, second] = wrapper.findAllSelects();
        act(() => first.openDropdown());
        act(() => first.selectOptionByValue('complete', { expandToViewport: true }));
        act(() => second.openDropdown());
        act(() => second.selectOptionByValue('cancel', { expandToViewport: true }));
        act(() => wrapper.findAllTables()[1].findRowSelectionArea(2)!.click()); // Bob stays
        expect(await screen.findByText('(0 of 2 carrying over)')).toBeInTheDocument();
        expect(screen.getByText('(1 of 2 moving)')).toBeInTheDocument();

        await waitFor(() => expect(moveButton()).toBeEnabled());
        fireEvent.click(moveButton());
        await waitFor(() =>
            expect(service.moveOccupants).toHaveBeenCalledWith('old-home', {
                destinationVenueId: 'new-home',
                effectiveFrom: '2025-09-01',
                activities: [{ id: 'a1', action: 'complete' }, { id: 'a2', action: 'cancel' }],
                participantIds: ['p1'],
            })
        );
        expect(showNotification).toHaveBeenCalledWith(
            'success',
            'Moved 1 participant to “New Home” from 2025-09-01. Completed 1 activity. Cancelled 1 activity.'
        );
    });

    it('does not offer completing an activity that has not started by the move date', async () => {
        const { setDate, wrapper } = renderModal();
        setDate('2025-09-01');
        await screen.findByText('(2 of 2 moving)');
        const select = wrapper.findAllSelects()[1]; // Children class starts 2026-01-01
        act(() => select.openDropdown());
        const complete = select.findDropdown({ expandToViewport: true }).findOptionByValue('complete')!;
        expect(complete.getElement().textContent).toContain('Only starts on 2026-01-01');
        act(() => complete.click());
        expect(screen.getByText('(2 of 2 carrying over)')).toBeInTheDocument();
    });

    it('refuses a date before someone moving moved in, unless they are left out', async () => {
        const { setDate, moveButton, wrapper } = renderModal();
        fireEvent.change(screen.getByLabelText('New venue'), { target: { value: 'new-home' } });
        setDate('2025-06-01');
        expect(await screen.findByText(/Choose 2025-06-02 or later/)).toBeInTheDocument();
        expect(moveButton()).toBeDisabled();

        await screen.findByText('(2 of 2 moving)');
        act(() => wrapper.findAllTables()[1].findRowSelectionArea(2)!.click()); // Bob came on 2025-06-01
        await waitFor(() => expect(screen.queryByText(/Choose 2025-06-02 or later/)).not.toBeInTheDocument());
        await waitFor(() => expect(moveButton()).toBeEnabled());
    });

    it('keeps the dialog as it is while a date is being typed, only holding back Move', async () => {
        const { setDate, moveButton } = renderModal();
        fireEvent.change(screen.getByLabelText('New venue'), { target: { value: 'new-home' } });
        setDate('2025-09-01');
        await screen.findByText('(2 of 2 moving)');
        await waitFor(() => expect(moveButton()).toBeEnabled());

        setDate('2026/12/1'); // incomplete
        expect(screen.getByText('(2 of 2 carrying over)')).toBeInTheDocument();
        expect(screen.getByText('(2 of 2 moving)')).toBeInTheDocument();
        expect(screen.queryByText(/Enter the date/)).not.toBeInTheDocument();
        expect(moveButton()).toBeDisabled();

        setDate('2026/12/01');
        await waitFor(() => expect(service.getMovePreview).toHaveBeenCalledWith('old-home', '2026-12-01'));
        await waitFor(() => expect(moveButton()).toBeEnabled());
    });

    it('refuses moving to the same venue', async () => {
        const { moveButton } = renderModal();
        fireEvent.change(screen.getByLabelText('New venue'), { target: { value: 'old-home' } });
        expect(await screen.findByText(/Choose a venue other than/)).toBeInTheDocument();
        expect(moveButton()).toBeDisabled();
    });

    it('says when there is nothing to move', async () => {
        service.getMovePreview.mockResolvedValue(plan({ activities: [], participants: [], staying: { activities: [], participants: [] }, earliestEffectiveFrom: null }));
        const { moveButton } = renderModal();
        fireEvent.change(screen.getByLabelText('New venue'), { target: { value: 'new-home' } });
        expect(await screen.findByText(/there is nothing to move/)).toBeInTheDocument();
        expect(moveButton()).toBeDisabled();
    });

    it('shows why the server refused, and stays open', async () => {
        service.moveOccupants.mockRejectedValue(new Error('You do not have permission to move to this venue'));
        const { setDate, moveButton, onDismiss } = renderModal();
        setDate('2025-09-01');
        fireEvent.change(screen.getByLabelText('New venue'), { target: { value: 'new-home' } });
        await waitFor(() => expect(moveButton()).toBeEnabled());
        fireEvent.click(moveButton());
        expect(await screen.findByText('You do not have permission to move to this venue')).toBeInTheDocument();
        expect(screen.getByText('Nothing was moved')).toBeInTheDocument();
        expect(onDismiss).not.toHaveBeenCalled();
    });
});
