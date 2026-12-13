import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUndo } from '../useUndo';
import { UndoService } from '../../services/api/undo.service';
import { asOneChange, changeGroupHeaders, trackRequest } from '../../utils/change-tracking';

const showNotification = vi.fn();
let role = 'EDITOR';
vi.mock('../useNotification', () => ({ useNotification: () => ({ showNotification }) }));
vi.mock('../useAuth', () => ({ useAuth: () => ({ user: { role } }) }));
vi.mock('../useConnectionStatus', () => ({ useConnectionStatus: () => ({ isOnline: true }) }));
vi.mock('../../services/api/undo.service', () => ({ UndoService: { getLatest: vi.fn(), undo: vi.fn() } }));

const getLatest = vi.mocked(UndoService.getLatest);
const undoOnServer = vi.mocked(UndoService.undo);
const change = (id: string) => ({ id, label: `Updated ${id}`, createdAt: '' });

function Page() {
    const { undo, canUndo, label, pageKey, confirmation } = useUndo();
    return (
        <>
            <button onClick={undo} disabled={!canUndo}>{label ?? 'Nothing'}</button>
            <input aria-label="Name" />
            <input aria-label="Select" type="checkbox" />
            <span data-testid="page">{pageKey}</span>
            <span data-testid="path">{useLocation().pathname}</span>
            {confirmation.visible && <button onClick={confirmation.onConfirm}>Confirm</button>}
        </>
    );
}

function renderPage(path = '/venues') {
    // The hook reads the location of the window, as the page may change while it waits
    window.history.replaceState(null, '', path);
    return render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MemoryRouter initialEntries={[path]}>
                <Page />
            </MemoryRouter>
        </QueryClientProvider>
    );
}

const press = (target: Element | Window, init: KeyboardEventInit = { key: 'z', metaKey: true }) => fireEvent.keyDown(target, init);

describe('useUndo', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        role = 'EDITOR';
        getLatest.mockResolvedValue(change('a'));
        undoOnServer.mockResolvedValue({ label: 'Updated a', removedIds: [] });
    });

    it('is disabled when there is nothing to undo', async () => {
        getLatest.mockResolvedValue(null);
        renderPage();
        await waitFor(() => expect(getLatest).toHaveBeenCalled());
        expect(screen.getByRole('button')).toBeDisabled();
        press(window);
        await act(async () => {});
        expect(undoOnServer).not.toHaveBeenCalled();
    });

    it('undoes the most recent change, then has nothing to undo', async () => {
        renderPage();
        const button = await screen.findByRole('button', { name: 'Updated a' });
        getLatest.mockResolvedValue(null);
        fireEvent.click(button);
        await waitFor(() => expect(showNotification).toHaveBeenCalledWith('success', 'Updated a', 'Undone'));
        expect(undoOnServer).toHaveBeenCalledExactlyOnceWith('a');
        expect(screen.getByRole('button', { name: 'Nothing' })).toBeDisabled();
    });

    it.each([
        ['Command-Z', { key: 'z', metaKey: true }, 1],
        ['Control-Z', { key: 'z', ctrlKey: true }, 1],
        ['Control-Z with Caps Lock', { key: 'Z', ctrlKey: true }, 1],
        ['Command-Shift-Z', { key: 'z', metaKey: true, shiftKey: true }, 0],
        ['Z', { key: 'z' }, 0],
    ])('responds to the keyboard: %s', async (_name, init, calls) => {
        renderPage();
        await screen.findByRole('button', { name: 'Updated a' });
        press(screen.getByLabelText('Select'), init); // focused after selecting rows; not a text field
        await act(async () => {});
        await waitFor(() => expect(undoOnServer).toHaveBeenCalledTimes(calls));
    });

    it('leaves the shortcut to text fields', async () => {
        renderPage();
        await screen.findByRole('button', { name: 'Updated a' });
        expect(press(screen.getByLabelText('Name'))).toBe(true); // not prevented
        await act(async () => {});
        expect(undoOnServer).not.toHaveBeenCalled();
    });

    it('waits for a change that is still being saved, and undoes that one', async () => {
        renderPage();
        await screen.findByRole('button', { name: 'Updated a' });
        let saved!: () => void;
        const saving = trackRequest('/venues/bulk', new Promise<void>((resolve) => (saved = resolve)));
        press(window);
        await act(async () => {});
        expect(undoOnServer).not.toHaveBeenCalled();

        getLatest.mockResolvedValue(change('b'));
        await act(async () => {
            saved();
            await saving;
        });
        await waitFor(() => expect(undoOnServer).toHaveBeenCalledExactlyOnceWith('b'));
    });

    it('says why a change could not be undone', async () => {
        undoOnServer.mockRejectedValue(new Error('Changed since'));
        renderPage();
        await screen.findByRole('button', { name: 'Updated a' });
        press(window);
        await waitFor(() => expect(showNotification).toHaveBeenCalledWith('error', 'Changed since', 'Could not undo'));
    });

    it('leaves the page of a record whose creation was undone', async () => {
        undoOnServer.mockResolvedValue({ label: 'Created a', removedIds: ['new-id'] });
        renderPage('/venues/new-id');
        await screen.findByRole('button', { name: 'Updated a' });
        press(window);
        await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/venues$/));
    });

    it('asks first on an edit page, then shows the page afresh', async () => {
        renderPage('/venues/some-id/edit');
        await screen.findByRole('button', { name: 'Updated a' });
        press(window);
        const confirm = await screen.findByRole('button', { name: 'Confirm' });
        expect(undoOnServer).not.toHaveBeenCalled();
        fireEvent.click(confirm);
        await waitFor(() => expect(screen.getByTestId('page')).toHaveTextContent('1'));
    });

    it('is not for users who cannot edit', async () => {
        role = 'READ_ONLY';
        renderPage();
        press(window);
        await act(async () => {});
        expect(getLatest).not.toHaveBeenCalled();
        expect(screen.getByRole('button')).toBeDisabled();
    });
});

describe('asOneChange', () => {
    it('marks the requests sent by the work with one group, even when it fails', async () => {
        const seen: unknown[] = [];
        await asOneChange(async () => {
            seen.push(changeGroupHeaders()['X-Change-Group']);
            await Promise.resolve();
            seen.push(changeGroupHeaders()['X-Change-Group']);
        });
        expect(seen[0]).toBeTruthy();
        expect(seen[1]).toBe(seen[0]);
        expect(changeGroupHeaders()).toEqual({});

        await expect(asOneChange(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
        expect(changeGroupHeaders()).toEqual({});
    });
});
