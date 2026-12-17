import type { TableProps } from '@cloudscape-design/components/table';
import type { Activity, Participant } from '../../types';
import type { ActivityBulkChanges, ParticipantBulkChanges } from '../../services/api/bulk-edit.service';
import { dateOfBirthError, dateOfDeathError } from '../../utils/age-cohort.utils';
import { ACTIVITY_STATUS_OPTIONS } from './bulkEditFields';
import { customEdit, dateEdit, multiEdit, optionalText, selectEdit, textEdit, textValue, toDay } from './inlineEditors';
import { ActivityTypePicker, PopulationPicker } from './pickers';

/**
 * Inline editors of the fields of a participant or an activity, shared by the list pages and the tables of
 * associated records. `get` finds the record in a row: the row itself, or a record nested in it (the participant of
 * an assignment, say).
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function participantEdits<T>(get: (row: T) => Participant | undefined) {
    return {
        name: textEdit<T>('Name', (r) => get(r)?.name, { required: true, maxLength: 200 }),
        // The age cohort is calculated from these dates, so editing it sets the one that decides it.
        ageCohort: dateEdit<T>('Date of birth or death', (r) => get(r)?.dateOfDeath || get(r)?.dateOfBirth, {
            constraintText: (r) => (get(r)?.dateOfDeath ? 'Date of Death' : 'Date of Birth'),
            validate: (v, r) => {
                const p = get(r);
                return p?.dateOfDeath ? dateOfDeathError(v, toDay(p.dateOfBirth)) : dateOfBirthError(v);
            },
        }),
        email: textEdit<T>('Email', (r) => get(r)?.email, {
            validate: (v) => (EMAIL.test(v) ? undefined : 'Enter a valid email address'),
        }),
        phone: textEdit<T>('Phone', (r) => get(r)?.phone, { maxLength: 20 }),
        populations: multiEdit<T>(
            'Populations',
            (r) => (get(r)?.populations ?? []).map(({ id }) => id),
            (value, setValue, r) => (
                <PopulationPicker value={value} onChange={setValue} initialPopulations={get(r)?.populations} inTableCell />
            ),
        ),
    } satisfies Record<string, TableProps.EditConfig<T>>;
}

/**
 * The changes to a participant from an edit of each of the columns of `participantEdits`, or undefined when the edit
 * changes nothing.
 */
export const participantChanges: Record<
    keyof ReturnType<typeof participantEdits>,
    (value: unknown, participant: Participant) => ParticipantBulkChanges | undefined
> = {
    name: (value) => ({ name: textValue(value) }),
    email: (value) => ({ email: optionalText(value) }),
    phone: (value) => ({ phone: optionalText(value) }),
    // The date of death of deceased participants (clearing it makes them living again), and the date of birth of
    // everyone else.
    ageCohort: (value, participant) => ({
        [participant.dateOfDeath ? 'dateOfDeath' : 'dateOfBirth']: textValue(value) || null,
    }),
    populations: (value, participant) => {
        const after = value as string[];
        const before = (participant.populations ?? []).map((p) => p.id);
        const added = after.filter((id) => !before.includes(id));
        const removed = before.filter((id) => !after.includes(id));
        if (!added.length && !removed.length) return undefined;
        return {
            ...(added.length ? { addPopulationIds: added } : {}),
            ...(removed.length ? { removePopulationIds: removed } : {}),
        };
    },
};

export function activityEdits<T>(get: (row: T) => Activity | undefined) {
    return {
        name: textEdit<T>('Name', (r) => get(r)?.name, { required: true, maxLength: 200 }),
        type: customEdit<T>(
            'Type',
            (r) => get(r)?.activityTypeId,
            (value, setValue) => <ActivityTypePicker value={value} onChange={setValue} autoFocus />,
            { required: true },
        ),
        status: selectEdit<T>('Status', ACTIVITY_STATUS_OPTIONS, (r) => get(r)?.status),
    } satisfies Record<string, TableProps.EditConfig<T>>;
}

/** The changes to an activity from an edit of each of the columns of `activityEdits`, or undefined for none. */
export const activityChanges: Record<
    keyof ReturnType<typeof activityEdits>,
    (value: unknown) => ActivityBulkChanges | undefined
> = {
    name: (value) => ({ name: textValue(value) }),
    type: (value) => (value ? { activityTypeId: String(value) } : undefined),
    status: (value) => (value ? { status: value as Activity['status'] } : undefined),
};
