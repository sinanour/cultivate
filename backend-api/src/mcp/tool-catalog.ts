/**
 * Every API route, as an MCP tool or excluded with a reason (see .kiro/specs/mcp-server/design.md, Tools).
 *
 * Adding an API route? Add it here. A test fails otherwise. Input schemas come from the route's own validation
 * schemas; describe here what they cannot say: what the tool is for, and how it relates to the others.
 */

export type Access = 'read' | 'write';
export type JsonSchema = Record<string, unknown>;

export interface ToolDefinition {
    name: string;
    title: string;
    description: string;
    /** `read` for routes that change nothing (including POSTs that only compute), `write` for the rest */
    access: Access;
    /** JSON Schema of the query parameters the route's validation schema, if it has one, does not describe */
    query?: JsonSchema;
    /** JSON Schema of the body, for routes that read one without a validation schema */
    body?: JsonSchema;
    /** Multipart routes: the form field the file goes in. The tool takes the file's text instead of a body. */
    upload?: { field: string; accept: string };
    /** Mark as destructive even though the method is not DELETE (bulk deletes, merges) */
    destructive?: boolean;
}

// ------------------------------------------------------------------ Shared schemas and wording

const str = (description: string, extra: JsonSchema = {}): JsonSchema => ({ type: 'string', description, ...extra });
const int = (description: string, extra: JsonSchema = {}): JsonSchema => ({ type: 'integer', description, ...extra });

/** Any further query parameters, sent as named: `filter[name][contains]` and the like. */
const ANY_PARAMETER: JsonSchema = {
    anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }, { type: 'array', items: { type: 'string' } }],
};

const PAGINATION = {
    page: int('Page number, from 1. With page or limit the response has `pagination` (total, totalPages)', { minimum: 1 }),
    limit: int('Items per page (default 50, at most 100)', { minimum: 1, maximum: 100 }),
};
const AREA_FILTER = {
    geographicAreaId: str('Only records in this geographic area and the areas within it (the app\'s region filter)'),
};

/** One value or several, for the filters that match any of them. */
const oneOrMore = (description: string): JsonSchema => ({
    anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    description,
});

function listQuery(columns: string, sortable: string, extra: Record<string, JsonSchema> = {}): JsonSchema {
    return {
        type: 'object',
        description:
            `Query parameters. Filter with keys of the form \`filter[<column>][<operator>]\` (columns: ${columns}); ` +
            'operators: text `eq`, `ne`, `contains`, `notContains`, `startsWith`, `notStartsWith`; enumerations `eq`, `ne`; ' +
            'dates (YYYY-MM-DD) `eq`, `ne`, `lt`, `lte`, `gt`, `gte`; columns that can be empty also take `blank` (true/false). ' +
            'Give an array for several values. Text matches ignore case. Example: {"filter[name][contains]": "smith", "page": 1}.',
        properties: {
            ...PAGINATION,
            sortBy: str(`Column to sort by: ${sortable}`),
            sortOrder: { type: 'string', enum: ['asc', 'desc'] },
            ...AREA_FILTER,
            ...extra,
        },
        additionalProperties: ANY_PARAMETER,
    };
}

const PAGED_QUERY: JsonSchema = {
    type: 'object',
    properties: { ...PAGINATION, ...AREA_FILTER },
    additionalProperties: ANY_PARAMETER,
};

const AREA_QUERY: JsonSchema = { type: 'object', properties: { ...AREA_FILTER }, additionalProperties: ANY_PARAMETER };

const VERSION_NOTE =
    'Send the record\'s current `version` (from the get or list tool): the change is refused with a VERSION_CONFLICT if ' +
    'someone else changed it since, in which case read it again and retry.';
const UNDO_NOTE = 'The change can be reverted with undo_last_change.';
const MERGE_NOTE =
    'The source record is deleted and everything that referred to it (history, participation, memberships) moves to ' +
    'the destination; `reconciledFields` can take field values from the source. Cannot be undone except with ' +
    'undo_last_change right after.';
const BULK_NOTE =
    'Up to 500 IDs. `changes` holds only the fields to set; `versions` ({id: version}) guards against overwriting ' +
    'changes made meanwhile. Only records inside the user\'s authorized areas can be changed.';
const EXPORT_NOTE = 'Returns CSV text (the same file as the Export button). Use the list tool for structured data.';

// ------------------------------------------------------------------ The catalog

