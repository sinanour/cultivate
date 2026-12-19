import { useCallback, type ReactNode } from 'react';
import Table, { type TableProps } from '@cloudscape-design/components/table';
import Badge from '@cloudscape-design/components/badge';
import Button from '@cloudscape-design/components/button';
import ButtonDropdown from '@cloudscape-design/components/button-dropdown';
import Link from '@cloudscape-design/components/link';
import type { Venue } from '../../types';
import { formatDate } from '../../utils/date.utils';
import { toApiDate } from '../../utils/assignment-period.utils';
import { useAuth } from '../../hooks/useAuth';
import { VenueDisplay } from '../common/VenueDisplay';
import { CellLink } from '../bulk-edit/CellLink';
import { customEdit, dateEdit, textEdit, textValue, toDay } from '../bulk-edit/inlineEditors';
import { VenuePicker } from '../bulk-edit/pickers';
import { saveRecord, useAssociatedEdits } from '../bulk-edit/useAssociatedEdits';
import './VenueHistoryTable.css';

export interface VenueHistoryRecord {
    id: string;
    venueId: string;
    venue?: Venue;
    /** Null for the record that holds from the start (of the activity, or of the participant's known addresses). */
    effectiveFrom: string | null;
}

/** A change to a history record: another venue, or another date (null for none). */
export interface VenueHistoryChanges {
    venueId?: string;
    effectiveFrom?: string | null;
}

export interface VenueHistoryEditing<R extends VenueHistoryRecord> {
    /** Saves a change to a record of the history (or, while its owner is being created, keeps it with the form). */
    onUpdate: (record: R, changes: VenueHistoryChanges) => Promise<unknown>;
    /** Reloads the history once a change is saved. */
    refresh: () => Promise<unknown>;
    /** Called with a venue saved from the Address column, for tables that do not reload from the server. */
    onVenueSaved?: (venue: Venue) => void;
}

interface VenueHistoryTableProps<R extends VenueHistoryRecord> {
    records: R[];
    header?: ReactNode;
    loading?: boolean;
    loadingText?: string;
    variant?: TableProps.Variant;
    empty: ReactNode;
    /** Shown instead of the date of the record without one. */
    undated: ReactNode;
    /** Default width of the Effective From column: room for `undated` and the edit icon beside it. */
    effectiveFromWidth?: number;
    /** Says, below the date editor, what leaving the date empty means. */
    undatedHint: string;
    /** Why a second record cannot be left without a date. */
    duplicateUndated: string;
    /** Inline editing, for editors. */
    editing?: VenueHistoryEditing<R>;
    /** Row actions. Without onEdit, the row offers Remove alone. */
    onEdit?: (record: R) => void;
    onDelete?: (record: R) => void;
    actionsDisabled?: boolean;
    actionsLabel: string;
}

/** Most recent first; the record without a date is the oldest, so the current venue always comes first. */
function sortVenueHistory<R extends VenueHistoryRecord>(records: R[]): R[] {
    return [...records].sort((a, b) => {
        if (!a.effectiveFrom && !b.effectiveFrom) return 0;
        if (!a.effectiveFrom) return 1;
        if (!b.effectiveFrom) return -1;
        return new Date(b.effectiveFrom).getTime() - new Date(a.effectiveFrom).getTime();
    });
}

/**
 * The venues an activity has taken place at, or a participant has lived at, over time. For editors, the Venue column
 * looks up another venue for a record, the Address column edits the venue itself (so the change shows wherever the
 * venue does), and Effective From edits the date the record starts.
 */
