import type { ReactNode } from 'react';
import './NoWrap.css';

/**
 * Keeps the content of a table cell on one line, badges included: CloudScape badges wrap their own text whenever the
 * cell gets narrow (as it does once the edit icon of an inline-editable cell shows), which makes the row jump. What no
 * longer fits is clipped by the cell instead, as with the table's `wrapLines={false}`.
 */
export function NoWrap({ children }: { children: ReactNode }) {
    return <span className="cultivate-nowrap">{children}</span>;
}

/** Inside NoWrap: text that shrinks, ending in an ellipsis, so that the badges beside it stay whole. */
export function NoWrapTruncate({ children, title }: { children: ReactNode; title?: string }) {
    return (
        <span className="cultivate-nowrap-truncate" title={title}>
            {children}
        </span>
    );
}
