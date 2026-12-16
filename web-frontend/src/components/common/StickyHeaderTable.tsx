import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';
import Table, { type TableProps } from '@cloudscape-design/components/table';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import './StickyHeaderTable.css';

// CloudScape's own mobile breakpoint, which differs from BREAKPOINTS.mobile
const CLOUDSCAPE_MOBILE = '(max-width: 688px)';

/** Distance from the top of the window to the bottom of the AppLayout bars that stay there while scrolling */
function getPageBarsBottom(bars: HTMLElement[]): number {
  return bars.reduce((bottom, bar) => {
    const { position, top } = getComputedStyle(bar);
    return position === 'sticky' ? Math.max(bottom, (parseFloat(top) || 0) + bar.getBoundingClientRect().height) : bottom;
  }, 0);
}

/**
 * F2 starts editing the inline-editable cell that holds the focus, as in a spreadsheet. CloudScape starts editing
 * when the cell is clicked (for a cell that cannot be edited, the click shows why), so F2 clicks it.
 */
function editFocusedCell(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'F2' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  // CloudScape marks every editable cell, the ones whose editing is disabled included, with this attribute
  const cell = (event.target as HTMLElement).closest<HTMLElement>('td[data-inline-editing-active]');
  if (!cell || !event.currentTarget.contains(cell) || cell.dataset.inlineEditingActive === 'true') return;
  event.preventDefault();
  cell.click();
}

/**
 * CloudScape Table whose column headers stay visible below the page's top bars while the page scrolls. The table's title,
 * actions, filter and pagination scroll away.
 *
 * On narrow screens CloudScape does this by itself. On wider ones it keeps the whole table header visible, so the offset
 * is reduced by the height of everything above the column headers. If that part cannot be found (it is CloudScape's
 * internal markup), the whole table header stays visible.
 *
 * The arrow keys move between cells, which makes the table a single tab stop. Interactive cell content has to be a
 * CloudScape component to be reachable this way. F2 edits the focused cell (see editFocusedCell).
 */
export function StickyHeaderTable<T>(props: Omit<TableProps<T>, 'stickyHeader' | 'stickyHeaderVerticalOffset'>) {
  const rootRef = useRef<HTMLDivElement>(null);
  const isCloudscapeMobile = useMediaQuery(CLOUDSCAPE_MOBILE);
  const [offset, setOffset] = useState(0);

  useLayoutEffect(() => {
    // The visible column headers are a copy of the table's own, placed right after the title and filter
    const columnHeaders = rootRef.current?.querySelector('[aria-hidden="true"]:has(> table)');
    const tools = columnHeaders?.previousElementSibling;
    const bars = Array.from(document.querySelectorAll<HTMLElement>('[data-page-bar]'));

    const update = () => {
      const toolsHeight = isCloudscapeMobile ? 0 : (tools?.getBoundingClientRect().height ?? 0);
      setOffset(getPageBarsBottom(bars) - toolsHeight);
    };
    update();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    [...bars, ...(tools ? [tools] : [])].forEach((element) => observer.observe(element, { box: 'border-box' }));
    return () => observer.disconnect();
  }, [isCloudscapeMobile]);

  return (
    <div ref={rootRef} className="cultivate-sticky-header-table" onKeyDown={editFocusedCell}>
      <Table enableKeyboardNavigation {...props} stickyHeader stickyHeaderVerticalOffset={offset} />
    </div>
  );
}