export const TOOL_CATALOG: Record<string, ToolDefinition> = {
    // ---- Current user
    'GET /api/v1/auth/me': {
        name: 'get_current_user', title: 'Who am I', access: 'read',
        description: 'The signed-in user this agent acts as: ID, name, email and role (ADMINISTRATOR, EDITOR, READ_ONLY or PII_RESTRICTED). The role decides what the other tools allow.',
    },
    'POST /api/v1/auth/invalidate-tokens/:userId': {
        name: 'sign_out_user_everywhere', title: 'Sign a user out everywhere', access: 'write',
        description: 'Administrators: end every session of the given user, on all devices, including their connected apps. Others can only sign themselves out (which would end this connection too).',
    },
    'GET /api/v1/users/me/profile': {
        name: 'get_my_profile', title: 'Get my profile', access: 'read',
        description: 'The signed-in user\'s profile: display name, email, role, theme and dates.',
    },
    'PUT /api/v1/users/me/profile': {
        name: 'update_my_profile', title: 'Update my profile', access: 'write',
        description: 'Change the signed-in user\'s display name, or their password (needs the current password; changing it signs them out everywhere, ending this connection). Cannot be undone.',
    },
    'PUT /api/v1/users/me/preferences': {
        name: 'update_my_preferences', title: 'Update my preferences', access: 'write',
        description: 'Change the signed-in user\'s web app preferences, such as the colour theme (SYSTEM, LIGHT or DARK).',
    },

    // ---- Users (administrators)
    'GET /api/v1/users': {
        name: 'list_users', title: 'List users', access: 'read',
        description: 'Administrators: all user accounts with their roles.',
        query: PAGED_QUERY,
    },
    'GET /api/v1/users/:id': {
        name: 'get_user', title: 'Get user', access: 'read',
        description: 'Administrators: one user account.',
    },
    'POST /api/v1/users': {
        name: 'create_user', title: 'Create user', access: 'write',
        description: 'Administrators: create a user account with an email, password, role and optional display name. Cannot be undone.',
    },
    'PUT /api/v1/users/:id': {
        name: 'update_user', title: 'Update user', access: 'write',
        description: 'Administrators: change a user\'s name, email, role or password. A new password signs them out everywhere. Cannot be undone.',
    },
    'DELETE /api/v1/users/:id': {
        name: 'delete_user', title: 'Delete user', access: 'write',
        description: 'Administrators: delete a user account, with their saved reports and connected apps. Cannot be undone.',
    },
    'GET /api/v1/users/:userId/geographic-authorizations': {
        name: 'list_user_area_rules', title: 'List a user\'s area rules', access: 'read',
        description: 'Administrators: the geographic authorization rules of a user (ALLOW or DENY per area). A user with no rules may see every area.',
    },
    'POST /api/v1/users/:userId/geographic-authorizations': {
        name: 'add_user_area_rule', title: 'Add an area rule for a user', access: 'write',
        description: 'Administrators: allow (ALLOW) or deny (DENY) a user access to a geographic area and the areas within it. ALLOW rules restrict the user to the allowed areas. Cannot be undone.',
        body: {
            type: 'object',
            properties: {
                geographicAreaId: str('The area', { format: 'uuid' }),
                ruleType: { type: 'string', enum: ['ALLOW', 'DENY'] },
            },
            required: ['geographicAreaId', 'ruleType'],
        },
    },
    'DELETE /api/v1/users/:userId/geographic-authorizations/:authId': {
        name: 'remove_user_area_rule', title: 'Remove an area rule from a user', access: 'write',
        description: 'Administrators: remove one geographic authorization rule from a user. Cannot be undone.',
    },
    'GET /api/v1/users/:userId/authorized-areas': {
        name: 'get_user_authorized_areas', title: 'Get a user\'s effective areas', access: 'read',
        description: 'Administrators: the areas a user can effectively see and change, after applying their rules (full access, and read-only ancestors).',
    },

    // ---- Configuration: activity categories and types, participant roles, populations
    'GET /api/v1/activity-categories': {
        name: 'list_activity_categories', title: 'List activity categories', access: 'read',
        description: 'The categories that group activity types.',
    },
    'GET /api/v1/activity-categories/:id': {
        name: 'get_activity_category', title: 'Get activity category', access: 'read',
        description: 'One activity category.',
    },
    'POST /api/v1/activity-categories': {
        name: 'create_activity_category', title: 'Create activity category', access: 'write',
        description: `Administrators: add an activity category. ${UNDO_NOTE}`,
    },
    'PUT /api/v1/activity-categories/:id': {
        name: 'update_activity_category', title: 'Update activity category', access: 'write',
        description: `Administrators: rename an activity category. ${VERSION_NOTE}`,
    },
    'DELETE /api/v1/activity-categories/:id': {
        name: 'delete_activity_category', title: 'Delete activity category', access: 'write',
        description: `Administrators: remove an activity category that no activity type uses. ${UNDO_NOTE}`,
    },
    'GET /api/v1/activity-types': {
        name: 'list_activity_types', title: 'List activity types', access: 'read',
        description: 'The types of activity (each with its category). Use their IDs as `activityTypeId` when creating activities.',
    },
    'POST /api/v1/activity-types': {
        name: 'create_activity_type', title: 'Create activity type', access: 'write',
        description: `Administrators: add an activity type in a category. ${UNDO_NOTE}`,
    },
    'PUT /api/v1/activity-types/:id': {
        name: 'update_activity_type', title: 'Update activity type', access: 'write',
        description: `Administrators: rename an activity type or move it to another category. ${VERSION_NOTE}`,
    },
    'DELETE /api/v1/activity-types/:id': {
        name: 'delete_activity_type', title: 'Delete activity type', access: 'write',
        description: `Administrators: remove an activity type that no activity uses. ${UNDO_NOTE}`,
    },
    'POST /api/v1/activity-types/:destinationId/merge': {
        name: 'merge_activity_types', title: 'Merge activity types', access: 'write', destructive: true,
        description: `Merge one activity type (sourceId) into another (destinationId). ${MERGE_NOTE}`,
    },
    'GET /api/v1/roles': {
        name: 'list_participant_roles', title: 'List participant roles', access: 'read',
        description: 'The roles a participant can have in an activity (such as Tutor or Participant). Use their IDs as `roleId` when adding participants to activities.',
    },
    'POST /api/v1/roles': {
        name: 'create_participant_role', title: 'Create participant role', access: 'write',
        description: `Administrators: add a participant role. ${UNDO_NOTE}`,
    },
    'PUT /api/v1/roles/:id': {
        name: 'update_participant_role', title: 'Update participant role', access: 'write',
        description: `Administrators: rename a participant role. ${VERSION_NOTE}`,
    },
    'DELETE /api/v1/roles/:id': {
        name: 'delete_participant_role', title: 'Delete participant role', access: 'write',
        description: `Administrators: remove a participant role that no assignment uses. ${UNDO_NOTE}`,
    },
    'GET /api/v1/populations': {
        name: 'list_populations', title: 'List populations', access: 'read',
        description: 'The populations participants can belong to (groups used to break down analytics).',
    },
    'POST /api/v1/populations': {
        name: 'create_population', title: 'Create population', access: 'write',
        description: `Administrators: add a population. ${UNDO_NOTE}`,
    },
    'PUT /api/v1/populations/:id': {
        name: 'update_population', title: 'Update population', access: 'write',
        description: `Administrators: rename a population. ${UNDO_NOTE}`,
    },
    'DELETE /api/v1/populations/:id': {
        name: 'delete_population', title: 'Delete population', access: 'write',
        description: `Administrators: remove a population and every participant's membership in it. ${UNDO_NOTE}`,
    },
    'POST /api/v1/populations/:destinationId/merge': {
        name: 'merge_populations', title: 'Merge populations', access: 'write', destructive: true,
        description: `Merge one population (sourceId) into another (destinationId): its members join the destination. ${MERGE_NOTE}`,
    },

    // ---- Participants
    'GET /api/v1/participants': {
        name: 'list_participants', title: 'List participants', access: 'read',
        description: 'Find participants (people). Paginate with page and limit for large lists; each item then has its `currentVenue` (home). Filter by name, email, age cohort, population or home venue. Returns IDs and versions needed by the other participant tools.',
        query: listQuery(
            'name, ageCohort (Child, Junior Youth, Youth, Young Adult, Adult, Unknown, Deceased), populations, email, phone, venueName, venueAddress, venueGeographicArea, venueType',
            'name, ageCohort, populations, email, phone, venueName, venueAddress, venueLocation, venueGeographicArea, venueType'
        ),
    },
    'GET /api/v1/participants/filter-values': {
        name: 'list_participant_filter_values', title: 'Values to filter participants by', access: 'read',
        description: 'The distinct values of a participant column (such as venueName or populations) among the participants the user may see, to choose filter values.',
    },
    'GET /api/v1/participants/:id': {
        name: 'get_participant', title: 'Get participant', access: 'read',
        description: 'One participant with their details and current `version`.',
    },
    'POST /api/v1/participants': {
        name: 'create_participant', title: 'Create participant', access: 'write',
        description: `Add a participant (person). Only name is required. Dates are ISO 8601 timestamps (such as 2010-05-01T00:00:00.000Z). Give homeVenueId to record where they live. ${UNDO_NOTE}`,
    },
    'PUT /api/v1/participants/:id': {
        name: 'update_participant', title: 'Update participant', access: 'write',
        description: `Change a participant's details; send only the fields to change, and null to clear one. ${VERSION_NOTE} ${UNDO_NOTE}`,
    },
    'DELETE /api/v1/participants/:id': {
        name: 'delete_participant', title: 'Delete participant', access: 'write',
        description: `Remove a participant, with their address history, participation and population memberships. ${UNDO_NOTE}`,
    },
    'GET /api/v1/participants/:id/activities': {
        name: 'list_participant_activities', title: 'List a participant\'s activities', access: 'read',
        description: 'The activities a participant takes part in, with their role and participation period in each.',
    },
    'GET /api/v1/participants/:id/address-history': {
        name: 'list_participant_address_history', title: 'List a participant\'s homes', access: 'read',
        description: 'Where a participant has lived: venues with the date they moved in (effectiveFrom; null means "always"). The latest is their current home.',
    },
    'POST /api/v1/participants/:id/address-history': {
        name: 'add_participant_address', title: 'Add a home to a participant', access: 'write',
        description: `Record that a participant lives (or lived) at a venue from a date (effectiveFrom, null for "always"). Each date can only be used once per participant. ${UNDO_NOTE}`,
    },
    'PUT /api/v1/participants/:id/address-history/:historyId': {
        name: 'update_participant_address', title: 'Update a participant\'s home', access: 'write',
        description: `Change the venue or date of one entry in a participant's address history. ${UNDO_NOTE}`,
    },
    'DELETE /api/v1/participants/:id/address-history/:historyId': {
        name: 'delete_participant_address', title: 'Remove a participant\'s home', access: 'write',
        description: `Remove one entry from a participant's address history. ${UNDO_NOTE}`,
    },
    'GET /api/v1/participants/:participantId/populations': {
        name: 'list_participant_populations', title: 'List a participant\'s populations', access: 'read',
        description: 'The populations a participant belongs to.',
    },
    'POST /api/v1/participants/:participantId/populations': {
        name: 'add_participant_to_population', title: 'Add a participant to a population', access: 'write',
        description: `Make a participant a member of a population. ${UNDO_NOTE}`,
    },
    'DELETE /api/v1/participants/:participantId/populations/:populationId': {
        name: 'remove_participant_from_population', title: 'Remove a participant from a population', access: 'write',
        description: `End a participant's membership of a population. ${UNDO_NOTE}`,
    },
    'PATCH /api/v1/participants/bulk': {
        name: 'bulk_update_participants', title: 'Update many participants', access: 'write',
        description: `Set the same values on many participants at once, such as adding or removing populations or setting a home. ${BULK_NOTE} ${UNDO_NOTE}`,
    },
    'POST /api/v1/participants/bulk-delete': {
        name: 'bulk_delete_participants', title: 'Delete many participants', access: 'write', destructive: true,
        description: `Remove up to 500 participants at once. ${UNDO_NOTE}`,
    },
    'POST /api/v1/participants/:destinationId/merge': {
        name: 'merge_participants', title: 'Merge duplicate participants', access: 'write', destructive: true,
        description: `Merge a duplicate participant (sourceId) into another (destinationId). ${MERGE_NOTE}`,
    },
    'GET /api/v1/participants/export': {
        name: 'export_participants_csv', title: 'Export participants (CSV)', access: 'read',
        description: EXPORT_NOTE, query: AREA_QUERY,
    },

    // ---- Venues
    'GET /api/v1/venues': {
        name: 'list_venues', title: 'List venues', access: 'read',
        description: 'Find venues: the places where activities happen and participants live (public buildings and private residences), each in a geographic area. Paginate with page and limit for large lists. filter[activeFrom] and filter[activeUntil] (YYYY-MM-DD) find venues in use in a period; give today for both to find the current ones.',
        query: listQuery(
            'name, address, geographicArea, venueType (PUBLIC_BUILDING, PRIVATE_RESIDENCE)',
            'name, address, location, geographicArea, venueType',
            {
                'filter[activeFrom]': str('Only venues where an activity took place or a participant lived on or after this day (YYYY-MM-DD)'),
                'filter[activeUntil]': str('Only venues where an activity took place or a participant lived on or before this day (YYYY-MM-DD)'),
            }
        ),
    },
    'GET /api/v1/venues/filter-values': {
        name: 'list_venue_filter_values', title: 'Values to filter venues by', access: 'read',
        description: 'The distinct values of a venue column (such as geographicArea) among the venues the user may see.',
    },
    'GET /api/v1/venues/:id': {
        name: 'get_venue', title: 'Get venue', access: 'read',
        description: 'One venue with its address, location, geographic area and current `version`.',
    },
    'POST /api/v1/venues': {
        name: 'create_venue', title: 'Create venue', access: 'write',
        description: `Add a venue in a geographic area (geographicAreaId; use list_geographic_areas). Latitude and longitude are optional; geocode_address can find them. ${UNDO_NOTE}`,
    },
    'PUT /api/v1/venues/:id': {
        name: 'update_venue', title: 'Update venue', access: 'write',
        description: `Change a venue's name, address, location, type or area. ${VERSION_NOTE} ${UNDO_NOTE}`,
    },
    'DELETE /api/v1/venues/:id': {
        name: 'delete_venue', title: 'Delete venue', access: 'write',
        description: `Remove a venue that no activity or participant refers to. ${UNDO_NOTE}`,
    },
    'GET /api/v1/venues/:id/activities': {
        name: 'list_venue_activities', title: 'List a venue\'s activities', access: 'read',
        description: 'The activities held at a venue.',
    },
    'GET /api/v1/venues/:id/participants': {
        name: 'list_venue_residents', title: 'List a venue\'s residents', access: 'read',
        description: 'The participants whose current home is this venue.',
    },
    'GET /api/v1/venues/:id/move-preview': {
        name: 'preview_venue_move', title: 'Preview moving out of a venue', access: 'read',
        description: 'What move_out_of_venue would do: the activities and residents of a venue that would move to another venue on a date, and the activities that would be cancelled.',
    },
    'POST /api/v1/venues/:id/move': {
        name: 'move_out_of_venue', title: 'Move activities and residents to another venue', access: 'write',
        description: `Record that the activities and/or residents of a venue moved to another venue on a date (adds venue and address history), optionally cancelling activities. Preview first with preview_venue_move. ${UNDO_NOTE}`,
    },
    'PATCH /api/v1/venues/bulk': {
        name: 'bulk_update_venues', title: 'Update many venues', access: 'write',
        description: `Set the same values on many venues at once (such as their area or type). ${BULK_NOTE} ${UNDO_NOTE}`,
    },
    'POST /api/v1/venues/bulk-delete': {
        name: 'bulk_delete_venues', title: 'Delete many venues', access: 'write', destructive: true,
        description: `Remove up to 500 venues at once. ${UNDO_NOTE}`,
    },
    'POST /api/v1/venues/:destinationId/merge': {
        name: 'merge_venues', title: 'Merge duplicate venues', access: 'write', destructive: true,
        description: `Merge a duplicate venue (sourceId) into another (destinationId). ${MERGE_NOTE}`,
    },
    'GET /api/v1/venues/export': {
        name: 'export_venues_csv', title: 'Export venues (CSV)', access: 'read',
        description: EXPORT_NOTE, query: AREA_QUERY,
    },

    // ---- Activities
    'GET /api/v1/activities': {
        name: 'list_activities', title: 'List activities', access: 'read',
        description: 'Find activities (classes, groups, gatherings). Paginate with page and limit; each item then has its `currentVenue`. Filter by name, type, status, dates or venue; filter[activeFrom] and filter[activeUntil] (YYYY-MM-DD) find activities active in a period.',
        query: listQuery(
            'name, type (the name of the activity type), startDate, endDate, status (PLANNED, ACTIVE, COMPLETED, CANCELLED), updatedAt, venueName, venueAddress, venueGeographicArea, venueType (PUBLIC_BUILDING, PRIVATE_RESIDENCE)',
            'name, type, startDate, endDate, status, updatedAt, venueName, venueAddress, venueLocation, venueGeographicArea, venueType',
            {
                limit: int('Items per page (default and maximum 100)'),
                'filter[activityTypeIds]': oneOrMore('Only activities of these types (IDs from list_activity_types)'),
                'filter[activityCategoryIds]': oneOrMore('Only activities whose type is in these categories (IDs from list_activity_categories)'),
                'filter[populationIds]': oneOrMore('Only activities with participants in these populations (IDs from list_populations)'),
                'filter[roleIds]': oneOrMore('Only activities with participants in these roles (IDs from list_participant_roles)'),
                'filter[ageCohorts]': oneOrMore('Only activities with participants in these age cohorts: Child, Junior Youth, Youth, Young Adult, Adult, Unknown, Deceased'),
                'filter[status]': oneOrMore('Only activities with these statuses: PLANNED, ACTIVE, COMPLETED, CANCELLED'),
                'filter[name]': str('Only activities whose name contains this text'),
                'filter[activeFrom]': str('Only activities ongoing, or ending on or after this day (YYYY-MM-DD)'),
                'filter[activeUntil]': str('Only activities started on or before this day (YYYY-MM-DD)'),
            }
        ),
    },
    'GET /api/v1/activities/filter-values': {
        name: 'list_activity_filter_values', title: 'Values to filter activities by', access: 'read',
        description: 'The distinct values of an activity column (such as type or venueName) among the activities the user may see.',
    },
    'GET /api/v1/activities/:id': {
        name: 'get_activity', title: 'Get activity', access: 'read',
        description: 'One activity with its type, status, dates and current `version`.',
    },
    'POST /api/v1/activities': {
        name: 'create_activity', title: 'Create activity', access: 'write',
        description: `Add an activity: name, activityTypeId (list_activity_types), startDate, optional endDate (none means ongoing) and status (PLANNED, ACTIVE, COMPLETED, CANCELLED). Give venueIds to record where it takes place. ${UNDO_NOTE}`,
    },
    'PUT /api/v1/activities/:id': {
        name: 'update_activity', title: 'Update activity', access: 'write',
        description: `Change an activity's name, type, status or dates; send only the fields to change. ${VERSION_NOTE} ${UNDO_NOTE}`,
    },
    'DELETE /api/v1/activities/:id': {
        name: 'delete_activity', title: 'Delete activity', access: 'write',
        description: `Remove an activity with its venue history and participation. ${UNDO_NOTE}`,
    },
    'GET /api/v1/activities/:id/venues': {
        name: 'list_activity_venues', title: 'List an activity\'s venues', access: 'read',
        description: 'Where an activity has been held: venues with the date it moved there (effectiveFrom; null means since it started). The latest is its current venue.',
    },
    'POST /api/v1/activities/:id/venues': {
        name: 'add_activity_venue', title: 'Add a venue to an activity', access: 'write',
        description: `Record that an activity is (or was) held at a venue from a date (effectiveFrom, null for "since it started"). ${UNDO_NOTE}`,
    },
    'PUT /api/v1/activities/:id/venues/:venueHistoryId': {
        name: 'update_activity_venue', title: 'Update an activity\'s venue', access: 'write',
        description: `Change the venue or date of one entry in an activity's venue history. ${UNDO_NOTE}`,
    },
    'DELETE /api/v1/activities/:id/venue-history/:venueHistoryId': {
        name: 'delete_activity_venue', title: 'Remove an activity\'s venue', access: 'write',
        description: `Remove one entry from an activity's venue history. ${UNDO_NOTE}`,
    },
    'GET /api/v1/activities/:id/participants': {
        name: 'list_activity_participants', title: 'List an activity\'s participants', access: 'read',
        description: 'The assignments of an activity: each participant with their role and participation period (effectiveFrom/effectiveTo; null means from the activity\'s start / to its end).',
    },
    'POST /api/v1/activities/:id/participants': {
        name: 'add_participant_to_activity', title: 'Add a participant to an activity', access: 'write',
        description: `Assign a participant to an activity in a role (roleId from list_participant_roles), optionally for a period. Periods of the same participant and role must not overlap. ${UNDO_NOTE}`,
    },
    'PUT /api/v1/activities/:id/participants/assignments/:assignmentId': {
        name: 'update_assignment', title: 'Update an assignment', access: 'write',
        description: `Change one assignment (from list_activity_participants): its participant, role, period or notes. ${UNDO_NOTE}`,
    },
    'DELETE /api/v1/activities/:id/participants/assignments/:assignmentId': {
        name: 'delete_assignment', title: 'Remove an assignment', access: 'write',
        description: `Remove one assignment (one period of one participant in one role) from an activity. ${UNDO_NOTE}`,
    },
    'PUT /api/v1/activities/:id/participants/:participantId': {
        name: 'update_activity_participant', title: 'Update a participant\'s role in an activity', access: 'write',
        description: `Older form of update_assignment, by participant: change the role or notes of a participant's assignment. Prefer update_assignment. ${UNDO_NOTE}`,
    },
    'DELETE /api/v1/activities/:id/participants/:participantId': {
        name: 'remove_participant_from_activity', title: 'Remove a participant from an activity', access: 'write',
        description: `Remove all of a participant's assignments from an activity. ${UNDO_NOTE}`,
    },
    'PATCH /api/v1/activities/bulk': {
        name: 'bulk_update_activities', title: 'Update many activities', access: 'write',
        description: `Set the same values on many activities at once (such as status, type, or a venue from a date). ${BULK_NOTE} ${UNDO_NOTE}`,
    },
    'POST /api/v1/activities/bulk-delete': {
        name: 'bulk_delete_activities', title: 'Delete many activities', access: 'write', destructive: true,
        description: `Remove up to 500 activities at once. ${UNDO_NOTE}`,
    },
    'POST /api/v1/activities/:destinationId/merge': {
        name: 'merge_activities', title: 'Merge duplicate activities', access: 'write', destructive: true,
        description: `Merge a duplicate activity (sourceId) into another (destinationId). ${MERGE_NOTE}`,
    },
    'GET /api/v1/activities/export': {
        name: 'export_activities_csv', title: 'Export activities (CSV)', access: 'read',
        description: EXPORT_NOTE, query: AREA_QUERY,
    },
    'GET /api/v1/activities/participation/export': {
        name: 'export_participation_csv', title: 'Export participation (CSV)', access: 'read',
        description: `One row per participant per activity, with role and period. ${EXPORT_NOTE}`, query: AREA_QUERY,
    },

    // ---- Geographic areas
    'GET /api/v1/geographic-areas': {
        name: 'list_geographic_areas', title: 'List geographic areas', access: 'read',
        description: 'The hierarchy of geographic areas (countries, provinces, cities, neighbourhoods...) the user may see. filter[name] finds areas by name anywhere in the hierarchy; filter[parentGeographicAreaId] lists the areas directly within one (or use list_geographic_area_children).',
        query: {
            type: 'object',
            properties: {
                ...PAGINATION,
                depth: int('Return the top-level areas with this many levels of children nested inside'),
                'filter[name]': str('Only areas whose name contains this text'),
                'filter[areaType]': str('Only areas of this type, such as COUNTRY, PROVINCE, CITY or NEIGHBOURHOOD'),
                'filter[parentGeographicAreaId]': str('Only the areas directly within this one'),
                ...AREA_FILTER,
            },
            additionalProperties: ANY_PARAMETER,
        },
    },
    'GET /api/v1/geographic-areas/:id': {
        name: 'get_geographic_area', title: 'Get geographic area', access: 'read',
        description: 'One geographic area with its type, parent and current `version`.',
    },
    'GET /api/v1/geographic-areas/:id/children': {
        name: 'list_geographic_area_children', title: 'List areas within an area', access: 'read',
        description: 'The areas directly within a geographic area.', query: PAGED_QUERY,
    },
    'GET /api/v1/geographic-areas/:id/venues': {
        name: 'list_geographic_area_venues', title: 'List venues in an area', access: 'read',
        description: 'The venues in a geographic area and the areas within it.',
    },
    'GET /api/v1/geographic-areas/:id/statistics': {
        name: 'get_geographic_area_statistics', title: 'Get area statistics', access: 'read',
        description: 'Counts of activities, participants and venues in a geographic area and the areas within it.',
    },
    'POST /api/v1/geographic-areas/batch-ancestors': {
        name: 'get_geographic_area_ancestors', title: 'Get the ancestors of areas', access: 'read',
        description: 'For each of up to 100 areas, the IDs of the areas it lies within, from its parent up to the top.',
        body: { type: 'object', properties: { areaIds: { type: 'array', items: { type: 'string', format: 'uuid' }, maxItems: 100 } }, required: ['areaIds'] },
    },
    'POST /api/v1/geographic-areas/batch-details': {
        name: 'get_geographic_areas', title: 'Get several areas', access: 'read',
        description: 'The details of up to 100 geographic areas at once, by ID.',
        body: { type: 'object', properties: { areaIds: { type: 'array', items: { type: 'string', format: 'uuid' }, maxItems: 100 } }, required: ['areaIds'] },
    },
    'POST /api/v1/geographic-areas': {
        name: 'create_geographic_area', title: 'Create geographic area', access: 'write',
        description: `Add a geographic area of a type (such as CITY or NEIGHBOURHOOD) within a parent area (parentGeographicAreaId; none for a top-level area). ${UNDO_NOTE}`,
    },
    'PUT /api/v1/geographic-areas/:id': {
        name: 'update_geographic_area', title: 'Update geographic area', access: 'write',
        description: `Rename a geographic area, change its type, or move it under another parent. ${VERSION_NOTE} ${UNDO_NOTE}`,
    },
    'DELETE /api/v1/geographic-areas/:id': {
        name: 'delete_geographic_area', title: 'Delete geographic area', access: 'write',
        description: `Remove a geographic area that has no venues or areas within it. ${UNDO_NOTE}`,
    },
    'POST /api/v1/geographic-areas/:destinationId/merge': {
        name: 'merge_geographic_areas', title: 'Merge geographic areas', access: 'write', destructive: true,
        description: `Merge a duplicate geographic area (sourceId) into another (destinationId): its venues and child areas move. ${MERGE_NOTE}`,
    },
    'GET /api/v1/geographic-areas/export': {
        name: 'export_geographic_areas_csv', title: 'Export geographic areas (CSV)', access: 'read',
        description: EXPORT_NOTE, query: AREA_QUERY,
    },
    'POST /api/v1/geographic-areas/import': {
        name: 'import_geographic_areas_csv', title: 'Import geographic areas (CSV)', access: 'write',
        description: 'Create geographic areas from CSV text with the columns of export_geographic_areas_csv (name, areaType, parent). Cannot be undone: check the CSV first.',
        upload: { field: 'file', accept: 'text/csv' },
    },

    // ---- Import (mapped CSV)
    'GET /api/v1/imports/fields': {
        name: 'list_import_fields', title: 'List importable fields', access: 'read',
        description: 'The fields a CSV import can fill (venue, participant, activity, assignment and population fields), to map file columns to in preview_import and commit_import.',
    },
    'POST /api/v1/imports/parse': {
        name: 'parse_import_file', title: 'Read a CSV file for import', access: 'read',
        description: 'Read CSV text: its headers, rows and suggested column mappings. Then send the rows and mappings to preview_import.',
        upload: { field: 'file', accept: 'text/csv' },
    },
    'POST /api/v1/imports/preview': {
        name: 'preview_import', title: 'Preview an import', access: 'read',
        description: 'Dry run of commit_import: which records would be created or matched, and which rows have errors. Changes nothing.',
    },
    'POST /api/v1/imports/commit': {
        name: 'commit_import', title: 'Import rows', access: 'write',
        description: 'Import parsed rows with column mappings, all or nothing. Preview first. Cannot be undone.',
    },

    // ---- Analytics and map
    'GET /api/v1/analytics/engagement': {
        name: 'get_engagement_metrics', title: 'Engagement metrics', access: 'read',
        description: 'Counts of activities and participants (at the start and end of a period, and over it), optionally grouped by activity category, type, venue or geographic area, and filtered. The Engagement dashboard.',
    },
    'POST /api/v1/analytics/engagement-optimized': {
        name: 'get_engagement_metrics_table', title: 'Engagement metrics (table)', access: 'read',
        description: 'The same metrics as get_engagement_metrics in a compact tabular form, efficient for many groups.',
    },
    'POST /api/v1/analytics/role-distribution': {
        name: 'get_role_distribution', title: 'Role distribution', access: 'read',
        description: 'How many participants hold each participant role, for the same filters as engagement metrics.',
    },
    'GET /api/v1/analytics/growth': {
        name: 'get_growth_metrics', title: 'Growth metrics', access: 'read',
        description: 'Numbers of activities and participants per period (DAY, WEEK, MONTH or YEAR) over time, optionally grouped. The Growth dashboard.',
    },
    'GET /api/v1/analytics/geographic': {
        name: 'get_geographic_breakdown', title: 'Geographic breakdown', access: 'read',
        description: 'Engagement metrics for each area directly within a geographic area (or each top-level area).',
    },
    'GET /api/v1/analytics/activity-lifecycle': {
        name: 'get_activity_lifecycle', title: 'Activity lifecycle', access: 'read',
        description: 'How many activities started and completed in a period, by category or type.',
    },
    'GET /api/v1/map/activities': {
        name: 'list_activity_map_markers', title: 'Activities on the map', access: 'read',
        description: 'Map markers for activities (at their current venue\'s location), filtered like the map page. Coordinates and IDs only; use get_activity for details.',
    },
    'GET /api/v1/map/activities/:id/popup': {
        name: 'get_activity_map_popup', title: 'Activity map popup', access: 'read',
        description: 'The short summary of an activity shown in its map popup.',
    },
    'GET /api/v1/map/participant-homes': {
        name: 'list_participant_home_map_markers', title: 'Participant homes on the map', access: 'read',
        description: 'Map markers for the venues where participants live, with how many live at each.',
    },
    'GET /api/v1/map/participant-homes/:venueId/popup': {
        name: 'get_participant_home_map_popup', title: 'Participant home map popup', access: 'read',
        description: 'The participants living at a venue, as shown in its map popup.',
    },
    'GET /api/v1/map/venues': {
        name: 'list_venue_map_markers', title: 'Venues on the map', access: 'read',
        description: 'Map markers for venues.',
    },
    'GET /api/v1/map/venues/:id/popup': {
        name: 'get_venue_map_popup', title: 'Venue map popup', access: 'read',
        description: 'The short summary of a venue shown in its map popup.',
    },
    'GET /api/v1/geocoding/search': {
        name: 'geocode_address', title: 'Find an address', access: 'read',
        description: 'Look up an address or place name: candidate addresses with latitude and longitude, to fill in when creating or updating venues.',
    },

    // ---- Saved reports
    'GET /api/v1/saved-reports': {
        name: 'list_saved_reports', title: 'List saved reports', access: 'read',
        description: 'The saved Engagement and Growth reports the user owns, was shared, or that are public: their filters and grouping.',
    },
    'GET /api/v1/saved-reports/shareable-users': {
        name: 'list_report_share_candidates', title: 'Users to share reports with', access: 'read',
        description: 'The users a saved report can be shared with.',
    },
    'GET /api/v1/saved-reports/:id': {
        name: 'get_saved_report', title: 'Get saved report', access: 'read',
        description: 'One saved report with its filters (and the names of the records they refer to).',
    },
    'POST /api/v1/saved-reports': {
        name: 'create_saved_report', title: 'Save a report', access: 'write',
        description: `Save filters for the Engagement or Growth report under a name, optionally shared or public. ${UNDO_NOTE}`,
    },
    'PUT /api/v1/saved-reports/:id': {
        name: 'update_saved_report', title: 'Update saved report', access: 'write',
        description: `Change a saved report's name, filters or sharing. ${VERSION_NOTE} ${UNDO_NOTE}`,
    },
    'DELETE /api/v1/saved-reports/:id': {
        name: 'delete_saved_report', title: 'Delete saved report', access: 'write',
        description: `Remove a saved report (owner only). ${UNDO_NOTE}`,
    },

    // ---- Undo
    'GET /api/v1/undo': {
        name: 'get_last_change', title: 'What can be undone', access: 'read',
        description: 'The user\'s most recent change that can be undone (action "undo"), or redone once undone (action "redo"), with its ID and a description. Null when there is none.',
    },
    'POST /api/v1/undo': {
        name: 'undo_last_change', title: 'Undo the last change', access: 'write',
        description: 'Revert the user\'s most recent change, by the ID from get_last_change. All or nothing: refused with UNDO_CONFLICT if any affected record changed since. Only the very last change can be undone.',
    },
    'POST /api/v1/undo/redo': {
        name: 'redo_last_change', title: 'Redo an undone change', access: 'write',
        description: 'Apply again a change that was just undone, by the ID get_last_change gives with action "redo".',
    },
};

