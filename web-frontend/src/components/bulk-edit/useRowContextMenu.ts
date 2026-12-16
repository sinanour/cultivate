import { useCallback, useEffect, useRef, useState } from 'react';
import type { TableProps } from '@cloudscape-design/components/table';
import type { ContextMenuPosition, RowContextMenuState } from './RowContextMenu';

/** How long a finger has to rest on a row before its menu opens. */
const LONG_PRESS_MS = 500;
/** How far the finger may drift during a long press before it counts as scrolling. */
const LONG_PRESS_TOLERANCE_PX = 10;
/** Elements whose own context menu (copy, paste, spelling) matters more than the row's. */
const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

interface UseRowContextMenuOptions<T> {
    /** Whether rows have a context menu: when the table's rows can be selected and it has an "Actions" menu. */
    enabled: boolean;
    selectedItems: readonly T[];
    /** Makes the given items the selection. */
    onSelect: (items: T[]) => void;
    /** Identifies an item, to tell whether it is selected. */
    getId: (item: T) => string;
}

/**
 * Context menu for a table's rows. Right-clicking a row, pressing and holding it on a touch screen, or pressing the
 * context-menu key on one of its cells adds the row to the selection, unless it is already in it, and opens the table's "Actions"
 * menu at that spot.
 *
 * Spread `areaProps` on an element around the table, `onRowContextMenu` on the table, and pass `menu` to its
 * `BulkActions` or `SingleRowActions`, whose items the context menu shows.
 */
export function useRowContextMenu<T>({ enabled, selectedItems, onSelect, getId }: UseRowContextMenuOptions<T>) {
    const [position, setPosition] = useState<ContextMenuPosition | null>(null);
    // The element the latest context menu was opened on, to place a menu opened by the keyboard and to return focus to
    const targetRef = useRef<Element | null>(null);
    const nextIdRef = useRef(0);
    const areaRef = useLongPressContextMenu(enabled, targetRef);

    const onRowContextMenu = useCallback<NonNullable<TableProps<T>['onRowContextMenu']>>(
        (event) => {
            const { item, clientX, clientY } = event.detail;
            event.preventDefault();
            if (!selectedItems.some((selected) => getId(selected) === getId(item))) onSelect([...selectedItems, item]);

            // A menu opened by the keyboard has no pointer position: open it below the focused cell
            let x = clientX;
            let y = clientY;
            const target = targetRef.current;
            if (x === 0 && y === 0 && target) {
                const rect = target.getBoundingClientRect();
                x = rect.left;
                y = rect.bottom;
            }
            setPosition({ x, y, id: ++nextIdRef.current });
        },
        [selectedItems, onSelect, getId],
    );

    const onClose = useCallback((returnFocus: boolean) => {
        setPosition(null);
        const cell = targetRef.current?.closest<HTMLElement>('td, th');
        if (returnFocus && cell?.isConnected) {
            // The cell, or the control in it that CloudScape's keyboard navigation makes focusable
            const focusable = cell.matches('[tabindex]') ? cell : cell.querySelector<HTMLElement>('[tabindex="0"]');
            focusable?.focus();
        }
    }, []);

    return {
        areaProps: { ref: areaRef, className: 'cultivate-row-context-menu-area' },
        onRowContextMenu: enabled ? onRowContextMenu : undefined,
        menu: { position: enabled ? position : null, onClose } satisfies RowContextMenuState,
    };
}

/**
 * Records where each context menu opens in the area, lets editable fields keep the browser's own menu, and turns a
 * long press on a touch screen into a context menu: iOS does not fire `contextmenu` for one, Android does.
 */
function useLongPressContextMenu(enabled: boolean, targetRef: React.MutableRefObject<Element | null>) {
    const [area, setArea] = useState<HTMLElement | null>(null);

    useEffect(() => {
        if (!area || !enabled) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let start: { x: number; y: number } | null = null;
        // Whether this touch already opened a menu
        let opened = false;

        const cancel = () => {
            clearTimeout(timer);
            timer = undefined;
            start = null;
        };

        const onContextMenu = (event: MouseEvent) => {
            const target = event.target as Element;
            if (target.closest(EDITABLE)) {
                // Keep it from the table, which would replace the browser's menu
                event.stopPropagation();
                return;
            }
            if (event.isTrusted && opened) {
                // Android's own event for a long press that already opened the menu
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (event.isTrusted && timer !== undefined) {
                // The browser fired one for this long press first
                cancel();
                opened = true;
            }
            targetRef.current = target;
        };

        const onTouchStart = (event: TouchEvent) => {
            cancel();
            opened = false;
            const target = event.target as Element;
            if (event.touches.length !== 1 || !target.closest('tbody tr') || target.closest(EDITABLE)) return;
            const { clientX, clientY } = event.touches[0];
            start = { x: clientX, y: clientY };
            timer = setTimeout(() => {
                timer = undefined;
                opened = true;
                target.dispatchEvent(
                    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY, button: 2 }),
                );
            }, LONG_PRESS_MS);
        };

        const onTouchMove = (event: TouchEvent) => {
            const touch = event.touches[0];
            if (start && touch && Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > LONG_PRESS_TOLERANCE_PX) cancel();
        };

        const onTouchEnd = (event: TouchEvent) => {
            cancel();
            // Lifting the finger would otherwise click what it rested on: follow a link or toggle a checkbox
            if (opened && event.cancelable) event.preventDefault();
            opened = false;
        };

        area.addEventListener('contextmenu', onContextMenu, true);
        area.addEventListener('touchstart', onTouchStart, { passive: true });
        area.addEventListener('touchmove', onTouchMove, { passive: true });
        area.addEventListener('touchend', onTouchEnd);
        area.addEventListener('touchcancel', cancel);
        return () => {
            cancel();
            area.removeEventListener('contextmenu', onContextMenu, true);
            area.removeEventListener('touchstart', onTouchStart);
            area.removeEventListener('touchmove', onTouchMove);
            area.removeEventListener('touchend', onTouchEnd);
            area.removeEventListener('touchcancel', cancel);
        };
    }, [area, enabled, targetRef]);

    return setArea;
}
