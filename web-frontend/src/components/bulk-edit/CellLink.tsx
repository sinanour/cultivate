import type { ReactNode } from 'react';
import './CellLink.css';

/**
 * Wraps links (and other interactive content) inside an inline-editable table cell, so that clicking the link
 * follows it while a click elsewhere in the cell, or on its edit (pencil) button, still starts editing.
 *
 * Two things stand in a link's way in an editable CloudScape cell:
 * - the cell's focus-ring overlay, which covers the link as soon as it gains focus (made click-through in
 *   CellLink.css), and
 * - the cell's click handler, which starts editing; the click is stopped here so it never reaches the cell.
 * Pressing Enter on a focused link fires a click on the link too, so the keyboard behaves the same way.
 */
export function CellLink({ children }: { children: ReactNode }) {
    return (
        <span className="cultivate-cell-link" onClick={(event) => event.stopPropagation()}>
            {children}
        </span>
    );
}
