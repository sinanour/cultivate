import { z } from 'zod';
import { ActivityStatus, VenueType } from '@prisma/client';

/** Most records one bulk edit or bulk delete may touch. */
export const BULK_EDIT_MAX_IDS = 500;

const uuid = z.string().guid('Invalid ID format');

/** A calendar date (YYYY-MM-DD) or an ISO 8601 date-time. */
export const dateInput = z
    .string()
    .refine((v) => /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(v) && !Number.isNaN(Date.parse(v)), 'Invalid date');

const nullableText = (max: number, label: string) =>
    z.union([z.string().max(max, `${label} must be at most ${max} characters`), z.null()]).optional();

/** At least one change, and nothing the schema does not know. */
const changesOf = <T extends z.ZodRawShape>(shape: T) =>
    z
        .object(shape)
        .strict()
        .refine((changes) => Object.values(changes).some((v) => v !== undefined), 'Choose at least one field to change');

export const VenueBulkChangesSchema = changesOf({
    name: z.string().trim().min(1, 'Name is required').max(200, 'Name must be at most 200 characters').optional(),
    address: z.string().trim().min(1, 'Address is required').max(500, 'Address must be at most 500 characters').optional(),
    geographicAreaId: uuid.optional(),
    venueType: z.union([z.nativeEnum(VenueType), z.null()]).optional(),
    latitude: z.union([z.number().min(-90).max(90), z.null()]).optional(),
    longitude: z.union([z.number().min(-180).max(180), z.null()]).optional(),
});

export const ParticipantBulkChangesSchema = changesOf({
    name: z.string().trim().min(1, 'Name is required').max(200, 'Name must be at most 200 characters').optional(),
    nickname: nullableText(100, 'Nickname'),
    email: z.union([z.string().trim().email('Invalid email format'), z.null()]).optional(),
    phone: nullableText(20, 'Phone'),
    notes: nullableText(1000, 'Notes'),
    dateOfBirth: z
        .union([dateInput.refine((v) => new Date(v) < new Date(), 'Date of birth must be in the past'), z.null()])
        .optional(),
    dateOfDeath: z
        .union([dateInput.refine((v) => new Date(v) < new Date(), 'Date of death cannot be in the future'), z.null()])
        .optional(),
    dateOfRegistration: z.union([dateInput, z.null()]).optional(),
    /** Moves the participants to this home venue (appends an address-history record). */
    homeVenueId: uuid.optional(),
    /** When the move took effect; defaults to now. Only with homeVenueId. */
    homeVenueSince: dateInput.optional(),
    /** Corrects where the participants live now: replaces the venue of the current address-history record, or adds a first one. */
    currentHomeVenueId: uuid.optional(),
    addPopulationIds: z.array(uuid).max(50).optional(),
    removePopulationIds: z.array(uuid).max(50).optional(),
});

export const ActivityBulkChangesSchema = changesOf({
    name: z.string().trim().min(1, 'Name is required').max(200, 'Name must be at most 200 characters').optional(),
    activityTypeId: uuid.optional(),
    status: z.nativeEnum(ActivityStatus).optional(),
    startDate: dateInput.optional(),
    endDate: z.union([dateInput, z.null()]).optional(),
    notes: nullableText(2000, 'Notes'),
    additionalParticipantCount: z.number().int().positive('Must be a positive whole number').nullable().optional(),
    /** Moves the activities to this venue (appends a venue-history record). */
    venueId: uuid.optional(),
    /** When the move took effect; defaults to now. Only with venueId. */
    venueSince: dateInput.optional(),
    /** Corrects where the activities take place now: replaces the venue of the current venue-history record, or adds a first one. */
    currentVenueId: uuid.optional(),
});

const ids = z.array(uuid).min(1, 'Select at least one record').max(BULK_EDIT_MAX_IDS, `At most ${BULK_EDIT_MAX_IDS} records at a time`);

const bulkUpdateOf = <C extends z.ZodType>(changes: C) =>
    z.object({
        ids,
        changes,
        /** Versions the client loaded, to detect concurrent edits. */
        versions: z.record(z.string(), z.number().int().positive()).optional(),
        /** The global geographic area filter in force in the client. */
        geographicAreaId: uuid.nullable().optional(),
    });

export const VenueBulkUpdateSchema = bulkUpdateOf(VenueBulkChangesSchema);
export const ParticipantBulkUpdateSchema = bulkUpdateOf(ParticipantBulkChangesSchema)
    .refine((b) => !(b.changes.email && b.ids.length > 1), {
        message: 'Email addresses are unique, so an email can only be set on one participant at a time',
        path: ['changes', 'email'],
    })
    .refine((b) => !b.changes.homeVenueSince || b.changes.homeVenueId, {
        message: 'A home venue date needs a home venue',
        path: ['changes', 'homeVenueSince'],
    })
    .refine((b) => !(b.changes.homeVenueId && b.changes.currentHomeVenueId), {
        message: 'Either move participants to a venue or correct their current one, not both',
        path: ['changes', 'currentHomeVenueId'],
    });
export const ActivityBulkUpdateSchema = bulkUpdateOf(ActivityBulkChangesSchema)
    .refine((b) => !b.changes.venueSince || b.changes.venueId, {
        message: 'A venue date needs a venue',
        path: ['changes', 'venueSince'],
    })
    .refine((b) => !(b.changes.venueId && b.changes.currentVenueId), {
        message: 'Either move activities to a venue or correct their current one, not both',
        path: ['changes', 'currentVenueId'],
    });

export const BulkDeleteSchema = z.object({
    ids,
    geographicAreaId: uuid.nullable().optional(),
});

export type VenueBulkUpdate = z.infer<typeof VenueBulkUpdateSchema>;
export type ParticipantBulkUpdate = z.infer<typeof ParticipantBulkUpdateSchema>;
export type ActivityBulkUpdate = z.infer<typeof ActivityBulkUpdateSchema>;
export type BulkDelete = z.infer<typeof BulkDeleteSchema>;
