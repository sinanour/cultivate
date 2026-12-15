import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { type UndoAction, UndoService } from '../services/api/undo.service';
import { changesSettled, onDataChanged } from '../utils/change-tracking';
import { isEditingText, isModalOpen, isRedoShortcut, isUndoShortcut } from '../utils/keyboard.utils';
import { useConnectionStatus } from './useConnectionStatus';
import { useNotification } from './useNotification';
import { usePermissions } from './usePermissions';

const UNDO_KEY = ['undo'];

const EDIT_PAGE = /^\/(participants|activities|venues|geographic-areas)\/[^/]+\/edit\/?$/;
/** Pages that show copies of the data they loaded, so refreshing the queries alone would not update them. */
const COPIES_DATA = [EDIT_PAGE, /^\/geographic-areas\/?$/, /^\/map\b/, /^\/analytics\b/];

/**
 * Undoes the user's most recent change, from the top navigation or with Command-Z / Control-Z, and redoes it once
 * undone, from the same item or with Command-Shift-Z / Control-Shift-Z. There is one level of each.
 *
 * The server remembers the change (see UndoService in the API), so it can be undone after a page reload and from
 * any tab. While the user types in a field, the shortcuts keep their usual meaning there.
 */
export function useUndo() {
    const { canEdit } = usePermissions();
    const { isOnline } = useConnectionStatus();
    const { showNotification } = useNotification();
    const queryClient = useQueryClient();
    const location = useLocation();
    const navigate = useNavigate();
    const isEditor = canEdit();
    const busy = useRef(false);
    const [working, setWorking] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [pageKey, setPageKey] = useState(0);

    const { data: change } = useQuery({
        queryKey: UNDO_KEY,
        queryFn: () => UndoService.getLatest(),
        enabled: isEditor,
        refetchOnWindowFocus: 'always', // the last change may have been made in another tab
    });
    /** What the item in the top navigation does: redo once the change was undone, else undo. */
    const action: UndoAction = change?.action ?? 'undo';

    useEffect(() => onDataChanged(() => void queryClient.invalidateQueries({ queryKey: UNDO_KEY })), [queryClient]);

    const perform = useCallback(
        async (requested: UndoAction) => {
            if (busy.current) return;
            busy.current = true;
            setWorking(true);
            setConfirming(false);
            const undoing = requested === 'undo';
            try {
                // A change that is still being saved is the most recent one
                await changesSettled();
                const latest = await queryClient.fetchQuery({
                    queryKey: UNDO_KEY,
                    queryFn: () => UndoService.getLatest(),
                    staleTime: Infinity, // only refetches when a change has made it out of date
                });
                if (latest?.action !== requested) return;
                const { label, removedIds, next } = await (undoing ? UndoService.undo(latest.id) : UndoService.redo(latest.id));
                queryClient.setQueryData(UNDO_KEY, next);

                const { pathname } = window.location;
                const refresh = () => queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== UNDO_KEY[0] });
                if (removedIds.some((id) => pathname.includes(id))) {
                    await navigate(`/${pathname.split('/')[1]}`, { replace: true });
                    void refresh();
                } else {
                    await refresh();
                    if (COPIES_DATA.some((page) => page.test(pathname))) setPageKey((key) => key + 1);
                }
                showNotification('success', label, undoing ? 'Undone' : 'Redone');
            } catch (error) {
                showNotification('error', error instanceof Error ? error.message : 'Something went wrong', undoing ? 'Could not undo' : 'Could not redo');
                void queryClient.invalidateQueries(); // someone else may have changed what the page shows
            } finally {
                busy.current = false;
                setWorking(false);
            }
        },
        [navigate, queryClient, showNotification]
    );

    const available = isEditor && isOnline && !working;
    const isEditPage = EDIT_PAGE.test(location.pathname);

    /** Undo or redo, first asking on pages where that discards what the user has typed but not saved. */
    const run = useCallback(
        (requested: UndoAction) => {
            if (!available || change?.action !== requested) return;
            if (isEditPage) setConfirming(true);
            else void perform(requested);
        },
        [available, change, isEditPage, perform]
    );

    useEffect(() => {
        if (!isEditor) return;
        const onKeyDown = (event: KeyboardEvent) => {
            const requested: UndoAction | null = isUndoShortcut(event) ? 'undo' : isRedoShortcut(event) ? 'redo' : null;
            if (!requested || event.defaultPrevented || isEditingText(event.target) || isModalOpen()) return;
            event.preventDefault();
            if (!event.repeat) run(requested);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isEditor, run]);

    return {
        /** Undo the change, or redo it once undone: what the item in the top navigation does. */
        run: useCallback(() => run(action), [run, action]),
        /** `undo`, or `redo` once the change was undone. */
        action,
        enabled: available && !!change,
        label: change?.label,
        /** Changes when the page must be shown afresh: use it as the key of the page. */
        pageKey,
        confirmation: {
            visible: confirming,
            onConfirm: () => void perform(action),
            onCancel: () => setConfirming(false),
        },
    };
}
