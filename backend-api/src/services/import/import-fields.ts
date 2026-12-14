/**
 * The import field catalog: what a CSV column can be mapped to.
 *
 * Fields belong to slots (a record a row can describe or refer to); a row type offers a fixed set of slots.
 * Labels double as the headers of templates and exports, and every label is also an auto-mapping synonym, so
 * both map themselves.
 */

export type RowType = 'venues' | 'participants' | 'activities' | 'participation';
export type SlotKey = 'venue' | 'participant' | 'homeVenue' | 'activity' | 'activityVenue' | 'participation';
export type FieldKind = 'id' | 'text' | 'date' | 'number' | 'integer' | 'enum' | 'reference' | 'list';

export interface ImportField {
    /** `${slot}.${name}` */
    key: string;
    slot: SlotKey;
    name: string;
    label: string;
    kind: FieldKind;
    description?: string;
    /** Required to create a record in this slot (a matched record needs only its key). */
    requiredToCreate?: boolean;
    /** Can be given one value for the whole import, used where a row has none (see FIXABLE_FIELDS). */
    fixable?: boolean;
}

export interface ImportSlot {
    key: SlotKey;
    label: string;
    description: string;
}

export interface ImportRowType {
    key: RowType;
    label: string;
    description: string;
    slots: SlotKey[];
}

export const ROW_TYPES: ImportRowType[] = [
    {
        key: 'venues',
        label: 'Venues',
        description: 'Each row is a venue.',
        slots: ['venue'],
    },
    {
        key: 'participants',
        label: 'Participants',
        description: 'Each row is a participant, optionally with their home venue and populations.',
        slots: ['participant', 'homeVenue'],
    },
    {
        key: 'activities',
        label: 'Activities',
        description: 'Each row is an activity, optionally with its venue.',
        slots: ['activity', 'activityVenue'],
    },
    {
        key: 'participation',
        label: 'Activity participation',
        description:
            'Each row is one participant taking part in one activity. Participants, activities and venues are matched or created as needed.',
        slots: ['participation', 'activity', 'participant', 'activityVenue', 'homeVenue'],
    },
];

export const SLOTS: ImportSlot[] = [
    { key: 'venue', label: 'Venue', description: 'Matched by ID, or by name and address.' },
    { key: 'participant', label: 'Participant', description: 'Matched by ID, email, or name (and date of birth when given).' },
    { key: 'homeVenue', label: 'Home venue', description: "The participant's home. Matched by name and/or address, or created in the given geographic area." },
    { key: 'activity', label: 'Activity', description: 'Matched by ID, or by name (and start date and type when given).' },
    { key: 'activityVenue', label: 'Activity venue', description: 'Where the activity takes place. Matched by name and/or address, or created in the given geographic area.' },
    { key: 'participation', label: 'Participation', description: "The participant's role and participation period in the activity." },
];

const DATE_HELP = 'Dates like 2024-03-31, 3/31/2024 or 31/3/2024 (choose the order when importing).';

const field = (
    slot: SlotKey,
    name: string,
    label: string,
    kind: FieldKind,
    extra: Partial<Pick<ImportField, 'description' | 'requiredToCreate'>> = {}
): ImportField => ({ key: `${slot}.${name}`, slot, name, label, kind, ...extra });

const NEW_AREA_HELP =
    'A name that matches no area becomes a new top-level area when creating missing records (only for users without geographic restrictions).';
const AREA_TYPE_HELP = 'The type of a new geographic area, such as Neighbourhood or City. Defaults to Neighbourhood.';

const venueReferenceFields = (slot: 'homeVenue' | 'activityVenue', prefix: string, sinceLabel: string, sinceHelp: string) => [
    field(slot, 'name', `${prefix} name`, 'text', { description: 'Defaults to the address when a new venue is created.' }),
    field(slot, 'address', `${prefix} address`, 'text', { requiredToCreate: true }),
    field(slot, 'geographicArea', `${prefix} geographic area`, 'reference', {
        requiredToCreate: true,
        description: `Name or ID of a geographic area. Needed only to create a new venue. ${NEW_AREA_HELP}`,
    }),
    field(slot, 'geographicAreaType', `${prefix} geographic area type`, 'enum', { description: AREA_TYPE_HELP }),
    field(slot, 'since', sinceLabel, 'date', { description: `${sinceHelp} ${DATE_HELP}` }),
];

/**
 * Fields that can be given one value for the whole import ("fixed values"). A fixed value is used where a
 * row has no value of its own, and only for what the row creates: new venues, participants, activities,
 * participation periods and venue history. It never narrows matching and never changes existing records.
 * Role and Joined also pick the participation period a row refers to, as a mapped column would.
 */
export const FIXABLE_FIELDS: ReadonlySet<string> = new Set([
    'venue.geographicArea',
    'venue.venueType',
    'homeVenue.geographicArea',
    'homeVenue.since',
    'participant.dateOfRegistration',
    'participant.populations',
    'activity.activityType',
    'activity.status',
    'activity.startDate',
    'activity.endDate',
    'activityVenue.geographicArea',
    'activityVenue.since',
    'participation.role',
    'participation.joined',
    'participation.left',
]);

