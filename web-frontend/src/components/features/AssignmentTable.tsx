import { useCallback, type ReactNode } from 'react';
import Table, { type TableProps } from '@cloudscape-design/components/table';
import Badge from '@cloudscape-design/components/badge';
import ButtonDropdown from '@cloudscape-design/components/button-dropdown';
import Link from '@cloudscape-design/components/link';
import type { Assignment, Participant } from '../../types';
import type { AssignmentUpdateData } from '../../services/api/assignment.service';
import { useAuth } from '../../hooks/useAuth';
import { ParticipantDisplay } from '../common/ParticipantDisplay';
import { CellLink } from '../bulk-edit/CellLink';
import { customEdit, dateEdit, optionalText, textEdit, toDay } from '../bulk-edit/inlineEditors';
import { ParticipantPicker, RolePicker } from '../bulk-edit/pickers';
import { participantChanges, participantEdits } from '../bulk-edit/recordColumns';
import { saveRecord, useAssociatedEdits, type SaveCell } from '../bulk-edit/useAssociatedEdits';
import { renderPopulationBadges } from '../../utils/population-badge.utils';
import { formatDate } from '../../utils/date.utils';
import {
    formatJoinedDate,
    formatLeftDate,
    hasLeftActivity,
    isPastParticipant,
    toApiDate,
    validateAssignmentPeriod,
} from '../../utils/assignment-period.utils';
import styles from './ActivityDetail.module.scss';
import { NoWrap } from '../common/NoWrap';

interface ActivityBounds {
    startDate?: string | null;
    endDate?: string | null;
}

export interface AssignmentEditing {
    /** Saves a change to an assignment (or, while the activity is being created, keeps it with the form). */
    onUpdate: (assignment: Assignment, changes: AssignmentUpdateData) => Promise<unknown>;
    /** Reloads the assignments once a change is saved. */
    refresh: () => Promise<unknown>;
    /** Called with a participant saved from one of their columns, for tables that do not reload from the server. */
    onParticipantSaved?: (participant: Participant) => void;
}

interface AssignmentTableProps {
    assignments: Assignment[];
    /** The activity's dates; the end date is null while it is ongoing. */
    activity: ActivityBounds;
    header?: ReactNode;
    loading?: boolean;
    variant?: TableProps.Variant;
    empty: ReactNode;
    /** Inline editing, for editors. */
    editing?: AssignmentEditing;
    onEdit?: (assignment: Assignment) => void;
    onDelete?: (assignment: Assignment) => void;
    actionsDisabled?: boolean;
}

const participantFields = participantEdits<Assignment>((a) => a.participant);
const withParticipant = (config: TableProps.EditConfig<Assignment>): TableProps.EditConfig<Assignment> => ({
    ...config,
    disabledReason: (a) => (a.participant ? undefined : 'The details of this participant are not available.'),
});

/**
 * The participants assigned to an activity, one row per participation period, on the activity's view and edit pages.
 * Past participants (who left, or died) are greyed out. For editors, the Participant column moves the assignment to
 * another participant; Age Cohort, Email and Phone edit the participant; Role, Joined, Left and Notes edit the
 * assignment.
 */
