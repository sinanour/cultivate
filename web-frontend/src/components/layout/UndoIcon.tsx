import { useEffect, useRef } from 'react';
import './UndoIcon.css';

/**
 * Icon of the Undo item in the top navigation, which becomes Redo once the change was undone: the same arrow, mirrored.
 * TopNavigation has no disabled state for its items, so the icon
 * gives the item around it one, wherever TopNavigation puts it (the bar, or the menu it becomes on small screens).
 *
 * This is a bare svg because TopNavigation wraps it in an Icon: a second Icon inside that one would add its padding
 * twice and sit 2px lower than its neighbours. The drawing is CloudScape's own "undo" with a loop 1px less tall, as
 * the original reaches the bottom of its box but not the top, and so looks lower than the icons next to it.
 */
export function UndoIcon({ disabled, title, redo = false }: { disabled: boolean; title: string; redo?: boolean }) {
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
            <g transform={redo ? 'matrix(-1 0 0 1 16 0)' : undefined}>
                <path d="M5 2 1 6l4 4" className="stroke-linejoin-round" />
                <path d="M1 6h10c2.21 0 4 1.79 4 4s-1.79 4-4 4H8" className="stroke-linejoin-round" />
            </g>
        </svg>
    );
}