/** Routes that are deliberately not tools, with the reason. */
export const EXCLUDED_ROUTES: Record<string, string> = {
    'GET /api/v1/docs/openapi.json': 'API documentation, not an action',
    'POST /api/v1/auth/login': 'Password sign-in: agents authenticate with OAuth',
    'POST /api/v1/auth/logout': 'Session management of the web app',
    'POST /api/v1/auth/refresh': 'Session tokens of the web app: agents refresh through OAuth',
    'POST /api/v1/auth/request-password-reset': 'Password reset is for the user, by email',
    'POST /api/v1/auth/reset-password': 'Password reset is for the user, by email',
    'POST /api/v1/auth/invalidate-tokens': 'Would end the agent\'s own access; the user does this in the web app',
    'POST /api/v1/sync/batch': 'The offline synchronization protocol of the apps; the entity tools do the same',
    'GET /api/v1/oauth/requests/:id': 'OAuth consent: only the user may approve access',
    'POST /api/v1/oauth/requests/:id/decision': 'OAuth consent: only the user may approve access',
    'GET /api/v1/oauth/grants': 'Connected apps are managed by the user in the web app',
    'DELETE /api/v1/oauth/grants/:id': 'Connected apps are managed by the user in the web app',
    'GET /api/v1/backups': 'Backups are managed by administrators in the web app',
    'PUT /api/v1/backups/settings': 'Backups are managed by administrators in the web app',
    'POST /api/v1/backups': 'Backups are managed by administrators in the web app',
    'DELETE /api/v1/backups/:id': 'Backups are managed by administrators in the web app',
    'POST /api/v1/backups/:id/restore': 'Replaces all data and ends the agent\'s own access; administrators do this in the web app',
    'GET /api/v1/backups/:id/archive': 'Backups are managed by administrators in the web app',
    'POST /api/v1/backups/import': 'Backups are managed by administrators in the web app',
    'GET /api/v1/backups/operations/:id': 'Follows a backup or restore, which agents cannot start',
};

