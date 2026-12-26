import { useEffect, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import Modal from '@cloudscape-design/components/modal';
import Box from '@cloudscape-design/components/box';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Button from '@cloudscape-design/components/button';
import FormField from '@cloudscape-design/components/form-field';
import DatePicker from '@cloudscape-design/components/date-picker';
import Alert from '@cloudscape-design/components/alert';
import ExpandableSection from '@cloudscape-design/components/expandable-section';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import Table from '@cloudscape-design/components/table';
import Header from '@cloudscape-design/components/header';
import Select, { type SelectProps } from '@cloudscape-design/components/select';
import * as awsui from '@cloudscape-design/design-tokens';
import { AsyncEntitySelect } from '../common/AsyncEntitySelect';
import { EntitySelectorWithActions } from '../common/EntitySelectorWithActions';
import {
    VenueService,
    type VenueActivityAction,
    type VenueActivityOccupant,
    type VenueMoveResult,
    type VenueOccupant,
} from '../../services/api/venue.service';
import { usePermissions } from '../../hooks/usePermissions';
import { useNotification } from '../../hooks/useNotification';
import { errorMessage, pluralize } from '../bulk-edit/useBulkEdit';

export interface MoveVenueModalProps {
    /** The venue everyone moves out of. */
    venue: { id: string; name: string };
    visible: boolean;
    onDismiss: () => void;
    /** Called once the move is saved, with the venue moved to. */
    onMoved?: (destinationVenueId: string) => void;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Today in the user's time zone, as YYYY-MM-DD. */
function today(): string {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The day after a YYYY-MM-DD date. */
function nextDay(date: string): string {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
}

function actionOptions(activity: VenueActivityOccupant, date: string): SelectProps.Option[] {
    const notStarted = activity.startDate > date;
    return [
        { value: 'move', label: 'Carry over to the new venue', description: 'Stays ongoing' },
        {
            value: 'complete',
            label: 'Mark completed',
            description: notStarted ? `Only starts on ${activity.startDate}` : `Ends on ${date}`,
            disabled: notStarted,
        },
        { value: 'cancel', label: 'Cancel', description: notStarted ? `Starts and ends on ${date}` : `Ends on ${date}` },
    ];
}

/** How tall each list is, so a venue with many occupants does not stretch the dialog; the list scrolls instead. */
const LIST_HEIGHT = 320;

/** A fixed-height, bordered box the table scrolls in, keeping its title and column headers in view. */
function ListBox({ children }: { children: ReactNode }) {
    return (
        <div
            style={{
                height: LIST_HEIGHT,
                overflowY: 'auto',
                border: `${awsui.borderWidthField} solid ${awsui.colorBorderInputDefault}`,
                borderRadius: awsui.borderRadiusContainer,
                paddingInline: awsui.spaceScaledS,
            }}
        >
            {children}
        </div>
    );
}

const since = (o: VenueOccupant) => (o.since ? `Since ${o.since}` : 'From the beginning');

function OccupantList({ occupants }: { occupants: VenueOccupant[] }) {
    return (
        <ul style={{ margin: 0, paddingInlineStart: 20 }}>
            {occupants.map((o) => (
                <li key={o.id}>{o.name}</li>
            ))}
        </ul>
    );
}

/** "2 activities and 3 participants", leaving out what there is none of. */
function describeOccupants(activities: number, participants: number): string {
    const parts = [
        activities > 0 ? pluralize(activities, 'activity', 'activities') : '',
        participants > 0 ? pluralize(participants, 'participant', 'participants') : '',
    ].filter(Boolean);
    return parts.join(' and ');
}

/** "Moved 1 activity and 2 participants to “Home” from 2025-09-01. Completed 1 activity. Cancelled 1 activity." */
function describeResult(result: VenueMoveResult, destinationName: string | null): string {
    const moved = describeOccupants(result.moved.activities.length, result.moved.participants.length);
    const sentences = [
        moved && `Moved ${moved} to ${destinationName ? `“${destinationName}”` : 'the new venue'} from ${result.effectiveFrom}.`,
        result.completed.length > 0 && `Completed ${pluralize(result.completed.length, 'activity', 'activities')}.`,
        result.cancelled.length > 0 && `Cancelled ${pluralize(result.cancelled.length, 'activity', 'activities')}.`,
    ].filter(Boolean);
    return sentences.length > 0 ? sentences.join(' ') : 'Nothing was changed.';
}

/**
 * Moves everything at a venue to another venue from a date, as when a family moves house. Each activity held there
 * carries over to the new venue, or is completed or cancelled on the date; each participant living there moves,
 * unless left out. Shows who is affected before saving.
 */
export function MoveVenueModal({ venue, visible, onDismiss, onMoved }: MoveVenueModalProps) {
    const queryClient = useQueryClient();
    const { canEdit } = usePermissions();
    const { showNotification } = useNotification();
    const [destinationId, setDestinationId] = useState('');
    const [effectiveFrom, setEffectiveFrom] = useState(today);
    /**
     * The last complete date entered, which the preview and choices follow. While the user is still typing a date,
     * everything stays as it was, so the dialog does not change size; only the Move button waits.
     */
    const [previewDate, setPreviewDate] = useState(today);
    /** Activities whose choice is not the default, carrying over. Kept by ID, so they survive changing the date. */
    const [actions, setActions] = useState<Record<string, VenueActivityAction>>({});
    /** Participants left behind; everyone else moves. */
    const [leftBehind, setLeftBehind] = useState<ReadonlySet<string>>(new Set());
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState('');
    const [refreshingVenues, setRefreshingVenues] = useState(false);

    useEffect(() => {
        if (!visible) return;
        setDestinationId('');
        setEffectiveFrom(today());
        setPreviewDate(today());
        setActions({});
        setLeftBehind(new Set());
        setSaveError('');
    }, [visible, venue.id]);

    const validDate = DATE.test(effectiveFrom) && !Number.isNaN(Date.parse(effectiveFrom));
    const changeDate = (value: string) => {
        setEffectiveFrom(value);
        if (DATE.test(value) && !Number.isNaN(Date.parse(value))) setPreviewDate(value);
    };
    const preview = useQuery({
        queryKey: ['venueMovePreview', venue.id, previewDate],
        queryFn: () => VenueService.getMovePreview(venue.id, previewDate),
        enabled: visible,
        staleTime: 0,
        // Keep showing who is at the venue while the preview for a new date loads
        placeholderData: keepPreviousData,
    });
    const plan = preview.data;
    /** Whether the preview shown is for the date entered, so the choices made on it can be saved. */
    const planIsCurrent = !!plan && validDate && plan.effectiveFrom === effectiveFrom && !preview.isPlaceholderData;

    // An activity that has not started by the date cannot be completed then, so it falls back to carrying over
    const actionOf = (a: VenueActivityOccupant): VenueActivityAction => {
        const chosen = actions[a.id] ?? 'move';
        return chosen === 'complete' && a.startDate > previewDate ? 'move' : chosen;
    };
    const activities = plan?.activities ?? [];
    const participants = plan?.participants ?? [];
    const movingParticipants = participants.filter((p) => !leftBehind.has(p.id));
    const movingActivities = activities.filter((a) => actionOf(a) === 'move');
    const staying = plan ? plan.staying.activities.length + plan.staying.participants.length : 0;

    // Only those who move must have come here before the date: a move dated earlier would not be their current venue
    const latestSince = [...movingActivities, ...movingParticipants].reduce<string | null>(
        (latest, o) => (o.since && (!latest || o.since > latest) ? o.since : latest),
        null
    );
    const earliest = latestSince && nextDay(latestSince);
    const tooEarly = !!earliest && effectiveFrom === previewDate && previewDate < earliest;
    const nothingToDo = !!plan && activities.length === 0 && movingParticipants.length === 0;

    const destinationError = destinationId === venue.id ? 'Choose a venue other than the one they are moving out of.' : undefined;
    // An incomplete date only holds the Move button back: it is most likely still being typed
    const dateError = tooEarly
        ? `Choose ${earliest} or later: someone moving moved in here on or after the chosen date. Or leave them out.`
        : undefined;
    const canMove = !!destinationId && !destinationError && !dateError && planIsCurrent && !preview.isFetching && !nothingToDo;

    const refreshVenues = async () => {
        setRefreshingVenues(true);
        try {
            await queryClient.invalidateQueries({ queryKey: ['venues'] });
            await queryClient.refetchQueries({ queryKey: ['venues'] });
        } finally {
            setRefreshingVenues(false);
        }
    };

    const confirm = async () => {
        setSaving(true);
        setSaveError('');
        try {
            const result = await VenueService.moveOccupants(venue.id, {
                destinationVenueId: destinationId,
                effectiveFrom,
                activities: activities.map((a) => ({ id: a.id, action: actionOf(a) })),
                participantIds: movingParticipants.map((p) => p.id),
            });
            const destination = await queryClient
                .fetchQuery({ queryKey: ['venue', destinationId], queryFn: () => VenueService.getVenue(destinationId) })
                .catch(() => null);
            showNotification('success', describeResult(result, destination?.name ?? null));
            // Venues, activities and participants all show where things are now
            void queryClient.invalidateQueries();
            onMoved?.(destinationId);
            onDismiss();
        } catch (error) {
            setSaveError(errorMessage(error));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            visible={visible}
            onDismiss={onDismiss}
            size="large"
            header="Move to new venue"
            footer={
                <Box float="right">
                    <SpaceBetween direction="horizontal" size="xs">
                        <Button variant="link" onClick={onDismiss} disabled={saving}>
                            Cancel
                        </Button>
                        <Button variant="primary" onClick={confirm} loading={saving} disabled={!canMove}>
                            Move
                        </Button>
                    </SpaceBetween>
                </Box>
            }
        >
            <SpaceBetween size="l">
                <Box variant="p">
                    Move the participants who live at “{venue.name}” and the activities held there to another venue.
                    Each gets a home address or venue record at the new venue from the date of the move; their earlier
                    history is kept. Activities that will not carry over can be completed or cancelled instead.
                </Box>

                {saveError && (
                    <Alert type="error" header="Nothing was moved" dismissible onDismiss={() => setSaveError('')}>
                        {saveError}
                    </Alert>
                )}

                <FormField label="New venue" errorText={destinationError}>
                    <EntitySelectorWithActions
                        onRefresh={refreshVenues}
                        addEntityUrl="/venues/new"
                        canAdd={canEdit()}
                        isRefreshing={refreshingVenues}
                        entityTypeName="venue"
                    >
                        <AsyncEntitySelect
                            value={destinationId}
                            onChange={setDestinationId}
                            entityType="venue"
                            fetchFunction={(params) => VenueService.getVenuesFlexible(params)}
                            fetchByIdFunction={(id) => VenueService.getVenueById(id)}
                            formatOption={(v) => ({ value: v.id, label: v.name, description: v.address || undefined })}
                            placeholder="Search for a venue"
                            ariaLabel="New venue"
                            invalid={!!destinationError}
                            disabled={saving}
                        />
                    </EntitySelectorWithActions>
                </FormField>

                <FormField
                    label="Effective start date"
                    constraintText="The day of the move: from this date on, they are at the new venue."
                    errorText={dateError}
                >
                    <DatePicker
                        value={effectiveFrom}
                        onChange={({ detail }) => changeDate(detail.value)}
                        placeholder="YYYY/MM/DD"
                        ariaLabel="Effective start date"
                        invalid={!!dateError}
                        disabled={saving}
                    />
                </FormField>

                {preview.isLoading && <StatusIndicator type="loading">Finding who is at this venue…</StatusIndicator>}
                {preview.isError && <Alert type="error">{errorMessage(preview.error)}</Alert>}
                {plan && activities.length === 0 && participants.length === 0 && (
                    <Alert type="info">
                        No activity is held at this venue and no one lives here on {plan.effectiveFrom}, so there is nothing to move.
                    </Alert>
                )}

                {activities.length > 0 && (
                    <ListBox>
                        <Table<VenueActivityOccupant>
                            variant="embedded"
                            stickyHeader
                            resizableColumns
                            items={activities}
                            trackBy="id"
                            header={
                                <Header
                                    variant="h3"
                                    counter={`(${movingActivities.length} of ${activities.length} carrying over)`}
                                    description="Choose what happens to each activity on the date of the move."
                                >
                                    Activities
                                </Header>
                            }
                            columnDefinitions={[
                                { id: 'name', header: 'Activity', cell: (a) => a.name, width: 320, minWidth: 160 },
                                { id: 'since', header: 'Held here', cell: since, width: 180, minWidth: 120 },
                                {
                                    id: 'action',
                                    header: 'On the move date',
                                    minWidth: 240,
                                    cell: (a) => {
                                        const options = actionOptions(a, previewDate);
                                        return (
                                            <Select
                                                selectedOption={options.find((o) => o.value === actionOf(a)) ?? options[0]}
                                                options={options}
                                                onChange={({ detail }) =>
                                                    setActions((current) => ({ ...current, [a.id]: detail.selectedOption.value as VenueActivityAction }))
                                                }
                                                expandToViewport
                                                disabled={saving}
                                                ariaLabel={`What happens to ${a.name}`}
                                            />
                                        );
                                    },
                                },
                            ]}
                        />
                    </ListBox>
                )}

                {participants.length > 0 && (
                    <ListBox>
                        <Table<VenueOccupant>
                            variant="embedded"
                            stickyHeader
                            resizableColumns
                            items={participants}
                            trackBy="id"
                            selectionType="multi"
                            selectedItems={movingParticipants}
                            isItemDisabled={() => saving}
                            onSelectionChange={({ detail }) => {
                                const chosen = new Set(detail.selectedItems.map((p) => p.id));
                                setLeftBehind(new Set(participants.filter((p) => !chosen.has(p.id)).map((p) => p.id)));
                            }}
                            ariaLabels={{
                                selectionGroupLabel: 'Participants who move',
                                allItemsSelectionLabel: () => 'Move all participants',
                                itemSelectionLabel: (_selection, p) => `Move ${p.name}`,
                            }}
                            header={
                                <Header
                                    variant="h3"
                                    counter={`(${movingParticipants.length} of ${participants.length} moving)`}
                                    description="Clear the participants who are not moving with the others; they keep living here."
                                >
                                    Participants
                                </Header>
                            }
                            columnDefinitions={[
                                { id: 'name', header: 'Participant', cell: (p) => p.name, width: 360, minWidth: 160 },
                                { id: 'since', header: 'Lives here', cell: since, minWidth: 120 },
                            ]}
                        />
                    </ListBox>
                )}

                {plan && staying > 0 && (
                    <ExpandableSection
                        headerText={`Not affected: ${describeOccupants(plan.staying.activities.length, plan.staying.participants.length)}`}
                        headerDescription="Activities that ended or were cancelled, and participants who died, before the move date stay as they are."
                    >
                        <OccupantList occupants={[...plan.staying.activities, ...plan.staying.participants]} />
                    </ExpandableSection>
                )}
            </SpaceBetween>
        </Modal>
    );
}