const ALL_FIELDS: ImportField[] = [
    field('venue', 'id', 'Venue ID', 'id', { description: 'Only to update venues exported from Cultivate.' }),
    field('venue', 'name', 'Venue name', 'text', { requiredToCreate: true }),
    field('venue', 'address', 'Venue address', 'text', { requiredToCreate: true }),
    field('venue', 'geographicArea', 'Geographic area', 'reference', { requiredToCreate: true, description: `Name or ID of a geographic area. ${NEW_AREA_HELP}` }),
    field('venue', 'geographicAreaType', 'Geographic area type', 'enum', { description: AREA_TYPE_HELP }),
    field('venue', 'venueType', 'Venue type', 'enum', { description: 'Public building or private residence.' }),
    field('venue', 'latitude', 'Latitude', 'number'),
    field('venue', 'longitude', 'Longitude', 'number'),

    field('participant', 'id', 'Participant ID', 'id', { description: 'Only to update participants exported from Cultivate.' }),
    field('participant', 'name', 'Participant name', 'text', { requiredToCreate: true }),
    field('participant', 'nickname', 'Nickname', 'text'),
    field('participant', 'email', 'Email', 'text'),
    field('participant', 'phone', 'Phone', 'text'),
    field('participant', 'dateOfBirth', 'Date of birth', 'date', { description: DATE_HELP }),
    field('participant', 'dateOfDeath', 'Date of death', 'date', { description: `Empty for living participants. ${DATE_HELP}` }),
    field('participant', 'dateOfRegistration', 'Date of registration', 'date', { description: DATE_HELP }),
    field('participant', 'notes', 'Participant notes', 'text'),
    field('participant', 'populations', 'Populations', 'list', {
        description: 'Names of existing populations, separated by commas or semicolons. Added to, never removed.',
    }),
    ...venueReferenceFields('homeVenue', 'Home venue', 'Home since', 'When the participant moved in; empty means from the start for new participants and today for moves.'),

    field('activity', 'id', 'Activity ID', 'id', { description: 'Only to update activities exported from Cultivate.' }),
    field('activity', 'name', 'Activity name', 'text', { requiredToCreate: true }),
    field('activity', 'activityType', 'Activity type', 'reference', { requiredToCreate: true, description: 'Name or ID of an existing activity type.' }),
    field('activity', 'status', 'Status', 'enum', {
        description: 'Planned, active, completed or cancelled. When empty, new activities get one from their dates.',
    }),
    field('activity', 'startDate', 'Start date', 'date', { requiredToCreate: true, description: DATE_HELP }),
    field('activity', 'endDate', 'End date', 'date', { description: `Empty for ongoing activities. ${DATE_HELP}` }),
    field('activity', 'notes', 'Activity notes', 'text'),
    field('activity', 'additionalParticipantCount', 'Additional participants', 'integer', {
        description: 'Participants who are not recorded individually.',
    }),
    ...venueReferenceFields('activityVenue', 'Activity venue', 'At venue since', 'When the activity moved to this venue; empty means from the start for new activities and today for moves.'),

    field('participation', 'role', 'Role', 'reference', { description: 'Name or ID of an existing role. Defaults to Participant.' }),
    field('participation', 'joined', 'Joined', 'date', { description: `Empty means from the activity's start. ${DATE_HELP}` }),
    field('participation', 'left', 'Left', 'date', { description: `Empty means until the activity's end. ${DATE_HELP}` }),
    field('participation', 'notes', 'Participation notes', 'text'),
];

export const FIELDS: ImportField[] = ALL_FIELDS.map((f) => (FIXABLE_FIELDS.has(f.key) ? { ...f, fixable: true } : f));

export const FIELDS_BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));

/** Lower-case, letters and digits only: "Date of Birth" → "dateofbirth". */
export function normalizeHeader(header: string): string {
    return header.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
}

