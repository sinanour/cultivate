import { describe, it, expect, vi, beforeEach } from 'vitest';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import type { Participant, ParticipantAddressHistory, Venue } from '../../../types';
import { ParticipantForm } from '../ParticipantForm';
import { ParticipantService } from '../../../services/api/participant.service';
import { ParticipantAddressHistoryService } from '../../../services/api/participant-address-history.service';
import { ParticipantPopulationService } from '../../../services/api/population.service';

vi.mock('../../../services/api/participant.service');
vi.mock('../../../services/api/participant-address-history.service');
vi.mock('../../../services/api/population.service');
vi.mock('../../../services/api/venue.service');
vi.mock('../../../services/api/bulk-edit.service');
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', role: 'EDITOR' } }) }));
vi.mock('../../../hooks/useNotification', () => ({ useNotification: () => ({ showNotification: vi.fn() }) }));
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
    useGlobalGeographicFilter: () => ({ selectedGeographicAreaId: null }),
}));

const participant = { id: 'p1', name: 'Ann', version: 2, createdAt: '', updatedAt: '' } as Participant;
const address = {
    id: 'h1',
    participantId: 'p1',
    venueId: 'v1',
    venue: { id: 'v1', name: 'Home', address: '1 Main St', version: 1 } as Venue,
    effectiveFrom: null,
} as ParticipantAddressHistory;

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ParticipantAddressHistoryService.getAddressHistory).mockResolvedValue([address]);
    vi.mocked(ParticipantAddressHistoryService.updateAddressHistory).mockResolvedValue(address);
    vi.mocked(ParticipantPopulationService.getParticipantPopulations).mockResolvedValue([]);
});

describe('ParticipantForm inline edits', () => {
    it('saves an existing participant’s address at once, without submitting the form', async () => {
        const router = createMemoryRouter([
            { path: '/', element: <ParticipantForm participant={participant} onSuccess={vi.fn()} onCancel={vi.fn()} /> },
        ]);
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <RouterProvider router={router} />
            </QueryClientProvider>,
        );
        await screen.findByText('Home');
        const table = createWrapper().findTable()!;
        const column = table.findColumnHeaders().findIndex((h) => h.getElement().textContent?.startsWith('Effective From')) + 1;
        act(() => table.findEditCellButton(1, column)!.click());
        act(() => createWrapper(table.findEditingCell()!.getElement()).findDatePicker()!.setInputValue('2023/04/05'));
        act(() => table.findEditingCellSaveButton()!.click());

        await waitFor(() =>
            expect(ParticipantAddressHistoryService.updateAddressHistory).toHaveBeenCalledExactlyOnceWith('p1', 'h1', {
                effectiveFrom: '2023-04-05T00:00:00.000Z',
            }),
        );
        await waitFor(() => expect(ParticipantAddressHistoryService.getAddressHistory).toHaveBeenCalledTimes(2)); // reloaded
        expect(ParticipantService.updateParticipant).not.toHaveBeenCalled();
    });
});
