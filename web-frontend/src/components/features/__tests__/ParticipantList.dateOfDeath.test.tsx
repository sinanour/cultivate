import { describe, it, expect, vi, beforeEach } from 'vitest';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { ParticipantList } from '../ParticipantList';
import { ParticipantService } from '../../../services/api/participant.service';
import { BulkEditService } from '../../../services/api/bulk-edit.service';

vi.mock('../../../services/api/participant.service');
vi.mock('../../../services/api/bulk-edit.service');
vi.mock('../../../hooks/usePermissions', () => ({
    usePermissions: () => ({ canCreate: () => true, canEdit: () => true, canDelete: () => true }),
}));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', role: 'EDITOR' } }) }));
vi.mock('../../../hooks/useNotification', () => ({ useNotification: () => ({ showNotification: vi.fn() }) }));
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
    useGlobalGeographicFilter: () => ({ selectedGeographicAreaId: null }),
}));

const deceased = {
    id: '1', name: 'First', version: 3, ageCohort: 'Deceased', createdAt: '2024-01-01', updatedAt: '2024-01-01',
    dateOfBirth: '1950-05-05T00:00:00.000Z', dateOfDeath: '2020-02-03T00:00:00.000Z' as string | null,
};

describe('ParticipantList Age Cohort column', () => {
    let stored: typeof deceased;

    beforeEach(() => {
        vi.clearAllMocks();
        stored = deceased;
        vi.mocked(ParticipantService.getParticipantsFlexible).mockImplementation(async () => ({
            data: [stored] as any,
            pagination: { page: 1, limit: 100, total: 1, totalPages: 1 },
        }));
        vi.mocked(BulkEditService.update).mockImplementation(async (_entity, _ids, changes) => {
            stored = { ...stored, ...(changes as object), version: stored.version + 1 };
            stored.ageCohort = stored.dateOfDeath ? 'Deceased' : 'Adult';
            return { updated: 1, items: [stored] as any };
        });
    });

    const open = async () => {
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <BrowserRouter><ParticipantList /></BrowserRouter>
            </QueryClientProvider>,
        );
        await screen.findByText('First');
        const table = createWrapper().findTable()!;
        const column = table.findColumnHeaders().findIndex((h) => h.getElement().textContent?.startsWith('Age Cohort')) + 1;
        const cell = () => table.findBodyCell(1, column)!.getElement();
        const edit = () => {
            act(() => table.findEditCellButton(1, column)!.click());
            return createWrapper(table.findEditingCell()!.getElement()).findDatePicker()!;
        };
        const set = (input: ReturnType<typeof edit>, value: string) => act(() => input.setInputValue(value));
        const save = () => act(() => table.findEditingCellSaveButton()!.click());
        return { table, cell, edit, set, save };
    };

    it('edits the date of death of the deceased; clearing it makes the date of birth editable again', async () => {
        const { table, cell, edit, set, save } = await open();
        expect(cell()).toHaveTextContent('Deceased');

        let input = edit();
        expect(input.findNativeInput().getElement()).toHaveValue('2020/02/03');
        expect(table.findEditingCell()!.getElement()).toHaveTextContent('Date of Death');
        set(input, '');
        save();
        await waitFor(() => expect(cell()).toHaveTextContent('Adult'));
        expect(BulkEditService.update).toHaveBeenLastCalledWith('participants', ['1'], { dateOfDeath: null }, expect.anything());

        input = edit();
        expect(input.findNativeInput().getElement()).toHaveValue('1950/05/05');
        expect(table.findEditingCell()!.getElement()).toHaveTextContent('Date of Birth');
        set(input, '1951/06/07');
        save();
        await waitFor(() =>
            expect(BulkEditService.update).toHaveBeenLastCalledWith('participants', ['1'], { dateOfBirth: '1951-06-07' }, expect.anything()),
        );
    });

    it.each([
        [`${new Date().getFullYear() + 1}/01/01`, 'Date of death cannot be in the future'],
        ['1940/01/01', 'Date of death cannot be before the date of birth'],
    ])('does not save %s as the date of death', async (value, message) => {
        const { table, edit, set } = await open();
        set(edit(), value);
        expect(table.findEditingCell()!.getElement()).toHaveTextContent(message);
    });
});
