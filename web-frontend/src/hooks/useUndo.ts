import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { UndoService } from '../services/api/undo.service';
import { changesSettled, onDataChanged } from '../utils/change-tracking';
import { isEditingText, isModalOpen, isUndoShortcut } from '../utils/keyboard.utils';
import { useConnectionStatus } from './useConnectionStatus';
import { useNotification } from './useNotification';
import { usePermissions } from './usePermissions';

const UNDO_KEY = ['undo'];

const EDIT_PAGE = /^\/(participants|activities|venues|geographic-areas)\/[^/]+\/edit\/?$/;
/** Pages that show copies of the data they loaded, so refreshing the queries alone would not update them. */
const COPIES_DATA = [EDIT_PAGE, /^\/geographic-areas\/?$/, /^\/map\b/, /^\/analytics\b/];

/**
 * Undoes the user's most recent change, from the top navigation or with Command-Z / Control-Z.
 *
 * The server remembers the change (see UndoService in the API), so it can be undone after a page reload and from
 * any tab. While the user types in a field, the shortcut keeps its usual meaning there.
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
    const [undoing, setUndoing] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [pageKey, setPageKey] = useState(0);

    const { data: change } = useQuery({
        queryKey: UNDO_KEY,
        queryFn: () => UndoService.getLatest(),
        enabled: isEditor,
        refetchOnWindowFocus: 'always', // the last change may have been made in another tab
    });

    useEffect(() => onDataChanged(() => void queryClient.invalidateQueries({ queryKey: UNDO_KEY })), [queryClient]);

    const perform = useCallback(async () => {
        if (busy.current) return;
        busy.current = true;
        setUndoing(true);
        setConfirming(false);
        try {
            // A change that is still being saved is the most recent one
            await changesSettled();
            const latest = await queryClient.fetchQuery({
                queryKey: UNDO_KEY,
                queryFn: () => UndoService.getLatest(),
                staleTime: Infinity, // only refetches when a change has made it out of date
            });
            if (!latest) return;
            const { label, removedIds } = await UndoService.undo(latest.id);
            queryClient.setQueryData(UNDO_KEY, null);

            const { pathname } = window.location;
            if (removedIds.some((id) => pathname.includes(id))) {
                await navigate(`/${pathname.split('/')[1]}`, { replace: true });
                void queryClient.invalidateQueries();
            } else {
                await queryClient.invalidateQueries();
                if (COPIES_DATA.some((page) => page.test(pathname))) setPageKey((key) => key + 1);
            }
            showNotification('success', label, 'Undone');
        } catch (error) {
            showNotification('error', error instanceof Error ? error.message : 'Something went wrong', 'Could not undo');
            void queryClient.invalidateQueries(); // someone else may have changed what the page shows
        } finally {
            busy.current = false;
            setUndoing(false);
        }
    }, [navigate, queryClient, showNotification]);

    const available = isEditor && isOnline && !undoing;
    const isEditPage = EDIT_PAGE.test(location.pathname);

    /** Undo, first asking on pages where that discards what the user has typed but not saved. */
    const undo = useCallback(() => {
        if (!available) return;
        if (isEditPage) {
            if (change) setConfirming(true);
        } else {
            void perform();
        }
    }, [available, change, isEditPage, perform]);

    useEffect(() => {
        if (!isEditor) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (!isUndoShortcut(event) || event.defaultPrevented || isEditingText(event.target) || isModalOpen()) return;
            event.preventDefault();
            if (!event.repeat) undo();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isEditor, undo]);

    return {
        undo,
        canUndo: available && !!change,
        label: change?.label,
        /** Changes when the page must be shown afresh: use it as the key of the page. */
        pageKey,
        confirmation: {
            visible: confirming,
            onConfirm: () => void perform(),
            onCancel: () => setConfirming(false),
        },
    };
}
