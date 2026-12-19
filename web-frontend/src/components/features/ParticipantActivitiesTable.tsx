import { useCallback } from 'react';
import Table, { type TableProps } from '@cloudscape-design/components/table';
import Badge from '@cloudscape-design/components/badge';
import Box from '@cloudscape-design/components/box';
import Header from '@cloudscape-design/components/header';
import Link from '@cloudscape-design/components/link';
import type { Activity, Assignment } from '../../types';
import { AssignmentService } from '../../services/api/assignment.service';
import { CellLink } from '../bulk-edit/CellLink';
import { customEdit, dateEdit, optionalText, textEdit, toDay } from '../bulk-edit/inlineEditors';
import { RolePicker } from '../bulk-edit/pickers';
import { activityChanges, activityEdits } from '../bulk-edit/recordColumns';
import { saveRecord, useAssociatedEdits, type SaveCell } from '../bulk-edit/useAssociatedEdits';
import { formatDate } from '../../utils/date.utils';
import { formatJoinedDate, formatLeftDate, toApiDate, validateAssignmentPeriod } from '../../utils/assignment-period.utils';
import { NoWrap } from '../common/NoWrap';

const STATUS_COLORS: Record<string, 'green' | 'grey' | 'blue' | 'red'> = {
    PLANNED: 'blue',
    ACTIVE: 'green',
    COMPLETED: 'grey',
    CANCELLED: 'red',
};

const activityFields = activityEdits<Assignment>((a) => a.activity);
const withActivity = (config: TableProps.EditConfig<Assignment>): TableProps.EditConfig<Assignment> => ({
    ...config,
    disabledReason: (a) => (a.activity ? undefined : 'The details of this activity are not available.'),
});

/**
 * The activities a participant takes part in, one row per participation period, on the participant's page. For
 * editors, the activity's name, type and status edit the activity; Role, Joined, Left and Notes edit the assignment.
 */
export function ParticipantActivitiesTable({
    assignments,
    loading,
    canEdit,
    refresh,
}: {
    assignments: Assignment[];
    loading?: boolean;
    canEdit: boolean;
    /** Reloads the participant's activities once a change is saved. */
    refresh: () => Promise<unknown>;
}) {
    const submitEdit = useAssociatedEdits<Assignment>({ refresh: useCallback(() => refresh(), [refresh]) });

    /** What would be wrong with the assignment after a change, as the server would see it. */
    const periodErrors = (item: Assignment, change: Partial<Record<'roleId' | 'effectiveFrom' | 'effectiveTo', string>>) =>
        validateAssignmentPeriod(
            {
                participantId: item.participantId,
                roleId: item.roleId,
                effectiveFrom: toDay(item.effectiveFrom),
                effectiveTo: toDay(item.effectiveTo),
                ...change,
            },
            assignments.filter((a) => a.activityId === item.activityId),
            item.activity ?? {},
            item.id,
        );

    const periodEdit = (label: string, field: 'effectiveFrom' | 'effectiveTo'): TableProps.EditConfig<Assignment> => {
        const config = dateEdit<Assignment>(label, (a) => a[field], {
            constraintText: (a) => {
                const start = formatDate(a.activity?.startDate);
                const end = formatDate(a.activity?.endDate);
                if (field === 'effectiveFrom') return start ? `Leave empty for the activity start (${start})` : 'Leave empty for the activity start';
                return end ? `Leave empty for the activity end (${end})` : 'Leave empty if still participating';
            },
        });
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

    const roleEdit = customEdit<Assignment>(
        'Role',
        (a) => a.roleId,
        (value, setValue) => <RolePicker value={value} onChange={setValue} autoFocus />,
        { required: true },
    );

    const saveActivity =
        (column: keyof typeof activityChanges): SaveCell<Assignment> =>
        (value, item) => {
            const changes = activityChanges[column](value);
            return item.activity && changes ? saveRecord<'activities', Activity>('activities', item.activity, changes) : undefined;
        };
    const update = (item: Assignment, changes: Parameters<typeof AssignmentService.updateAssignmentById>[2]) =>
        AssignmentService.updateAssignmentById(item.activityId, item.id, changes);

    return (
        <Table<Assignment>
            wrapLines={false}
            resizableColumns
            header={<Header variant="h3">Activities</Header>}
            columnDefinitions={[
                {
                    id: 'activity',
                    header: 'Activity',
                    width: 240,
                    cell: (item) => (
                        <CellLink>
                            <Link href={`/activities/${item.activityId}`}>{item.activity?.name || 'Unknown'}</Link>
                        </CellLink>
                    ),
                    editConfig: canEdit ? withActivity(activityFields.name) : undefined,
                },
                {
                    id: 'type',
                    header: 'Type',
                    width: 200,
                    minWidth: 180,
                    cell: (item) => item.activity?.activityType?.name || '-',
                    editConfig: canEdit ? withActivity(activityFields.type) : undefined,
                },
                {
                    id: 'role',
                    header: 'Role',
                    width: 180,
                    minWidth: 180,
                    cell: (item) => item.role?.name || '-',
                    editConfig: canEdit
                        ? {
                              ...roleEdit,
                              validation: (item, value) =>
                                  roleEdit.validation?.(item, value) ??
                                  (value ? periodErrors(item, { roleId: String(value) }).duplicate : undefined),
                          }
                        : undefined,
                },
                {
                    id: 'status',
                    header: 'Status',
                    width: 180, // room for the longest status badge and the edit icon
                    minWidth: 160,
                    cell: (item) =>
                        item.activity ? (
                            <NoWrap>
                                <Badge color={STATUS_COLORS[item.activity.status] || 'grey'}>{item.activity.status}</Badge>
                            </NoWrap>
                        ) : (
                            '-'
                        ),
                    editConfig: canEdit ? withActivity(activityFields.status) : undefined,
                },
                {
                    id: 'dates',
                    header: 'Dates',
                    width: 220,
                    cell: (item) => {
                        if (!item.activity) return '-';
                        const end = item.activity.isOngoing ? 'Ongoing' : formatDate(item.activity.endDate);
                        return `${formatDate(item.activity.startDate)} - ${end}`;
                    },
                },
                {
                    id: 'joined',
                    header: 'Joined',
                    width: 180,
                    minWidth: 150,
                    cell: (item) => formatJoinedDate(item),
                    editConfig: canEdit ? periodEdit('Joined', 'effectiveFrom') : undefined,
                },
                {
                    id: 'left',
                    header: 'Left',
                    width: 180,
                    minWidth: 150,
                    cell: (item) => formatLeftDate(item, item.activity ?? {}),
                    editConfig: canEdit ? periodEdit('Left', 'effectiveTo') : undefined,
                },
                {
                    id: 'notes',
                    header: 'Notes',
                    width: 260,
                    cell: (item) => item.notes || '-',
                    editConfig: canEdit ? textEdit<Assignment>('Notes', (a) => a.notes, { maxLength: 1000 }) : undefined,
                },
            ]}
            submitEdit={
                canEdit
                    ? submitEdit({
                          activity: saveActivity('name'),
                          type: saveActivity('type'),
                          status: saveActivity('status'),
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
            loading={loading}
            empty={
                <Box textAlign="center" color="inherit">
                    <b>No activities</b>
                    <Box padding={{ bottom: 's' }} variant="p" color="inherit">
                        This participant is not assigned to any activities.
                    </Box>
                </Box>
            }
        />
    );
}
