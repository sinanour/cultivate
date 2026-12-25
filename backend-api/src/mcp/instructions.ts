/** What an agent should know about Cultivate before using its tools; sent when it connects. */
export const MCP_INSTRUCTIONS = `Cultivate records community-building activities: who takes part, where and when.

Records and how they relate:
- Participants are people. Their homes are venues, recorded as an address history (the latest entry is the current home). They can belong to populations.
- Activities (classes, groups, gatherings) have an activity type (within a category), a status (PLANNED, ACTIVE, COMPLETED, CANCELLED), a start date and an optional end date (none means ongoing). Where they take place is a venue history.
- Participants take part in activities through assignments: a participant, a participant role (such as Tutor) and an optional period.
- Venues are places in a geographic area. Geographic areas form a hierarchy (country > province > city > neighbourhood ...).

Working with the tools:
- Tools act as the signed-in user, with their role and the geographic areas they are authorized for (get_current_user). Records outside those areas are invisible or refused.
- Look up IDs before changing anything: find records with the list_* tools (use filters and pagination: page and limit), and reference data with list_activity_types, list_participant_roles, list_populations and list_geographic_areas. Never guess an ID.
- Updates take the record's current "version" from the get or list tool; on a VERSION_CONFLICT, read the record again and retry. Send only the fields to change.
- Dates are ISO 8601. Date-only filters use YYYY-MM-DD.
- Errors come back as results with the HTTP status and the API's error body: read them and correct the request.
- To change many records at once, use the bulk_* tools rather than many single updates.
- Before deleting or merging, confirm with the user. Merges and deletes can be reverted only by undo_last_change, and only while they are the user's most recent change; imports cannot be undone.
- The user's most recent change can be reverted with get_last_change then undo_last_change.`;
