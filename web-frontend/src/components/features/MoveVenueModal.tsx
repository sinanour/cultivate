import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Modal from '@cloudscape-design/components/modal';
import Box from '@cloudscape-design/components/box';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Button from '@cloudscape-design/components/button';
import FormField from '@cloudscape-design/components/form-field';
import DatePicker from '@cloudscape-design/components/date-picker';
import Alert from '@cloudscape-design/components/alert';
import ExpandableSection from '@cloudscape-design/components/expandable-section';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import { AsyncEntitySelect } from '../common/AsyncEntitySelect';
import { EntitySelectorWithActions } from '../common/EntitySelectorWithActions';
import { VenueService, type VenueOccupant } from '../../services/api/venue.service';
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

function OccupantList({ occupants }: { occupants: VenueOccupant[] }) {
    return (
        <ul style={{ margin: 0, paddingInlineStart: 20 }}>
            {occupants.map((o) => (
                <li key={o.id}>
                    {o.name}
                    {o.since && <Box variant="small" display="inline" color="text-body-secondary">{` · here since ${o.since}`}</Box>}
                </li>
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

/**
 * Moves everything at a venue to another venue from a date, as when a family moves house: each activity held
 * there and each participant living there gets a history record at the new venue. Shows who moves before saving.
 */
export function MoveVenueModal({ venue, visible, onDismiss, onMoved }: MoveVenueModalProps) {
    const queryClient = useQueryClient();
    const { canEdit } = usePermissions();
    const { showNotification } = useNotification();
    const [destinationId, setDestinationId] = useState('');
    const [effectiveFrom, setEffectiveFrom] = useState(today);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState('');
    const [refreshingVenues, setRefreshingVenues] = useState(false);

    useEffect(() => {
        if (!visible) return;
        setDestinationId('');
        setEffectiveFrom(today());
        setSaveError('');
    }, [visible, venue.id]);

    const validDate = DATE.test(effectiveFrom);
    const preview = useQuery({
        queryKey: ['venueMovePreview', venue.id, effectiveFrom],
        queryFn: () => VenueService.getMovePreview(venue.id, effectiveFrom),
        enabled: visible && validDate,
        staleTime: 0,
    });
    const plan = preview.data;
    const moving = plan ? plan.activities.length + plan.participants.length : 0;
    const staying = plan ? plan.staying.activities.length + plan.staying.participants.length : 0;
    const tooEarly = !!plan?.earliestEffectiveFrom && effectiveFrom < plan.earliestEffectiveFrom;

    const destinationError = destinationId === venue.id ? 'Choose a venue other than the one they are moving out of.' : undefined;
    const dateError = !effectiveFrom
        ? 'Choose the date of the move.'
        : !validDate
            ? 'Enter the date as YYYY-MM-DD.'
            : tooEarly
                ? `Choose ${plan!.earliestEffectiveFrom} or later: someone moved in here on or after the chosen date.`
                : undefined;
    const canMove = !!destinationId && !destinationError && !dateError && !!plan && !preview.isFetching && moving > 0;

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
            const result = await VenueService.moveOccupants(venue.id, destinationId, effectiveFrom);
            const destination = await queryClient
                .fetchQuery({ queryKey: ['venue', destinationId], queryFn: () => VenueService.getVenue(destinationId) })
                .catch(() => null);
            const what = describeOccupants(result.activities.length, result.participants.length) || 'Nothing';
            showNotification(
                'success',
                `Moved ${what} to ${destination ? `“${destination.name}”` : 'the new venue'} from ${result.effectiveFrom}.`
            );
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
                    Move the activities held at “{venue.name}” and the participants who live there to another venue.
                    Each gets a venue or home address record at the new venue from the date of the move; their earlier
                    history is kept.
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
                    description="The day of the move: from this date on, they are at the new venue."
                    errorText={dateError}
                >
                    <DatePicker
                        value={effectiveFrom}
                        onChange={({ detail }) => setEffectiveFrom(detail.value)}
                        placeholder="YYYY/MM/DD"
                        ariaLabel="Effective start date"
                        invalid={!!dateError}
                        disabled={saving}
                    />
                </FormField>

                {validDate && preview.isLoading && <StatusIndicator type="loading">Finding who is at this venue…</StatusIndicator>}
                {preview.isError && <Alert type="error">{errorMessage(preview.error)}</Alert>}
                {plan && moving === 0 && (
                    <Alert type="info">
                        No activity is held at this venue and no one lives here on {plan.effectiveFrom}, so there is nothing to move.
                    </Alert>
                )}
                {plan && moving > 0 && (
                    <SpaceBetween size="xs">
                        <Box variant="strong">Moving: {describeOccupants(plan.activities.length, plan.participants.length)}</Box>
                        {plan.activities.length > 0 && (
                            <ExpandableSection headerText={`Activities (${plan.activities.length.toLocaleString()})`}>
                                <OccupantList occupants={plan.activities} />
                            </ExpandableSection>
                        )}
                        {plan.participants.length > 0 && (
                            <ExpandableSection headerText={`Participants (${plan.participants.length.toLocaleString()})`}>
                                <OccupantList occupants={plan.participants} />
                            </ExpandableSection>
                        )}
                    </SpaceBetween>
                )}
                {plan && staying > 0 && (
                    <ExpandableSection
                        headerText={`Staying: ${describeOccupants(plan.staying.activities.length, plan.staying.participants.length)}`}
                        headerDescription="Activities that ended or were cancelled, and participants who died, before the move stay here."
                    >
                        <OccupantList occupants={[...plan.staying.activities, ...plan.staying.participants]} />
                    </ExpandableSection>
                )}
            </SpaceBetween>
        </Modal>
    );
}
