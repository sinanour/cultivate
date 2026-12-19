import Table from '@cloudscape-design/components/table';
import Badge from '@cloudscape-design/components/badge';
import Box from '@cloudscape-design/components/box';
import Header from '@cloudscape-design/components/header';
import Link from '@cloudscape-design/components/link';
import type { Activity, Participant } from '../../types';
import { CellLink } from '../bulk-edit/CellLink';
import { activityChanges, activityEdits, participantChanges, participantEdits } from '../bulk-edit/recordColumns';
import { saveRecord, useAssociatedEdits } from '../bulk-edit/useAssociatedEdits';
import { renderPopulationBadges } from '../../utils/population-badge.utils';
import { NoWrap } from '../common/NoWrap';

const activityFields = activityEdits<Activity>((a) => a);
const participantFields = participantEdits<Participant>((p) => p);

/** The activities taking place at a venue, on the venue's page. For editors, their name, type and status are editable. */
export function VenueActivitiesTable({
    activities,
    canEdit,
    refresh,
}: {
    activities: Activity[];
    canEdit: boolean;
    /** Reloads the venue's activities once a change is saved. */
    refresh: () => Promise<unknown>;
}) {
    const submitEdit = useAssociatedEdits<Activity>({ refresh });
    const save = (column: keyof typeof activityChanges) => (value: unknown, activity: Activity) => {
        const changes = activityChanges[column](value);
        return changes ? saveRecord('activities', activity, changes) : undefined;
    };

    return (
        <Table<Activity>
            wrapLines={false}
            resizableColumns
            header={<Header variant="h3">Associated Activities</Header>}
            columnDefinitions={[
                {
                    id: 'name',
                    header: 'Activity Name',
                    width: 280,
                    cell: (item) => (
                        <CellLink>
                            <Link href={`/activities/${item.id}`}>{item.name || 'Unknown'}</Link>
                        </CellLink>
                    ),
                    editConfig: canEdit ? activityFields.name : undefined,
                },
                {
                    id: 'type',
                    header: 'Type',
                    width: 200,
                    minWidth: 180,
                    cell: (item) => item.activityType?.name || '-',
                    editConfig: canEdit ? activityFields.type : undefined,
                },
                {
                    id: 'status',
                    header: 'Status',
                    width: 180,
                    minWidth: 160,
                    cell: (item) => (
                        <NoWrap>
                            <Badge color={item.status === 'ACTIVE' ? 'green' : 'grey'}>{item.status}</Badge>
                        </NoWrap>
                    ),
                    editConfig: canEdit ? activityFields.status : undefined,
                },
            ]}
            submitEdit={canEdit ? submitEdit({ name: save('name'), type: save('type'), status: save('status') }) : undefined}
            items={activities}
            trackBy="id"
            empty={
                <Box textAlign="center" color="inherit">
                    <b>No activities</b>
                    <Box padding={{ bottom: 's' }} variant="p" color="inherit">
                        No activities are associated with this venue.
                    </Box>
                </Box>
            }
        />
    );
}

/** The participants whose current home is a venue, on the venue's page. For editors, their details are editable. */
export function VenueParticipantsTable({
    participants,
    canEdit,
    refresh,
}: {
    participants: Participant[];
    canEdit: boolean;
    /** Reloads the venue's residents once a change is saved. */
    refresh: () => Promise<unknown>;
}) {
    const submitEdit = useAssociatedEdits<Participant>({ refresh });
    const save = (column: keyof typeof participantChanges) => (value: unknown, participant: Participant) => {
        const changes = participantChanges[column](value, participant);
        return changes ? saveRecord('participants', participant, changes) : undefined;
    };

    return (
        <Table<Participant>
            wrapLines={false}
            resizableColumns
            header={<Header variant="h3">Participants with Home Address Here</Header>}
            columnDefinitions={[
                {
                    id: 'name',
                    header: 'Name',
                    width: 280,
                    cell: (item) => (
                        <CellLink>
                            <Link href={`/participants/${item.id}`}>{item.name || 'Unknown'}</Link>
                        </CellLink>
                    ),
                    editConfig: canEdit ? participantFields.name : undefined,
                },
                {
                    id: 'ageCohort',
                    header: 'Age Cohort',
                    width: 160,
                    cell: (item) => item.ageCohort || 'Unknown',
                    editConfig: canEdit ? participantFields.ageCohort : undefined,
                },
                {
                    id: 'populations',
                    header: 'Populations',
                    width: 240,
                    minWidth: 240, // room for the population picker
                    cell: (item) =>
                        item.populations?.length ? <NoWrap>{renderPopulationBadges(item.populations, false)}</NoWrap> : '-',
                    editConfig: canEdit ? participantFields.populations : undefined,
                },
                {
                    id: 'email',
                    header: 'Email',
                    width: 240,
                    cell: (item) =>
                        item.email ? (
                            <CellLink>
                                <Link href={`mailto:${item.email}`} external>
                                    {item.email}
                                </Link>
                            </CellLink>
                        ) : (
                            '-'
                        ),
                    editConfig: canEdit ? participantFields.email : undefined,
                },
                {
                    id: 'phone',
                    header: 'Phone',
                    width: 160,
                    cell: (item) =>
                        item.phone ? (
                            <CellLink>
                                <Link href={`tel:${item.phone}`} external>
                                    {item.phone}
                                </Link>
                            </CellLink>
                        ) : (
                            '-'
                        ),
                    editConfig: canEdit ? participantFields.phone : undefined,
                },
            ]}
            submitEdit={
                canEdit
                    ? submitEdit({
                          name: save('name'),
                          ageCohort: save('ageCohort'),
                          email: save('email'),
                          phone: save('phone'),
                          populations: save('populations'),
                      })
                    : undefined
            }
            items={participants}
            trackBy="id"
            empty={
                <Box textAlign="center" color="inherit">
                    <b>No participants</b>
                    <Box padding={{ bottom: 's' }} variant="p" color="inherit">
                        No participants have this venue as their home address.
                    </Box>
                </Box>
            }
        />
    );
}