export function VenueHistoryTable<R extends VenueHistoryRecord>({
    records,
    header,
    loading = false,
    loadingText,
    variant,
    empty,
    undated,
    effectiveFromWidth = 180,
    undatedHint,
    duplicateUndated,
    editing,
    onEdit,
    onDelete,
    actionsDisabled,
    actionsLabel,
}: VenueHistoryTableProps<R>) {
    const { user } = useAuth();
    const role = user?.role || 'READ_ONLY';
    const sorted = sortVenueHistory(records);
    const refresh = useCallback(() => editing?.refresh() ?? Promise.resolve(), [editing]);
    const submitEdit = useAssociatedEdits<R>({ refresh });

    const dateTaken = (record: R, day: string) =>
        records.some((r) => r.id !== record.id && (day ? toDay(r.effectiveFrom) === day : r.effectiveFrom === null));

    const dateEditor = dateEdit<R>('Effective from', (r) => r.effectiveFrom, {
        constraintText: () => undatedHint,
        validate: (v, r) => (dateTaken(r, v) ? 'Another record already starts on this date' : undefined),
    });

    const columnDefinitions: TableProps.ColumnDefinition<R>[] = [
        {
            id: 'venue',
            header: 'Venue',
            width: 320, // room for a venue name, the Current badge and the edit icon
            minWidth: 240, // room for the venue lookup
            cell: (item) => {
                const name = item.venue
                    ? role === 'PII_RESTRICTED'
                        ? item.venue.address
                        : item.venue.name || item.venue.address
                    : role === 'PII_RESTRICTED'
                      ? item.venueId
                      : 'Unknown Venue';
                // One line: a long name is cut short with an ellipsis rather than pushing the badge onto a new line.
                return (
                    <span className="venue-history-venue-cell">
                        <span className="venue-history-venue-name" title={name}>
                            <CellLink>
                                <Link href={`/venues/${item.venueId}`}>
                                    {item.venue ? <VenueDisplay venue={item.venue} currentUserRole={role} /> : name}
                                </Link>
                            </CellLink>
                        </span>
                        {sorted[0] === item && <Badge color="green">Current</Badge>}
                    </span>
                );
            },
            editConfig: editing
                ? customEdit<R>(
                      'Venue',
                      (r) => r.venueId,
                      (value, setValue, r) => (
                          <VenuePicker value={value} onChange={setValue} initialLabel={r.venue?.name} inTableCell />
                      ),
                      { required: true },
                  )
                : undefined,
        },
        {
            id: 'address',
            header: 'Address',
            width: 320,
            cell: (item) => item.venue?.address || 'N/A',
            editConfig: editing
                ? {
                      ...textEdit<R>('Address', (r) => r.venue?.address, { required: true, maxLength: 500 }),
                      disabledReason: (r) => (r.venue ? undefined : 'The venue of this record is not known.'),
                  }
                : undefined,
        },
        {
            id: 'effectiveFrom',
            header: 'Effective From',
            width: effectiveFromWidth,
            minWidth: 160,
            cell: (item) => (item.effectiveFrom ? formatDate(item.effectiveFrom) : undated),
            editConfig: editing
                ? {
                      ...dateEditor,
                      // An empty date is valid unless another record already has none.
                      validation: (r, value) =>
                          dateEditor.validation?.(r, value) ??
                          (value === '' && dateTaken(r, '') ? duplicateUndated : undefined),
                  }
                : undefined,
        },
    ];

    if (onDelete) {
        columnDefinitions.push({
            id: 'actions',
            header: 'Actions',
            width: 160,
            minWidth: 160,
            cell: (item) =>
                onEdit ? (
                    <ButtonDropdown
                        variant="normal"
                        expandToViewport
                        mainAction={{ text: 'Edit', onClick: () => onEdit(item) }}
                        items={[{ id: 'remove', text: 'Remove', iconName: 'remove' }]}
                        onItemClick={() => onDelete(item)}
                        ariaLabel={actionsLabel}
                        disabled={actionsDisabled}
                    />
                ) : (
                    <Button
                        iconName="remove"
                        formAction="none"
                        onClick={() => onDelete(item)}
                        disabled={actionsDisabled}
                        ariaLabel={actionsLabel}
                    >
                        Remove
                    </Button>
                ),
        });
    }

    return (
        <Table<R>
            header={header}
            wrapLines={false}
            resizableColumns
            variant={variant}
            columnDefinitions={columnDefinitions}
            submitEdit={
                editing
                    ? submitEdit({
                          venue: (value, r) =>
                              value && value !== r.venueId ? editing.onUpdate(r, { venueId: String(value) }) : undefined,
                          address: (value, r) =>
                              r.venue
                                  ? saveRecord('venues', r.venue, { address: textValue(value) }).then((venue) =>
                                        editing.onVenueSaved?.(venue),
                                    )
                                  : undefined,
                          effectiveFrom: (value, r) =>
                              String(value) === toDay(r.effectiveFrom)
                                  ? undefined
                                  : editing.onUpdate(r, { effectiveFrom: toApiDate(String(value)) }),
                      })
                    : undefined
            }
            items={sorted}
            trackBy="id"
            loading={loading}
            loadingText={loadingText}
            empty={empty}
        />
    );
}
