import { useEffect, useRef } from 'react';
import './UndoIcon.css';

/**
 * Icon of the Undo item in the top navigation. TopNavigation has no disabled state for its items, so the icon
 * gives the item around it one, wherever TopNavigation puts it (the bar, or the menu it becomes on small screens).
 *
 * This is a bare svg (CloudScape's own "undo" drawing) because TopNavigation wraps it in an Icon: a second Icon inside
 * that one would add its padding twice and sit 2px lower than its neighbours.
 */
export function UndoIcon({ disabled, title }: { disabled: boolean; title: string }) {
    const ref = useRef<SVGSVGElement>(null);

    useEffect(() => {
        const item = ref.current?.closest('a, button');
        item?.setAttribute('aria-disabled', String(disabled));
        item?.setAttribute('title', title);
    }, [disabled, title]);

    return (
        <svg
            ref={ref}
            className={disabled ? 'undo-icon-disabled' : undefined}
            viewBox="0 0 16 16"
            xmlns="http://www.w3.org/2000/svg"
            focusable="false"
            aria-hidden="true"
        >
            <path d="M5 2 1 6l4 4" className="stroke-linejoin-round" />
            <path d="M1 6h9.5c2.49 0 4.5 2.01 4.5 4.5S12.99 15 10.5 15H8" className="stroke-linejoin-round" />
        </svg>
    );
}
