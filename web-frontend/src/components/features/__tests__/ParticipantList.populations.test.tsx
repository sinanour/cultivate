import { describe, it, expect, vi, beforeEach } from 'vitest';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { ParticipantList } from '../ParticipantList';
import { ParticipantService } from '../../../services/api/participant.service';
import { PopulationService } from '../../../services/api/population.service';
import { BulkEditService } from '../../../services/api/bulk-edit.service';

vi.mock('../../../services/api/participant.service');
vi.mock('../../../services/api/population.service');
vi.mock('../../../services/api/bulk-edit.service');
vi.mock('../../../hooks/usePermissions', () => ({
    usePermissions: () => ({ canCreate: () => true, canEdit: () => true, canDelete: () => true }),
}));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', role: 'EDITOR' } }) }));
vi.mock('../../../hooks/useNotification', () => ({ useNotification: () => ({ showNotification: vi.fn() }) }));
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
    useGlobalGeographicFilter: () => ({ selectedGeographicAreaId: null }),
}));

const youth = { id: 'pop-1', name: 'Youth Group' };
const seekers = { id: 'pop-2', name: 'Seekers' };
const person = { id: '1', name: 'First', version: 3, populations: [youth], createdAt: '2024-01-01', updatedAt: '2024-01-01' };

describe('ParticipantList Populations column', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(ParticipantService.getParticipantsFlexible).mockResolvedValue({
            data: [person] as any,
            pagination: { page: 1, limit: 100, total: 1, totalPages: 1 },
        });
        vi.mocked(PopulationService.getPopulations).mockResolvedValue([youth, seekers] as any);
        vi.mocked(BulkEditService.update).mockResolvedValue({ updated: 1, items: [{ ...person, populations: [seekers], version: 4 }] });
    });

    const edit = async () => {
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <BrowserRouter><ParticipantList /></BrowserRouter>
            </QueryClientProvider>,
        );
        await screen.findByText('First');
        const table = createWrapper().findTable()!;
        const headers = table.findColumnHeaders().map((h) => h.getElement().textContent);
        const column = headers.findIndex((h) => h?.startsWith('Populations'));
        expect(headers[column - 1]).toMatch(/^Age Cohort/);
        expect(table.findBodyCell(1, column + 1)!.getElement()).toHaveTextContent('Youth Group');
        expect(screen.getAllByText('Youth Group')).toHaveLength(1); // not repeated beside the name
        act(() => table.findEditCellButton(1, column + 1)!.click());
        const picker = createWrapper(table.findEditingCell()!.getElement()).findMultiselect()!;
        expect(picker.findTokens()).toHaveLength(1);
        await waitFor(() => expect(PopulationService.getPopulations).toHaveBeenCalled());
        return { table, picker };
    };

    it('saves the populations added and removed', async () => {
        const { table, picker } = await edit();
        act(() => picker.openDropdown());
        await waitFor(() => expect(picker.findDropdown({ expandToViewport: true }).findOptions()).toHaveLength(2));
        act(() => picker.selectOptionByValue('pop-2', { expandToViewport: true }));
        act(() => picker.findToken(1)!.findDismiss().click());
        expect(table.findEditingCell()).not.toBeNull();
        act(() => table.findEditingCellSaveButton()!.click());
        await waitFor(() => expect(BulkEditService.update).toHaveBeenCalledExactlyOnceWith(
            'participants', ['1'], { addPopulationIds: ['pop-2'], removePopulationIds: ['pop-1'] },
            { versions: { '1': 3 }, geographicAreaId: null },
        ));
    });

    it('saves nothing when the populations end up unchanged', async () => {
        const { table, picker } = await edit();
        act(() => picker.openDropdown());
        await waitFor(() => expect(picker.findDropdown({ expandToViewport: true }).findOptions()).toHaveLength(2));
        for (let i = 0; i < 2; i++) act(() => picker.selectOptionByValue('pop-2', { expandToViewport: true }));
        act(() => table.findEditingCellSaveButton()!.click());
        await waitFor(() => expect(table.findEditingCell()).toBeNull());
        expect(BulkEditService.update).not.toHaveBeenCalled();
    });
});
