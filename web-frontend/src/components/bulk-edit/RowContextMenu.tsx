import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import ButtonDropdown, { type ButtonDropdownProps } from '@cloudscape-design/components/button-dropdown';
import './RowContextMenu.css';

/** Where to open a row's context menu, in viewport coordinates. Each opening has its own id. */
export interface ContextMenuPosition {
    x: number;
    y: number;
    id: number;
}

/** A context menu for an "Actions" menu to open as well, at `position`, while that is set. */
export interface RowContextMenuState {
    position: ContextMenuPosition | null;
    /** Called once the menu has closed. `returnFocus` is set when it closed by the keyboard and nothing else took focus. */
    onClose: (returnFocus: boolean) => void;
}

interface ContextMenuDropdownProps {
    menu: RowContextMenuState;
    items: ButtonDropdownProps.Items;
    onItemClick: ButtonDropdownProps['onItemClick'];
    ariaLabel: string;
}

/**
 * An "Actions" menu that opens at a point instead of below a button. CloudScape has no context menu, and its menus
 * only open from their own button, so this places an invisible one at the point and opens it.
 */
export function ContextMenuDropdown({ menu, items, onItemClick, ariaLabel }: ContextMenuDropdownProps) {
    if (!menu.position) return null;
    return (
        <OpenDropdown
            key={menu.position.id}
            x={menu.position.x}
            y={menu.position.y}
            items={items}
            onItemClick={onItemClick}
            onClose={menu.onClose}
            ariaLabel={ariaLabel}
        />
    );
}

interface OpenDropdownProps extends Omit<ContextMenuDropdownProps, 'menu'> {
    x: number;
    y: number;
    onClose: RowContextMenuState['onClose'];
}

function OpenDropdown({ x, y, items, onItemClick, onClose, ariaLabel }: OpenDropdownProps) {
    const anchorRef = useRef<HTMLDivElement>(null);
    const itemClickedRef = useRef(false);
    const openedRef = useRef(false);
    const onCloseRef = useRef(onClose);
    useLayoutEffect(() => {
        onCloseRef.current = onClose;
    });

    useLayoutEffect(() => {
        const anchor = anchorRef.current;
        const trigger = anchor?.querySelector('button');
        if (!anchor || !trigger) return;
        let closed = false;
        const observer = new MutationObserver(() => {
            if (closed || trigger.getAttribute('aria-expanded') === 'true') return;
            closed = true;
            // Escape returns focus to the hidden button, which is about to go
            onCloseRef.current(!itemClickedRef.current && anchor.contains(document.activeElement));
        });
        observer.observe(trigger, { attributes: true, attributeFilter: ['aria-expanded'] });
        // Once only: StrictMode runs this twice, and a second click would close the menu again
        if (!openedRef.current) {
            openedRef.current = true;
            trigger.click();
        }
        return () => observer.disconnect();
    }, []);

    return createPortal(
        <div
            ref={anchorRef}
            className="cultivate-context-menu-anchor"
            style={{ left: x + window.scrollX, top: y + window.scrollY }}
        >
            <ButtonDropdown
                variant="icon"
                expandToViewport
                ariaLabel={ariaLabel}
                items={items}
                onItemClick={(event) => {
                    itemClickedRef.current = true;
                    onItemClick?.(event);
                }}
            />
        </div>,
        document.body,
    );
}
