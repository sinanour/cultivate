import DatePicker from '@cloudscape-design/components/date-picker';
import type { SelectProps } from '@cloudscape-design/components/select';
import { ActivityTypePicker, AreaPicker, MovePicker, OptionPicker, PopulationPicker, type MoveValue } from './pickers';
import type { ActivityBulkChanges, ParticipantBulkChanges, VenueBulkChanges } from '../../services/api/bulk-edit.service';
import type { BulkEditField } from './BulkEditModal';

/** Fields of the bulk edit modal for each entity. */

export const VENUE_TYPE_OPTIONS: SelectProps.Option[] = [
    { value: 'PUBLIC_BUILDING', label: 'Public building' },
    { value: 'PRIVATE_RESIDENCE', label: 'Private residence' },
];

export const ACTIVITY_STATUS_OPTIONS: SelectProps.Option[] = [
    { value: 'PLANNED', label: 'Planned' },
    { value: 'ACTIVE', label: 'Active' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'CANCELLED', label: 'Cancelled' },
];

const dateField = (value: string, onChange: (v: string) => void) => (
    <DatePicker expandToViewport value={value} onChange={({ detail }) => onChange(detail.value)} placeholder="YYYY/MM/DD" />
);

export const venueBulkFields = (): Array<BulkEditField<VenueBulkChanges>> => [
    {
        id: 'geographicArea',
        label: 'Geographic area',
        initialValue: '',
        render: (value, setValue) => <AreaPicker value={value} onChange={setValue} />,
        toChanges: (value: string) => (value ? { geographicAreaId: value } : 'Choose a geographic area'),
    },
    {
        id: 'venueType',
        label: 'Venue type',
        initialValue: '',
        render: (value, setValue) => (
            <OptionPicker value={value} onChange={setValue} options={[...VENUE_TYPE_OPTIONS, { value: '', label: 'Not set' }]} placeholder="Choose a venue type" />
        ),
        toChanges: (value: string) => ({ venueType: (value || null) as VenueBulkChanges['venueType'] }),
    },
];

export const participantBulkFields = (): Array<BulkEditField<ParticipantBulkChanges>> => [
    {
        id: 'homeVenue',
        label: 'Home venue',
        description: 'Records a move to this venue for each participant who does not already live there.',
        initialValue: { venueId: '', since: '' } as MoveValue,
        render: (value, setValue) => <MovePicker value={value} onChange={setValue} sinceLabel="Moved in on" />,
        toChanges: (value: MoveValue) =>
            value.venueId ? { homeVenueId: value.venueId, ...(value.since ? { homeVenueSince: value.since } : {}) } : 'Choose a venue',
    },
    {
        id: 'addPopulations',
        label: 'Populations to add',
        initialValue: [] as string[],
        render: (value, setValue) => <PopulationPicker value={value} onChange={setValue} />,
        toChanges: (value: string[]) => (value.length ? { addPopulationIds: value } : 'Choose at least one population'),
    },
    {
        id: 'removePopulations',
        label: 'Populations to remove',
        initialValue: [] as string[],
        render: (value, setValue) => <PopulationPicker value={value} onChange={setValue} />,
        toChanges: (value: string[]) => (value.length ? { removePopulationIds: value } : 'Choose at least one population'),
    },
    {
        id: 'dateOfRegistration',
        label: 'Date of registration',
        description: 'Leave empty to clear it.',
        initialValue: '',
        render: dateField,
        toChanges: (value: string) => ({ dateOfRegistration: value || null }),
    },
];

export const activityBulkFields = (): Array<BulkEditField<ActivityBulkChanges>> => [
    {
        id: 'status',
        label: 'Status',
        initialValue: '',
        render: (value, setValue) => <OptionPicker value={value} onChange={setValue} options={ACTIVITY_STATUS_OPTIONS} placeholder="Choose a status" />,
        toChanges: (value: string) => (value ? { status: value as ActivityBulkChanges['status'] } : 'Choose a status'),
    },
    {
        id: 'activityType',
        label: 'Activity type',
        initialValue: '',
        render: (value, setValue) => <ActivityTypePicker value={value} onChange={setValue} />,
        toChanges: (value: string) => (value ? { activityTypeId: value } : 'Choose an activity type'),
    },
    {
        id: 'endDate',
        label: 'End date',
        description: 'Leave empty to make the activities ongoing.',
        initialValue: '',
        render: dateField,
        toChanges: (value: string) => ({ endDate: value || null }),
    },
    {
        id: 'venue',
        label: 'Venue',
        description: 'Records a move to this venue for each activity not already there.',
        initialValue: { venueId: '', since: '' } as MoveValue,
        render: (value, setValue) => <MovePicker value={value} onChange={setValue} sinceLabel="At this venue since" />,
        toChanges: (value: MoveValue) =>
            value.venueId ? { venueId: value.venueId, ...(value.since ? { venueSince: value.since } : {}) } : 'Choose a venue',
    },
];
