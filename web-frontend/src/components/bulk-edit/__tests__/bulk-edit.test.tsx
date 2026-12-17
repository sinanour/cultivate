import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import Input from '@cloudscape-design/components/input';
import { BulkEditModal, type BulkEditField } from '../BulkEditModal';
import { useBulkEdit } from '../useBulkEdit';
import { BulkEditService } from '../../../services/api/bulk-edit.service';

const filter = { selectedGeographicAreaId: 'area-1' as string | null };
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
    useGlobalGeographicFilter: () => filter,
}));
const showNotification = vi.fn();
vi.mock('../../../hooks/useNotification', () => ({
    useNotification: () => ({ showNotification }),
}));

interface Row {
    id: string;
    version: number;
    name: string;
}

const fields: Array<BulkEditField<{ name?: string; phone?: string }>> = [
    {
        id: 'name',
        label: 'Name',
        initialValue: '',
        render: (value, setValue) => <Input ariaLabel="name value" value={value} onChange={({ detail }) => setValue(detail.value)} />,
        toChanges: (value: string) => (value.trim() ? { name: value.trim() } : 'Enter a name'),
    },
    {
        id: 'phone',
        label: 'Phone',
        initialValue: '',
        render: (value, setValue) => <Input ariaLabel="phone value" value={value} onChange={({ detail }) => setValue(detail.value)} />,
        toChanges: (value: string) => ({ phone: value }),
    },
];

describe('BulkEditModal', () => {
    it('applies only the ticked fields', async () => {
        const onApply = vi.fn().mockResolvedValue(undefined);
        render(<BulkEditModal visible subject="2 venues" fields={fields} onDismiss={vi.fn()} onApply={onApply} />);

        const apply = screen.getByRole('button', { name: 'Apply to 2 venues' });
        expect(apply).toBeDisabled();

        fireEvent.click(screen.getByLabelText('Set name'));
        fireEvent.change(screen.getByLabelText('name value'), { target: { value: ' Hall ' } });
        fireEvent.click(apply);

        await waitFor(() => expect(onApply).toHaveBeenCalledWith({ name: 'Hall' }));
    });

    it('shows field errors and server errors without closing', async () => {
        const onApply = vi.fn().mockRejectedValue(new Error('2 records were changed by someone else'));
        render(<BulkEditModal visible subject="2 venues" fields={fields} onDismiss={vi.fn()} onApply={onApply} />);

        fireEvent.click(screen.getByLabelText('Set name'));
        fireEvent.click(screen.getByRole('button', { name: 'Apply to 2 venues' }));
        expect(await screen.findByText('Enter a name')).toBeInTheDocument();
        expect(onApply).not.toHaveBeenCalled();

        fireEvent.change(screen.getByLabelText('name value'), { target: { value: 'Hall' } });
        fireEvent.click(screen.getByRole('button', { name: 'Apply to 2 venues' }));
        expect(await screen.findByText('2 records were changed by someone else')).toBeInTheDocument();
    });
});

describe('useBulkEdit', () => {
    const rows: Row[] = [
        { id: 'a', version: 3, name: 'A' },
        { id: 'b', version: 7, name: 'B' },
    ];
    let queryClient: QueryClient;
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;

    beforeEach(() => {
        queryClient = new QueryClient();
        queryClient.setQueryData(['venues', 1], { data: rows, pagination: {} });
        filter.selectedGeographicAreaId = 'area-1';
        vi.restoreAllMocks();
    });

    it('saves with the rows’ versions and the global filter, and shows the saved rows at once', async () => {
        const update = vi
            .spyOn(BulkEditService, 'update')
            .mockResolvedValue({ updated: 2, items: [{ id: 'a', version: 4, name: 'Z' }, { id: 'b', version: 8, name: 'Z' }] });
        const { result } = renderHook(() => useBulkEdit<Row, 'venues'>({ entity: 'venues', queryKey: 'venues', resetOn: [1] }), { wrapper });

        await act(() => result.current.update(rows, { name: 'Z' }));

        expect(update).toHaveBeenCalledWith('venues', ['a', 'b'], { name: 'Z' }, { versions: { a: 3, b: 7 }, geographicAreaId: 'area-1' });
        expect(queryClient.getQueryData<{ data: Row[] }>(['venues', 1])!.data.map((r) => [r.name, r.version])).toEqual([
            ['Z', 4],
            ['Z', 8],
        ]);
    });

    it('clears the selection when the page, filters or global area change', () => {
        let page = 1;
        const { result, rerender } = renderHook(() => useBulkEdit<Row, 'venues'>({ entity: 'venues', queryKey: 'venues', resetOn: [page] }), {
            wrapper,
        });
        act(() => result.current.setSelectedItems(rows));
        expect(result.current.selectedItems).toHaveLength(2);

        page = 2;
        rerender();
        expect(result.current.selectedItems).toHaveLength(0);

        act(() => result.current.setSelectedItems(rows));
        filter.selectedGeographicAreaId = 'area-2';
        rerender();
        expect(result.current.selectedItems).toHaveLength(0);
    });

    it('keeps an inline edit open and reports why when saving fails', async () => {
        vi.spyOn(BulkEditService, 'update').mockRejectedValue(new Error('Not found in your geographic area'));
        const { result } = renderHook(() => useBulkEdit<Row, 'venues'>({ entity: 'venues', queryKey: 'venues', resetOn: [1] }), { wrapper });
        const submit = result.current.submitEdit({ name: (value) => ({ name: String(value) }) });

        await expect(submit(rows[0], { id: 'name', cell: () => null }, 'New')).rejects.toThrow('Not found');
        expect(showNotification).toHaveBeenCalledWith('error', 'Not found in your geographic area', 'Not saved');
        // Opening and closing a cell without a change saves nothing.
        await submit(rows[0], { id: 'name', cell: () => null }, undefined);
        expect(BulkEditService.update).toHaveBeenCalledTimes(1);
    });

    it('does not save a value its cell shows as invalid (CloudScape would)', async () => {
        const update = vi.spyOn(BulkEditService, 'update').mockResolvedValue({ updated: 1, items: [] });
        const { result } = renderHook(() => useBulkEdit<Row, 'venues'>({ entity: 'venues', queryKey: 'venues', resetOn: [1] }), { wrapper });
        const submit = result.current.submitEdit({ name: (value) => ({ name: String(value) }) });
        const column = { id: 'name', cell: () => null, editConfig: { editingCell: () => null, validation: () => 'Name is required' } };

        await expect(submit(rows[0], column, '')).rejects.toThrow();
        expect(update).not.toHaveBeenCalled();
    });
});