// ------------------------------------------------------------------ Lookup by request

interface CompiledRoute {
    method: string;
    pattern: RegExp;
    params: number;
    access: Access;
}

let compiled: CompiledRoute[] | undefined;

function compile(): CompiledRoute[] {
    if (!compiled) {
        compiled = Object.entries(TOOL_CATALOG)
            .map(([key, tool]) => {
                const [method, path] = key.split(' ');
                const source = path
                    .split('/')
                    .map((segment) => (segment.startsWith(':') ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
                    .join('/');
                return {
                    method,
                    pattern: new RegExp(`^${source}/?$`),
                    params: (path.match(/:/g) ?? []).length,
                    access: tool.access,
                };
            })
            // Static segments win over parameters: /participants/export before /participants/:id
            .sort((a, b) => a.params - b.params);
    }
    return compiled;
}

/**
 * Whether a request reads or changes data, by the catalog. Requests the catalog does not know are judged by their
 * method: GET and HEAD read, anything else may write.
 */
export function routeAccess(method: string, path: string): Access {
    const upper = method.toUpperCase();
    const lookup = upper === 'HEAD' ? 'GET' : upper;
    const match = compile().find((r) => r.method === lookup && r.pattern.test(path));
    if (match) return match.access;
    return lookup === 'GET' ? 'read' : 'write';
}
