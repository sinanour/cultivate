import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Select, { type SelectProps } from '@cloudscape-design/components/select';
import Multiselect from '@cloudscape-design/components/multiselect';
import DatePicker from '@cloudscape-design/components/date-picker';
import FormField from '@cloudscape-design/components/form-field';
import SpaceBetween from '@cloudscape-design/components/space-between';
import { AsyncEntitySelect } from '../common/AsyncEntitySelect';
import { GeographicAreaSelector } from '../common/GeographicAreaSelector';
import { useGeographicAreaOptions } from '../../hooks/useGeographicAreaOptions';
import { VenueService } from '../../services/api/venue.service';
import { ParticipantService } from '../../services/api/participant.service';
import { PopulationService } from '../../services/api/population.service';
import { ActivityTypeService } from '../../services/api/activity-type.service';
import { ParticipantRoleService } from '../../services/api/participant-role.service';

/** Inputs for the bulk edit modal. Venue and area pickers honour the global geographic filter. */

export function AreaPicker({ value, onChange, initialLabel, inTableCell = false }: {
    value: string;
    onChange: (id: string) => void;
    /** Name of the initial area, if known, so that it shows right away instead of once the options have loaded. */
    initialLabel?: string;
    /** Opens the dropdown right away, since the user just chose to edit the cell. */
    inTableCell?: boolean;
}) {
    // Only the initial area can be missing from the options. Following `value` would reload them on every choice.
    const [initialValue] = useState(value);
    const { options, isLoading } = useGeographicAreaOptions({ ensureIncluded: initialValue || null });
    return (
        <GeographicAreaSelector
            value={value || null}
            valueLabel={value === initialValue ? initialLabel : undefined}
            onChange={(id) => onChange(id ?? '')}
            options={options}
            loading={isLoading}
            enabledWhileLoading
            openOnMount={inTableCell}
        />
    );
}

export function VenuePicker({ value, onChange, initialLabel, inTableCell = false }: {
    value: string;
    onChange: (id: string) => void;
    /** Name of the initial venue, if known, so that it shows right away instead of once the options have loaded. */
    initialLabel?: string;
    inTableCell?: boolean;
}) {
    const [initialValue] = useState(value);
    return (
        <AsyncEntitySelect
            value={value}
            onChange={onChange}
            entityType="venue"
            fetchFunction={(params) => VenueService.getVenuesFlexible(params)}
            fetchByIdFunction={(id) => VenueService.getVenueById(id)}
            formatOption={(v) => ({ value: v.id, label: v.name, description: v.address || undefined })}
            valueLabel={value === initialValue ? initialLabel : undefined}
            autoFocus={inTableCell}
            expandToViewport={inTableCell}
            placeholder="Search for a venue"
            ariaLabel="Select venue"
        />
    );
}

export interface MoveValue {
    venueId: string;
    since: string;
}

export function MovePicker({ value, onChange, sinceLabel }: { value: MoveValue; onChange: (v: MoveValue) => void; sinceLabel: string }) {
    return (
        <SpaceBetween size="s">
            <VenuePicker value={value.venueId} onChange={(venueId) => onChange({ ...value, venueId })} />
            <FormField label={sinceLabel} constraintText="Leave empty for today. Earlier venues stay in the history.">
                <DatePicker expandToViewport value={value.since} onChange={({ detail }) => onChange({ ...value, since: detail.value })} placeholder="YYYY/MM/DD" />
            </FormField>
        </SpaceBetween>
    );
}

export function PopulationPicker({ value, onChange, initialPopulations = [], disabled, inTableCell = false }: {
    value: string[];
    onChange: (ids: string[]) => void;
    /** The initial populations, if known, so that they show right away instead of once the options have loaded. */
    initialPopulations?: Array<{ id: string; name: string }>;
    disabled?: boolean;
    inTableCell?: boolean;
}) {
    const { data = [], isLoading } = useQuery({ queryKey: ['populations'], queryFn: () => PopulationService.getPopulations() });
    const options = data.map((p) => ({ value: p.id, label: p.name }));
    const known = [...options, ...initialPopulations.map((p) => ({ value: p.id, label: p.name }))];
    return (
        <Multiselect
            selectedOptions={value.flatMap((id) => known.find((o) => o.value === id) ?? [])}
            options={options}
            statusType={isLoading ? 'loading' : 'finished'}
            onChange={({ detail }) => onChange(detail.selectedOptions.map((o) => o.value!))}
            placeholder="Select populations"
            filteringType="auto"
            tokenLimit={3}
            disabled={disabled}
            autoFocus={inTableCell}
            expandToViewport={inTableCell}
        />
    );
}

export function ActivityTypePicker({ value, onChange, autoFocus }: { value: string; onChange: (id: string) => void; autoFocus?: boolean }) {
    const { data = [], isLoading } = useQuery({ queryKey: ['activityTypes'], queryFn: () => ActivityTypeService.getActivityTypes() });
    const options = data.map((t) => ({ value: t.id, label: t.name, description: t.activityCategory?.name }));
    return (
        <Select
            selectedOption={options.find((o) => o.value === value) ?? null}
            options={options}
            statusType={isLoading ? 'loading' : 'finished'}
            onChange={({ detail }) => onChange(detail.selectedOption.value ?? '')}
            filteringType="auto"
            expandToViewport
            autoFocus={autoFocus}
            placeholder="Choose an activity type"
        />
    );
}

export function OptionPicker({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: SelectProps.Option[]; placeholder: string }) {
    return (
        <Select
            selectedOption={options.find((o) => o.value === value) ?? null}
            options={options}
            onChange={({ detail }) => onChange(detail.selectedOption.value ?? '')}
            placeholder={placeholder}
            expandToViewport
        />
    );
}

export function RolePicker({ value, onChange, autoFocus }: { value: string; onChange: (id: string) => void; autoFocus?: boolean }) {
    const { data = [], isLoading } = useQuery({ queryKey: ['participantRoles'], queryFn: () => ParticipantRoleService.getRoles() });
    const options = data.map((r) => ({ value: r.id, label: r.name }));
    return (
        <Select
            selectedOption={options.find((o) => o.value === value) ?? null}
            options={options}
            statusType={isLoading ? 'loading' : 'finished'}
            onChange={({ detail }) => onChange(detail.selectedOption.value ?? '')}
            filteringType="auto"
            expandToViewport
            autoFocus={autoFocus}
            placeholder="Choose a role"
        />
    );
}

export function ParticipantPicker({ value, onChange, initialLabel, inTableCell = false }: {
    value: string;
    onChange: (id: string) => void;
    /** Name of the initial participant, if known, so that it shows right away instead of once the options have loaded. */
    initialLabel?: string;
    inTableCell?: boolean;
}) {
    const [initialValue] = useState(value);
    return (
        <AsyncEntitySelect
            value={value}
            onChange={onChange}
            entityType="participant"
            fetchFunction={(params) => ParticipantService.getParticipantsFlexible(params)}
            fetchByIdFunction={(id) => ParticipantService.getParticipantById(id)}
            formatOption={(p) => ({ value: p.id, label: p.name, description: p.email || undefined })}
            valueLabel={value === initialValue ? initialLabel : undefined}
            autoFocus={inTableCell}
            expandToViewport={inTableCell}
            placeholder="Search for a participant"
            ariaLabel="Select participant"
        />
    );
}
