import { suggestMapping, FIELDS, fieldsFor } from '../../services/import/import-fields';
import { detectDateOrder, parseDate, parseList, parseStatus, parseVenueType, statusFromDates } from '../../services/import/import-values';

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('import value parsing', () => {
    it.each([
        ['2024-03-31', 'MDY', '2024-03-31'],
        ['2024/3/5', 'DMY', '2024-03-05'],
        ['2024-03-31T15:00:00Z', 'MDY', '2024-03-31'],
        ['3/5/2024', 'MDY', '2024-03-05'],
        ['3/5/2024', 'DMY', '2024-05-03'],
        ['31.12.99', 'DMY', '1999-12-31'],
        ['5 March 2024', 'MDY', '2024-03-05'],
    ] as const)('reads %s as %s order', (value, order, expected) => {
        expect(parseDate(value, order)).toEqual(utc(expected));
    });

    it.each(['31/02/2024', '13/13/2024', 'soon', '2024'])('rejects %s', (value) => {
        expect(parseDate(value, 'DMY')).toBeNull();
    });

    it('detects the date order only when the values settle it', () => {
        expect(detectDateOrder(['3/4/2024', '25/4/2024'])).toBe('DMY');
        expect(detectDateOrder(['4/25/2024', 'not a date'])).toBe('MDY');
        expect(detectDateOrder(['3/4/2024', '2024-12-31'])).toBeNull();
        expect(detectDateOrder(['25/4/2024', '4/25/2024'])).toBeNull();
    });

    it('reads enums and lists leniently', () => {
        expect(parseVenueType('Private Residence')).toBe('PRIVATE_RESIDENCE');
        expect(parseVenueType('public')).toBe('PUBLIC_BUILDING');
        expect(parseVenueType('park')).toBeNull();
        expect(parseStatus('Canceled')).toBe('CANCELLED');
        expect(parseList(' Youth; Families ,, Neighbours|x ')).toEqual(['Youth', 'Families', 'Neighbours', 'x']);
    });

    it('derives a status for new activities from their dates', () => {
        const today = utc('2025-06-01');
        expect(statusFromDates(utc('2025-01-01'), utc('2025-02-01'), today)).toBe('COMPLETED');
        expect(statusFromDates(utc('2025-01-01'), null, today)).toBe('ACTIVE');
        expect(statusFromDates(utc('2025-07-01'), null, today)).toBe('PLANNED');
    });
});

describe('import column suggestions', () => {
    it('maps labels and common synonyms, each field once', () => {
        const mapping = suggestMapping(['Activity', 'Type', 'Start', 'Participant', 'E-mail', 'Role', 'Joined', 'Email address'], 'participation');
        expect(mapping).toEqual({
            0: 'activity.name',
            1: 'activity.activityType',
            2: 'activity.startDate',
            3: 'participant.name',
            4: 'participant.email',
            5: 'participation.role',
            6: 'participation.joined',
        });
    });

    it('reads ambiguous headers by what each row describes', () => {
        expect(suggestMapping(['Name', 'Address'], 'venues')).toEqual({ 0: 'venue.name', 1: 'venue.address' });
        expect(suggestMapping(['Name', 'Address'], 'participants')).toEqual({ 0: 'participant.name', 1: 'homeVenue.address' });
        expect(suggestMapping(['Name', 'Venue'], 'activities')).toEqual({ 0: 'activity.name', 1: 'activityVenue.name' });
    });

    it('still maps the headers of exports made before they followed the templates', () => {
        const venues = ['id', 'name', 'address', 'geographicAreaId', 'geographicAreaName', 'latitude', 'longitude', 'venueType', 'createdAt'];
        expect(suggestMapping(venues, 'venues')).toEqual({
            0: 'venue.id', 1: 'venue.name', 2: 'venue.address', 3: 'venue.geographicArea', 5: 'venue.latitude', 6: 'venue.longitude', 7: 'venue.venueType',
        });
        const participants = ['id', 'name', 'nickname', 'email', 'phone', 'notes', 'dateOfBirth', 'dateOfDeath', 'ageCohort', 'dateOfRegistration',
            'homeVenueName', 'homeVenueAddress', 'homeVenueGeographicArea', 'populations'];
        expect(Object.values(suggestMapping(participants, 'participants'))).toHaveLength(13);
        const activities = ['id', 'name', 'activityTypeId', 'activityTypeName', 'startDate', 'endDate', 'status', 'additionalParticipantCount',
            'notes', 'venueName', 'venueAddress', 'venueGeographicArea'];
        expect(Object.values(suggestMapping(activities, 'activities'))).toHaveLength(11);
    });

    it('maps every template header (field label) to its own field', () => {
        for (const rowType of ['venues', 'participants', 'activities', 'participation'] as const) {
            const fields = fieldsFor(rowType);
            const mapping = suggestMapping(fields.map((f) => f.label), rowType);
            expect(Object.values(mapping)).toEqual(fields.map((f) => f.key));
        }
        expect(new Set(FIELDS.map((f) => f.label)).size).toBe(FIELDS.length);
    });
});