/** Header synonyms that mean the same field in every row type (labels are added automatically). */
const SYNONYMS: Record<string, string[]> = {
    'venue.id': ['venueid'],
    'venue.name': ['venue', 'venuename'],
    'venue.address': ['venueaddress', 'streetaddress'],
    // Older exports carry both the area ID and name; the ID comes first in the file, so it wins.
    'venue.geographicArea': ['geographicareaid', 'geographicareaname', 'area', 'areaname', 'neighbourhood', 'neighborhood', 'locality', 'cluster'],
    'venue.geographicAreaType': ['areatype'],
    'venue.venueType': ['venuetype', 'type'],
    'venue.latitude': ['lat'],
    'venue.longitude': ['lng', 'lon', 'long'],

    'participant.id': ['participantid'],
    'participant.name': ['participant', 'participantname', 'fullname', 'person'],
    'participant.nickname': ['nickname', 'preferredname'],
    'participant.email': ['email', 'emailaddress', 'participantemail', 'mail'],
    'participant.phone': ['phone', 'phonenumber', 'telephone', 'mobile', 'cell'],
    'participant.dateOfBirth': ['dateofbirth', 'dob', 'birthdate', 'birthday', 'born'],
    'participant.dateOfDeath': ['dateofdeath', 'dod', 'deathdate', 'died'],
    'participant.dateOfRegistration': ['dateofregistration', 'registrationdate', 'registered'],
    'participant.populations': ['populations', 'population'],
    'homeVenue.name': ['homevenuename', 'homevenue', 'home'],
    'homeVenue.address': ['homevenueaddress', 'homeaddress'],
    'homeVenue.geographicArea': ['homevenuegeographicarea', 'homearea'],
    'homeVenue.geographicAreaType': ['homeareatype'],
    'homeVenue.since': ['homesince', 'movedin', 'addresssince'],

    'activity.id': ['activityid'],
    'activity.name': ['activity', 'activityname'],
    // Older exports carry both the type ID and name; the ID comes first in the file, so it wins.
    'activity.activityType': ['activitytypeid', 'activitytypename', 'activitytype'],
    'activity.status': ['status', 'activitystatus'],
    'activity.startDate': ['startdate', 'start', 'started', 'activitystartdate'],
    'activity.endDate': ['enddate', 'end', 'ended', 'activityenddate'],
    'activity.notes': ['activitynotes'],
    'activity.additionalParticipantCount': ['additionalparticipantcount', 'additionalparticipants'],
    'activityVenue.name': ['activityvenue', 'activityvenuename'],
    'activityVenue.address': ['activityvenueaddress'],
    'activityVenue.geographicArea': ['activityvenuegeographicarea', 'activityarea'],
    'activityVenue.geographicAreaType': ['activityareatype'],
    'activityVenue.since': ['atvenuesince', 'venuesince'],

    'participation.role': ['role', 'rolename', 'roleid'],
    'participation.joined': ['joined', 'joineddate', 'datejoined', 'from', 'effectivefrom'],
    'participation.left': ['left', 'leftdate', 'dateleft', 'to', 'until', 'effectiveto'],
    'participation.notes': ['participationnotes', 'assignmentnotes'],
};

/** Ambiguous headers ("name", "address", …) resolved by what each row describes. */
const CONTEXT_SYNONYMS: Record<RowType, Record<string, string>> = {
    venues: { id: 'venue.id', name: 'venue.name', address: 'venue.address' },
    participants: {
        id: 'participant.id',
        name: 'participant.name',
        notes: 'participant.notes',
        address: 'homeVenue.address',
        venue: 'homeVenue.name',
        venuename: 'homeVenue.name',
        venueaddress: 'homeVenue.address',
        geographicarea: 'homeVenue.geographicArea',
        geographicareaname: 'homeVenue.geographicArea',
        area: 'homeVenue.geographicArea',
        geographicareatype: 'homeVenue.geographicAreaType',
        areatype: 'homeVenue.geographicAreaType',
    },
    activities: {
        id: 'activity.id',
        name: 'activity.name',
        notes: 'activity.notes',
        type: 'activity.activityType',
        address: 'activityVenue.address',
        venue: 'activityVenue.name',
        venuename: 'activityVenue.name',
        venueaddress: 'activityVenue.address',
        geographicarea: 'activityVenue.geographicArea',
        geographicareaname: 'activityVenue.geographicArea',
        venuegeographicarea: 'activityVenue.geographicArea',
        area: 'activityVenue.geographicArea',
        geographicareatype: 'activityVenue.geographicAreaType',
        venuegeographicareatype: 'activityVenue.geographicAreaType',
        areatype: 'activityVenue.geographicAreaType',
    },
    participation: {
        name: 'participant.name',
        notes: 'participation.notes',
        type: 'activity.activityType',
        venue: 'activityVenue.name',
        venuename: 'activityVenue.name',
        venueaddress: 'activityVenue.address',
        address: 'homeVenue.address',
    },
};

const GLOBAL_SYNONYMS: Map<string, string> = (() => {
    const map = new Map<string, string>();
    for (const f of FIELDS) {
        for (const s of [normalizeHeader(f.label), ...(SYNONYMS[f.key] ?? [])]) {
            if (!map.has(s)) map.set(s, f.key);
        }
    }
    return map;
})();

export function rowTypeOf(key: string): ImportRowType | undefined {
    return ROW_TYPES.find((t) => t.key === key);
}

/** The fields a row type offers, in the order of its template's (and export's) columns. */
export function fieldsFor(rowType: RowType): ImportField[] {
    return rowTypeOf(rowType)!.slots.flatMap((slot) => FIELDS.filter((f) => f.slot === slot));
}

/**
 * Suggest a target field for each column. A field is suggested at most once (the first matching column
 * wins), and only fields the row type offers are suggested.
 */
export function suggestMapping(headers: string[], rowType: RowType): Record<number, string> {
    const offered = new Set(fieldsFor(rowType).map((f) => f.key));
    const used = new Set<string>();
    const mapping: Record<number, string> = {};
    headers.forEach((header, index) => {
        const norm = normalizeHeader(header);
        if (!norm) return;
        const key = CONTEXT_SYNONYMS[rowType][norm] ?? GLOBAL_SYNONYMS.get(norm);
        if (key && offered.has(key) && !used.has(key)) {
            used.add(key);
            mapping[index] = key;
        }
    });
    return mapping;
}