export function AssignmentTable({
    assignments,
    activity,
    header,
    loading,
    variant,
    empty,
    editing,
    onEdit,
    onDelete,
    actionsDisabled,
}: AssignmentTableProps) {
    const { user } = useAuth();
    const refresh = useCallback(() => editing?.refresh() ?? Promise.resolve(), [editing]);
    const submitEdit = useAssociatedEdits<Assignment>({ refresh });

    const pastLinkClassNames = (item: Assignment) => (isPastParticipant(item, activity) ? { root: styles.pastLink } : undefined);
    const renderText = (item: Assignment, text: string) =>
        isPastParticipant(item, activity) ? <span className={styles.pastText}>{text}</span> : text;

    /** What would be wrong with the assignment after a change, as the server would see it. */
    const periodErrors = (item: Assignment, change: Partial<Record<'participantId' | 'roleId' | 'effectiveFrom' | 'effectiveTo', string>>) =>
        validateAssignmentPeriod(
            {
                participantId: item.participantId,
                roleId: item.roleId,
                effectiveFrom: toDay(item.effectiveFrom),
                effectiveTo: toDay(item.effectiveTo),
                ...change,
            },
            assignments,
            activity,
            item.id,
        );

    const periodEdit = (label: string, field: 'effectiveFrom' | 'effectiveTo', hint: string): TableProps.EditConfig<Assignment> => {
        const config = dateEdit<Assignment>(label, (a) => a[field], { constraintText: () => hint });
        return {
            ...config,
            validation: (item, value) => {
                const error = config.validation?.(item, value);
                if (error || value === undefined) return error;
                const errors = periodErrors(item, { [field]: String(value) });
                return errors.effectiveFrom ?? errors.effectiveTo ?? errors.duplicate;
            },
        };
    };

    const start = formatDate(activity.startDate);
    const end = formatDate(activity.endDate);

    const saveParticipant =
        (column: keyof typeof participantChanges): SaveCell<Assignment> =>
        (value, item) => {
            const changes = item.participant && participantChanges[column](value, item.participant);
            return item.participant && changes
                ? saveRecord('participants', item.participant, changes).then((saved) => editing?.onParticipantSaved?.(saved))
                : undefined;
        };
    const update = (item: Assignment, changes: AssignmentUpdateData) => editing!.onUpdate(item, changes);

    const columnDefinitions: TableProps.ColumnDefinition<Assignment>[] = [
        {
            id: 'participant',
            header: 'Participant',
            width: 240,
            minWidth: 240, // room for the participant lookup
            cell: (item) => {
                // For PII_RESTRICTED users, show the participant ID if the name is withheld
                const display = item.participant ? (
                    <ParticipantDisplay participant={item.participant} currentUserRole={user?.role || 'READ_ONLY'} />
                ) : user?.role === 'PII_RESTRICTED' ? (
                    item.participantId
                ) : (
                    'Unknown'
                );
                return (
                    <CellLink>
                        <Link href={`/participants/${item.participantId}`} styleClassNames={pastLinkClassNames(item)}>
                            {isPastParticipant(item, activity) ? <span className={styles.pastName}>{display}</span> : display}
                        </Link>
                    </CellLink>
                );
            },
            editConfig: editing
                ? (() => {
                      const config = customEdit<Assignment>(
                          'Participant',
                          (a) => a.participantId,
                          (value, setValue, a) => (
                              <ParticipantPicker value={value} onChange={setValue} initialLabel={a.participant?.name} inTableCell />
                          ),
                          { required: true },
                      );
                      return {
                          ...config,
                          validation: (item, value) =>
                              config.validation?.(item, value) ??
                              (value ? periodErrors(item, { participantId: String(value) }).duplicate : undefined),
                      };
                  })()
                : undefined,
        },
        {
            id: 'ageCohort',
            header: 'Age Cohort',
            width: 160,
            cell: (item) => renderText(item, item.participant?.ageCohort || 'Unknown'),
            editConfig: editing ? withParticipant(participantFields.ageCohort) : undefined,
        },
        {
            id: 'populations',
            header: 'Populations',
            width: 240,
            minWidth: 240, // room for the population picker
            cell: (item) =>
                item.participant?.populations?.length ? (
                    <NoWrap>{renderPopulationBadges(item.participant.populations, false)}</NoWrap>
                ) : (
                    renderText(item, '-')
                ),
            editConfig: editing ? withParticipant(participantFields.populations) : undefined,
        },
        {
            id: 'email',
            header: 'Email',
            width: 240,
            cell: (item) =>
                item.participant?.email ? (
                    <CellLink>
                        <Link href={`mailto:${item.participant.email}`} external styleClassNames={pastLinkClassNames(item)}>
                            {item.participant.email}
                        </Link>
                    </CellLink>
                ) : (
                    renderText(item, '-')
                ),
            editConfig: editing ? withParticipant(participantFields.email) : undefined,
        },
        {
            id: 'phone',
            header: 'Phone',
            width: 160,
            cell: (item) =>
                item.participant?.phone ? (
                    <CellLink>
                        <Link href={`tel:${item.participant.phone}`} external styleClassNames={pastLinkClassNames(item)}>
                            {item.participant.phone}
                        </Link>
                    </CellLink>
                ) : (
                    renderText(item, '-')
                ),
            editConfig: editing ? withParticipant(participantFields.phone) : undefined,
        },
        {
            id: 'role',
            header: 'Role',
            width: 180,
            minWidth: 180,
            cell: (item) => renderText(item, item.role?.name || '-'),
            editConfig: editing
                ? (() => {
                      const config = customEdit<Assignment>(
                          'Role',
                          (a) => a.roleId,
                          (value, setValue) => <RolePicker value={value} onChange={setValue} autoFocus />,
                          { required: true },
                      );
                      return {
                          ...config,
                          validation: (item, value) =>
                              config.validation?.(item, value) ??
                              (value ? periodErrors(item, { roleId: String(value) }).duplicate : undefined),
                      };
                  })()
                : undefined,
        },
        {
            id: 'joined',
            header: 'Joined',
            width: 180,
            minWidth: 150,
            cell: (item) => renderText(item, formatJoinedDate(item)),
            editConfig: editing
                ? periodEdit('Joined', 'effectiveFrom', start ? `Leave empty for the activity start (${start})` : 'Leave empty for the activity start')
                : undefined,
        },
        {
            id: 'left',
            header: 'Left',
            width: 180,
            minWidth: 150,
            cell: (item) => {
                const text = formatLeftDate(item, activity);
                return hasLeftActivity(item, activity) ? (
                    <NoWrap>
                        <Badge color="grey">{text}</Badge>
                    </NoWrap>
                ) : (
                    renderText(item, text)
                );
            },
            editConfig: editing
                ? periodEdit('Left', 'effectiveTo', end ? `Leave empty for the activity end (${end})` : 'Leave empty if still participating')
                : undefined,
        },
        {
            id: 'notes',
            header: 'Notes',
            width: 260,
            cell: (item) => renderText(item, item.notes || '-'),
            editConfig: editing ? textEdit<Assignment>('Notes', (a) => a.notes, { maxLength: 1000 }) : undefined,
        },
    ];

    if (onEdit && onDelete) {
        columnDefinitions.push({
            id: 'actions',
            header: 'Actions',
            width: 160,
            minWidth: 160,
            cell: (item) => (
                <ButtonDropdown
                    variant="normal"
                    expandToViewport
                    mainAction={{ text: 'Edit', onClick: () => onEdit(item) }}
                    items={[{ id: 'remove', text: 'Remove', iconName: 'remove' }]}
                    onItemClick={() => onDelete(item)}
                    ariaLabel="Assignment actions"
                    disabled={actionsDisabled}
                />
            ),
        });
    }

    return (
        <Table<Assignment>
            wrapLines={false}
            resizableColumns
            header={header}
            variant={variant}
            loading={loading}
            columnDefinitions={columnDefinitions}
            submitEdit={
                editing
                    ? submitEdit({
                          participant: (value, item) =>
                              value && value !== item.participantId ? update(item, { participantId: String(value) }) : undefined,
                          ageCohort: saveParticipant('ageCohort'),
                          email: saveParticipant('email'),
                          phone: saveParticipant('phone'),
                          populations: saveParticipant('populations'),
                          role: (value, item) => (value && value !== item.roleId ? update(item, { roleId: String(value) }) : undefined),
                          joined: (value, item) =>
                              String(value) === toDay(item.effectiveFrom)
                                  ? undefined
                                  : update(item, { effectiveFrom: toApiDate(String(value)) }),
                          left: (value, item) =>
                              String(value) === toDay(item.effectiveTo) ? undefined : update(item, { effectiveTo: toApiDate(String(value)) }),
                          notes: (value, item) =>
                              optionalText(value) === (item.notes || null) ? undefined : update(item, { notes: optionalText(value) }),
                      })
                    : undefined
            }
            items={assignments}
            trackBy="id"
            empty={empty}
        />
    );
}
