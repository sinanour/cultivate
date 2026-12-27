# API Contract: Cultivate

## Overview

This document defines the complete API contract between the Backend API and all client applications (Web Frontend, iOS Mobile App, Android Mobile App). All clients must implement this contract to ensure interoperability and data consistency.

**Version**: 1.0.0  
**Base URL**: `https://api.cultivate.example.com/api/v1`  
**Protocol**: HTTPS only  
**Format**: JSON  
**Authentication**: JWT Bearer tokens

## Authentication

All protected endpoints require a valid JWT token in the Authorization header:

```
Authorization: Bearer <access_token>
```

OAuth 2.1 access tokens, which apps such as AI agents obtain through the MCP server's authorization flow, are accepted
in the same header and act as the user who approved the app. See [OAuth 2.1 and MCP](#oauth-21-and-mcp).

### JWT Token Payload

Access tokens contain the following payload:

```json
{
  "userId": "string (UUID)",
  "email": "string",
  "role": "ADMINISTRATOR | EDITOR | READ_ONLY",
  "iat": "number (issued at timestamp)",
  "exp": "number (expiration timestamp)"
}
```

Clients should decode the JWT token to extract user information. The token is signed and should not be modified.

### Token Expiration

- **Access Token**: 15 minutes (900 seconds)
- **Refresh Token**: 7 days (604800 seconds)

Clients should refresh the access token before it expires using the refresh token.

### Login

**Endpoint**: `POST /auth/login`

**Request**:
```json
{
  "email": "string",
  "password": "string"
}
```

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "accessToken": "string (JWT)",
    "refreshToken": "string"
  }
}
```

**Note**: The JWT access token contains the user information (userId, email, role) in its payload. Clients should decode the token to extract user details. Access tokens expire after 15 minutes (900 seconds).

**Errors**:
- 401: Invalid credentials
- 400: Validation error

### Refresh Token

**Endpoint**: `POST /auth/refresh`

**Request**:
```json
{
  "refreshToken": "string"
}
```

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "accessToken": "string (JWT)",
    "refreshToken": "string"
  }
}
```

**Note**: Returns new access token and refresh token. Refresh tokens expire after 7 days.

**Errors**:
- 401: Invalid or expired refresh token

### Logout

**Endpoint**: `POST /auth/logout`

**Request**: None (requires authentication)

**Response** (200 OK):
```json
{
  "success": true,
  "message": "Logged out successfully"
}
```

**Note**: JWT tokens are stateless, so logout is primarily handled client-side by removing tokens from storage. This endpoint is provided for consistency and potential future server-side token invalidation.

### Get Current User

**Endpoint**: `GET /auth/me`

**Request**: None (requires authentication)

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "string (UUID)",
    "email": "string",
    "role": "ADMINISTRATOR | EDITOR | READ_ONLY",
    "createdAt": "string (ISO 8601)",
    "updatedAt": "string (ISO 8601)"
  }
}
```

**Errors**:
- 401: Not authenticated
- 404: User not found

## Activities

### List Activities

**Endpoint**: `GET /activities`

**Query Parameters**:
- `page` (optional, default: 1): Page number
- `limit` (optional, default: 50, max: 100): Items per page
- `sortBy` (optional): Column to sort by: `name`, `type`, `startDate`, `endDate`, `status`, `updatedAt`, `venueName`, `venueAddress`, `venueLocation`, `venueGeographicArea`, `venueType`. Default order: `startDate` descending, or the last update descending when filtering by `updatedAt`. See [Sorting](#sorting)
- `sortOrder` (optional, default: `asc`): `asc` or `desc`; requires `sortBy`
- `filter[<column>][<operator>]` (optional): Filter by a column: `name`, `type`, `startDate`, `endDate`, `status`, `updatedAt`, `venueName`, `venueAddress`, `venueGeographicArea`, `venueType`. See [Filtering by Column](#filtering-by-column)
- `filter[activeFrom]`, `filter[activeUntil]` (optional): Activities active at some time in this window: started on or before `activeUntil`, and ending on or after `activeFrom` or ongoing. `filter[startDate]` and `filter[endDate]` with a plain value are older names for them
- `filter[activityTypeIds]`, `filter[activityCategoryIds]`, `filter[populationIds]`, `filter[roleIds]`, `filter[ageCohorts]`, `filter[status]` (optional): Activities matching any of these values, separated by commas; `filter[name]`: activities whose name contains this text. Any other `filter[<name>]` is a 400 `VALIDATION_ERROR`

**Response** (200 OK):

**Without Pagination** (when page and limit not provided):
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "name": "string",
      "activityTypeId": "string (UUID)",
      "activityType": {
        "id": "string (UUID)",
        "name": "string",
        "isPredefined": "boolean",
        "version": "number"
      },
      "status": "PLANNED | ACTIVE | COMPLETED | CANCELLED",
      "startDate": "string (ISO 8601)",
      "endDate": "string | null (ISO 8601)",
      "isOngoing": "boolean",
      "createdBy": "string | null (UUID)",
      "version": "number",
      "createdAt": "string (ISO 8601)",
      "updatedAt": "string (ISO 8601)"
    }
  ]
}
```

**With Pagination** (when page or limit provided):
```json
{
  "success": true,
  "data": [...],
  "pagination": {
    "page": "number",
    "limit": "number",
    "total": "number",
    "totalPages": "number"
  }
}
```

Each item of a paginated response also has `currentVenue`: the full venue, including its `geographicArea`, where the activity takes place now, or null if there is none. It is omitted when the request selects `fields`. `geographicAreaId` filters by the area of this current venue, not of earlier ones.

### Get Activity

**Endpoint**: `GET /activities/:id`

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "string (UUID)",
    "name": "string",
    "activityTypeId": "string (UUID)",
    "activityType": {
      "id": "string (UUID)",
      "name": "string",
      "isPredefined": "boolean",
      "version": "number"
    },
    "status": "PLANNED | ACTIVE | COMPLETED | CANCELLED",
    "startDate": "string (ISO 8601)",
    "endDate": "string | null (ISO 8601)",
    "isOngoing": "boolean",
    "createdBy": "string | null (UUID)",
    "version": "number",
    "createdAt": "string (ISO 8601)",
    "updatedAt": "string (ISO 8601)"
  }
}
```

**Errors**:
- 404: Activity not found

### Create Activity

**Endpoint**: `POST /activities`

**Request**:
```json
{
  "name": "string",
  "activityTypeId": "string (UUID)",
  "status": "PLANNED | ACTIVE | COMPLETED | CANCELLED (optional, defaults to PLANNED)",
  "startDate": "string (ISO 8601)",
  "endDate": "string | null (ISO 8601, optional)"
}
```

**Response** (201 Created):
```json
{
  "success": true,
  "data": {
    "id": "string (UUID)",
    "name": "string",
    "activityTypeId": "string (UUID)",
    "activityType": {
      "id": "string (UUID)",
      "name": "string",
      "isPredefined": "boolean",
      "version": "number"
    },
    "status": "PLANNED | ACTIVE | COMPLETED | CANCELLED",
    "startDate": "string (ISO 8601)",
    "endDate": "string | null (ISO 8601)",
    "isOngoing": "boolean",
    "createdBy": "string | null (UUID)",
    "version": "number",
    "createdAt": "string (ISO 8601)",
    "updatedAt": "string (ISO 8601)"
  }
}
```

**Errors**:
- 400: Validation error
- 403: Insufficient permissions

### Update Activity

**Endpoint**: `PUT /activities/:id`

**Request**:
```json
{
  "name": "string (optional)",
  "activityTypeId": "string (UUID, optional)",
  "status": "PLANNED | ACTIVE | COMPLETED | CANCELLED (optional)",
  "startDate": "string (ISO 8601, optional)",
  "endDate": "string | null (ISO 8601, optional)",
  "version": "number (optional, for optimistic locking)"
}
```

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "string (UUID)",
    "name": "string",
    "activityTypeId": "string (UUID)",
    "activityType": {
      "id": "string (UUID)",
      "name": "string",
      "isPredefined": "boolean",
      "version": "number"
    },
    "status": "PLANNED | ACTIVE | COMPLETED | CANCELLED",
    "startDate": "string (ISO 8601)",
    "endDate": "string | null (ISO 8601)",
    "isOngoing": "boolean",
    "createdBy": "string | null (UUID)",
    "version": "number",
    "createdAt": "string (ISO 8601)",
    "updatedAt": "string (ISO 8601)"
  }
}
```

**Errors**:
- 404: Activity not found
- 409: Version conflict (when version provided doesn't match current version)
- 403: Insufficient permissions

### Delete Activity

**Endpoint**: `DELETE /activities/:id`

**Response** (204 No Content)

**Errors**:
- 404: Activity not found
- 403: Insufficient permissions

### Get Activity Venues

**Endpoint**: `GET /activities/:id/venues`

**Response** (200 OK):
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "activityId": "string (UUID)",
      "venueId": "string (UUID)",
      "venue": {
        "id": "string (UUID)",
        "name": "string",
        "address": "string",
        "latitude": "number | null",
        "longitude": "number | null"
      },
      "effectiveFrom": "string (ISO 8601)",
      "effectiveTo": "string | null (ISO 8601)"
    }
  ]
}
```

### Add Activity Venue

**Endpoint**: `POST /activities/:id/venues`

**Request**:
```json
{
  "venueId": "string (UUID)"
}
```

**Response** (201 Created): Activity venue association object wrapped in `{ success: true, data: {...} }`

**Note**: The `effectiveFrom` field is automatically set to the current timestamp and is not included in the request.

### Remove Activity Venue

**Endpoint**: `DELETE /activities/:id/venues/:venueId`

**Response** (204 No Content)

## Participants

### List Participants

**Endpoint**: `GET /participants`

**Query Parameters**:
- `page` (optional, default: 1): Page number
- `limit` (optional, default: 50, max: 100): Items per page
- `sortBy` (optional): Column to sort by: `name`, `ageCohort`, `populations`, `email`, `phone`, `venueName`, `venueAddress`, `venueLocation`, `venueGeographicArea`, `venueType`. Default order: `name`. See [Sorting](#sorting)
- `sortOrder` (optional, default: `asc`): `asc` or `desc`; requires `sortBy`
- `filter[<column>][<operator>]` (optional): Filter by a column: `name`, `ageCohort`, `populations`, `email`, `phone`, `venueName`, `venueAddress`, `venueGeographicArea`, `venueType`. See [Filtering by Column](#filtering-by-column)

**Response** (200 OK):

**Without Pagination**:
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "name": "string",
      "email": "string",
      "phone": "string | null",
      "notes": "string | null",
      "version": "number",
      "createdAt": "string (ISO 8601)",
      "updatedAt": "string (ISO 8601)"
    }
  ]
}
```

**With Pagination**:
```json
{
  "success": true,
  "data": [...],
  "pagination": {
    "page": "number",
    "limit": "number",
    "total": "number",
    "totalPages": "number"
  }
}
```

Each item of a paginated response also has `currentVenue`: the full venue, including its `geographicArea`, where the participant lives now, or null if there is none. It is omitted when the request selects `fields`. `geographicAreaId` filters by the area of this current venue, not of earlier ones.

### Get Participant

**Endpoint**: `GET /participants/:id`

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "string (UUID)",
    "name": "string",
    "email": "string",
    "phone": "string | null",
    "notes": "string | null",
    "dateOfBirth": "string (ISO 8601) | null",
    "dateOfDeath": "string (ISO 8601) | null",
    "ageCohort": "Child | Junior Youth | Youth | Young Adult | Adult | Unknown | Deceased",
    "version": "number",
    "createdAt": "string (ISO 8601)",
    "updatedAt": "string (ISO 8601)"
  }
}
```

### Create Participant

**Endpoint**: `POST /participants`

**Request**:
```json
{
  "name": "string",
  "email": "string",
  "phone": "string (optional)",
  "notes": "string (optional)",
  "dateOfBirth": "string (ISO 8601) (optional)",
  "dateOfDeath": "string (ISO 8601) (optional)",
  "homeVenueId": "string (UUID, optional)"
}
```

**Response** (201 Created): Participant object wrapped in `{ success: true, data: {...} }`

### Update Participant

**Endpoint**: `PUT /participants/:id`

**Request**:
```json
{
  "name": "string (optional)",
  "email": "string (optional)",
  "phone": "string (optional)",
  "notes": "string (optional)",
  "dateOfBirth": "string (ISO 8601) | null (optional)",
  "dateOfDeath": "string (ISO 8601) | null (optional)",
  "homeVenueId": "string (UUID, optional)",
  "version": "number (optional, for optimistic locking)"
}
```

**Response** (200 OK): Updated participant object wrapped in `{ success: true, data: {...} }`

**Errors**:
- 400: Validation error, for example a date of birth or death in the future, or a date of death before the date of birth
- 404: Participant not found
- 409: Version conflict

### Delete Participant

**Endpoint**: `DELETE /participants/:id`

**Response** (204 No Content)

### Get Participant Address History

**Endpoint**: `GET /participants/:id/address-history`

**Response** (200 OK):
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "participantId": "string (UUID)",
      "venueId": "string (UUID)",
      "venue": {
        "id": "string (UUID)",
        "name": "string",
        "address": "string"
      },
      "effectiveFrom": "string (ISO 8601)",
      "effectiveTo": "string | null (ISO 8601)"
    }
  ]
}
```

### Get Participant Activities

**Endpoint**: `GET /participants/:id/activities`

**Response** (200 OK):
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "activityId": "string (UUID)",
      "participantId": "string (UUID)",
      "roleId": "string (UUID)",
      "notes": "string | null",
      "activity": {
        "id": "string (UUID)",
        "name": "string",
        "activityTypeId": "string (UUID)",
        "activityType": {
          "id": "string (UUID)",
          "name": "string",
          "isPredefined": "boolean"
        },
        "status": "PLANNED | ACTIVE | COMPLETED | CANCELLED",
        "startDate": "string (ISO 8601)",
        "endDate": "string | null (ISO 8601)",
        "isOngoing": "boolean"
      },
      "role": {
        "id": "string (UUID)",
        "name": "string",
        "isPredefined": "boolean"
      },
      "createdAt": "string (ISO 8601)"
    }
  ]
}
```

**Errors**:
- 404: Participant not found

## Venues

### List Venues

**Endpoint**: `GET /venues`

**Query Parameters**:
- `page` (optional, default: 1): Page number
- `limit` (optional, default: 50, max: 100): Items per page
- `sortBy` (optional): Column to sort by: `name`, `address`, `location`, `geographicArea`, `venueType`. Default order: `name`. See [Sorting](#sorting)
- `sortOrder` (optional, default: `asc`): `asc` or `desc`; requires `sortBy`
- `filter[<column>][<operator>]` (optional): Filter by a column: `name`, `address`, `geographicArea`, `venueType`. See [Filtering by Column](#filtering-by-column)
- `filter[activeFrom]`, `filter[activeUntil]` (optional): Venues in use at some time in this window of days (`YYYY-MM-DD`, UTC, both included): an activity took place there, or a participant lived there. Give today for both to get the current venues. With only one of them the window is open on the other side; without either, all venues are listed, even those never used. The response is always paginated with this filter

An activity is at a venue from the date of its venue history record, but not before it starts, until it moves or ends. One that is completed or cancelled without an end date counts only on its first day at its last venue. A participant lives at a venue until they move or die. On the day of a move they are at the new venue.

**Errors**:
- 400: `activeFrom` or `activeUntil` is not a day, or `activeFrom` is after `activeUntil` (code: VALIDATION_ERROR)

**Response** (200 OK):

**Without Pagination**:
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "name": "string",
      "address": "string",
      "geographicAreaId": "string (UUID)",
      "geographicArea": {
        "id": "string (UUID)",
        "name": "string",
        "areaType": "string"
      },
      "latitude": "number | null",
      "longitude": "number | null",
      "venueType": "PUBLIC_BUILDING | PRIVATE_RESIDENCE | null",
      "version": "number",
      "createdAt": "string (ISO 8601)",
      "updatedAt": "string (ISO 8601)"
    }
  ]
}
```

**With Pagination**:
```json
{
  "success": true,
  "data": [...],
  "pagination": {
    "page": "number",
    "limit": "number",
    "total": "number",
    "totalPages": "number"
  }
}
```

### Get Venue

**Endpoint**: `GET /venues/:id`

**Response** (200 OK): Single venue object wrapped in `{ success: true, data: {...} }`

### Create Venue

**Endpoint**: `POST /venues`

**Request**:
```json
{
  "name": "string",
  "address": "string",
  "geographicAreaId": "string (UUID)",
  "latitude": "number | null",
  "longitude": "number | null",
  "venueType": "PUBLIC_BUILDING | PRIVATE_RESIDENCE | null"
}
```

**Response** (201 Created): Venue object wrapped in `{ success: true, data: {...} }`

### Update Venue

**Endpoint**: `PUT /venues/:id`

**Request**:
```json
{
  "name": "string (optional)",
  "address": "string (optional)",
  "geographicAreaId": "string (UUID, optional)",
  "latitude": "number (optional)",
  "longitude": "number (optional)",
  "venueType": "PUBLIC_BUILDING | PRIVATE_RESIDENCE (optional)",
  "version": "number (optional, for optimistic locking)"
}
```

**Response** (200 OK): Updated venue object wrapped in `{ success: true, data: {...} }`

**Errors**:
- 404: Venue not found
- 409: Version conflict

### Delete Venue

**Endpoint**: `DELETE /venues/:id`

**Response** (204 No Content)

**Errors**:
- 404: Venue not found
- 400: Venue is referenced by activities or participants (code: REFERENCED_ENTITY)

### Search Venues

**Endpoint**: `GET /venues/search`

**Query Parameters**:
- `q` (required): Search query

**Response** (200 OK): Array of venue objects wrapped in `{ success: true, data: [...] }`

**Note**: The `limit` parameter is not currently implemented.

### Get Venue Activities

**Endpoint**: `GET /venues/:id/activities`

**Response** (200 OK): Array of activities associated with venue wrapped in `{ success: true, data: [...] }`

### Get Venue Participants

**Endpoint**: `GET /venues/:id/participants`

**Response** (200 OK): Array of participants with this venue as home wrapped in `{ success: true, data: [...] }`

## Undo

Each user can undo their own most recent change (EDITOR, ADMINISTRATOR). See `.kiro/specs/undo/design.md`.

**GET** `/api/v1/undo` →
`{ "success": true, "data": { "id": "uuid", "label": "Removed 3 venues", "createdAt": "...", "action": "undo" } }`,
or `"data": null` when there is nothing to undo or redo. `action` is `redo` once the change was undone.

**POST** `/api/v1/undo` with `{ "id": "uuid" }` undoes the change; **POST** `/api/v1/undo/redo` with `{ "id": "uuid" }`
redoes it once undone. Both →
`{ "success": true, "data": { "label": "Removed 3 venues", "removedIds": [], "next": { "id": "uuid", "label": "...", "createdAt": "...", "action": "redo" } } }`.
`removedIds` lists records that no longer exist because of it (such as a record whose creation was undone). `next` is
what `GET` now returns: the redo after an undo, and the undo after a redo, under a new ID.

**Errors:** 409 `UNDO_UNAVAILABLE` (not the caller's most recent change, already undone or redone, or not undone yet
when redoing), 409 `UNDO_CONFLICT` (something was changed since; nothing was changed).

Requests that change data may send an `X-Change-Group` header (up to 64 characters). Consecutive requests with the same
value are undone together.

## Bulk Edit, Import and Export

These endpoints never act outside the caller's **geographic scope**: the areas the user has full access to,
narrowed by the global geographic filter when one is given (`geographicAreaId`). Read-only ancestor areas are
outside the scope. A participant's or activity's area is that of its current venue; when a scope is in force,
records with no current venue are outside it. See `.kiro/specs/bulk-edit-and-import/design.md`.

### Bulk Update

**PATCH** `/api/v1/{venues|participants|activities}/bulk` (EDITOR, ADMINISTRATOR)

```json
{
  "ids": ["uuid", "uuid"],
  "changes": { "venueType": "PUBLIC_BUILDING" },
  "versions": { "uuid": 3, "uuid": 7 },
  "geographicAreaId": "uuid | null"
}
```

Applies the same `changes` to every record (1–500 IDs), in one transaction.

| Entity | `changes` fields |
|---|---|
| venues | `name`, `address`, `geographicAreaId`, `venueType` (nullable), `latitude`, `longitude` (nullable) |
| participants | `name`, `nickname`, `email` (one participant only), `phone`, `notes`, `dateOfBirth`, `dateOfDeath`, `dateOfRegistration` (nullable dates as `YYYY-MM-DD` or ISO date-time), `homeVenueId` + optional `homeVenueSince` (a move: adds to the address history) or `currentHomeVenueId` (a correction: replaces the venue of the current history record, or adds a first, undated one), `addPopulationIds`, `removePopulationIds` |
| activities | `name`, `activityTypeId`, `status`, `startDate`, `endDate` (nullable), `notes`, `additionalParticipantCount`, `venueId` + optional `venueSince` (a move: adds to the venue history) or `currentVenueId` (a correction: replaces the venue of the current history record, or adds a first, undated one) |

Moving participants or activities (`homeVenueId`, `venueId`) appends a history record dated `…Since` (default: now)
for each record not already at that venue.

**Response 200:** `{ "success": true, "data": { "updated": 2, "items": [ /* the updated records */ ] } }`

**Errors** (nothing is changed): `400 VALIDATION_ERROR`; `404 NOT_FOUND` with `details.ids` for records that do
not exist *or* are outside the scope; `403 GEOGRAPHIC_AUTHORIZATION_DENIED` when a change would move a record
outside the scope; `409 VERSION_CONFLICT` with `details.ids` when `versions` do not match.

### Bulk Delete

**POST** `/api/v1/{venues|participants|activities}/bulk-delete` (EDITOR, ADMINISTRATOR)

```json
{ "ids": ["uuid"], "geographicAreaId": "uuid | null" }
```

**Response 200:** `{ "success": true, "data": { "deleted": 1 } }`. Same errors as bulk update, plus
`422 REFERENCED_ENTITY` for venues that are still a home or activity venue. Deleting participants or activities
also deletes their history and participation records.

### Import

Replaces the former `POST /{venues|participants|activities}/import` endpoints. Rows are matched to existing
records by ID or natural key (never guessed when ambiguous) and may create and link venues, participants,
activities and participation periods in one row. EDITOR, ADMINISTRATOR.

- **GET** `/api/v1/imports/fields` — field catalog: `rowTypes`, `slots`, `fields`, `maxRows`.
- **POST** `/api/v1/imports/parse` — multipart `file` (CSV/TSV, ≤ 10 MB, ≤ 5,000 rows) →
  `{ fileName, headers, rows, suggestedMappings: { [rowType]: { [columnIndex]: fieldKey } }, dateOrder: "MDY" | "DMY" | null }`.
- **POST** `/api/v1/imports/preview` — dry run (nothing is saved) → import report.
- **POST** `/api/v1/imports/commit` — import in one transaction → import report with `committed: true`, or
  `committed: false` (nothing saved) when any included row has an error.

Preview and commit body:

```json
{
  "rowType": "venues | participants | activities | participation",
  "headers": ["Activity", "Participant", "Role"],
  "rows": [["Study Circle", "Ana", "Tutor"]],
  "mapping": { "0": "activity.name", "1": "participant.name", "2": "participation.role" },
  "fixed": { "activity.startDate": "2025-03-01", "activityVenue.geographicArea": "uuid" },
  "options": { "updateExisting": true, "createMissing": true, "dateOrder": "MDY" },
  "skipRows": [7, 12],
  "geographicAreaId": "uuid | null"
}
```

Import report:

```json
{
  "dryRun": true,
  "committed": false,
  "summary": { "rows": 3, "imported": 2, "unchanged": 0, "errors": 1, "skipped": 0 },
  "counts": { "participants": { "created": 1, "updated": 0 }, "participation": { "created": 2, "updated": 0 } },
  "rows": [{ "row": 2, "status": "imported", "actions": ["Created participant “Ana”"], "errors": [] }]
}
```

`row` is the line in the file (the header is line 1); `skipRows` uses the same numbers.

`fixed` (optional) gives one value for the whole import to fields marked `fixable` in `GET /imports/fields`.
A fixed value is used where a row has no value of its own, and only for what the row creates (new venues,
participants, activities, participation periods and venue history): it never narrows matching and never changes
an existing record. `participation.role` and `participation.joined` also pick the participation period a row refers
to, as a mapped column would. Records are given by ID or name, dates as `YYYY-MM-DD`, choices by their enum value.
A fixed value that cannot be used (unknown field, bad date, area outside the scope) is a 400 error.

`counts` has the keys `geographicAreas`, `venues`, `participants`, `activities`, `participation`, `homeVenues`,
`activityVenues` and `populations`. A geographic area name that matches nothing creates a new top-level area
(`geographicAreas.created`) when `createMissing` is on and the user has no geographic restrictions and no
`geographicAreaId` filter; otherwise it is a row error. The optional `*.geographicAreaType` fields set the new
area's type (default `NEIGHBOURHOOD`).

### Export

**GET** `/api/v1/venues/export`, `/api/v1/participants/export`, `/api/v1/activities/export`,
`/api/v1/activities/participation/export` — CSV (UTF-8 with byte-order mark) of the records in scope, with the
optional `geographicAreaId` query parameter. Every header is recognised by the importer, so an export can be edited
and imported again. Participant exports include the home venue and populations; activity exports include the venue.

## Geographic Areas

### List Geographic Areas

**Endpoint**: `GET /geographic-areas`

**Query Parameters**:
- `page` (optional, default: 1): Page number
- `limit` (optional, default: 50, max: 100): Items per page

**Response** (200 OK):

**Without Pagination**:
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "name": "string",
      "areaType": "NEIGHBOURHOOD | COMMUNITY | CITY | CLUSTER | COUNTY | PROVINCE | STATE | COUNTRY | CONTINENT | HEMISPHERE | WORLD",
      "parentGeographicAreaId": "string | null (UUID)",
      "parent": {
        "id": "string (UUID)",
        "name": "string",
        "areaType": "string"
      } | null,
      "version": "number",
      "createdAt": "string (ISO 8601)",
      "updatedAt": "string (ISO 8601)"
    }
  ]
}
```

**With Pagination**:
```json
{
  "success": true,
  "data": [...],
  "pagination": {
    "page": "number",
    "limit": "number",
    "total": "number",
    "totalPages": "number"
  }
}
```

### Get Geographic Area

**Endpoint**: `GET /geographic-areas/:id`

**Response** (200 OK): Single geographic area object wrapped in `{ success: true, data: {...} }`

### Create Geographic Area

**Endpoint**: `POST /geographic-areas`

**Request**:
```json
{
  "name": "string",
  "areaType": "NEIGHBOURHOOD | COMMUNITY | CITY | CLUSTER | COUNTY | PROVINCE | STATE | COUNTRY | CONTINENT | HEMISPHERE | WORLD",
  "parentGeographicAreaId": "string | null (UUID)"
}
```

**Response** (201 Created): Geographic area object wrapped in `{ success: true, data: {...} }`

**Errors**:
- 400: Circular relationship detected

### Update Geographic Area

**Endpoint**: `PUT /geographic-areas/:id`

**Request**:
```json
{
  "name": "string (optional)",
  "areaType": "NEIGHBOURHOOD | COMMUNITY | CITY | CLUSTER | COUNTY | PROVINCE | STATE | COUNTRY | CONTINENT | HEMISPHERE | WORLD (optional)",
  "parentGeographicAreaId": "string | null (UUID, optional)",
  "version": "number (optional, for optimistic locking)"
}
```

**Response** (200 OK): Updated geographic area object wrapped in `{ success: true, data: {...} }`

**Errors**:
- 404: Geographic area not found
- 409: Version conflict
- 400: Circular relationship detected

### Delete Geographic Area

**Endpoint**: `DELETE /geographic-areas/:id`

**Response** (204 No Content)

**Errors**:
- 404: Geographic area not found
- 400: Area is referenced by venues or child areas (code: REFERENCED_ENTITY)

### Get Geographic Area Children

**Endpoint**: `GET /geographic-areas/:id/children`

**Query Parameters**:
- `page` (optional, default: 1): Page number
- `limit` (optional, default: 50, max: 100): Items per page

**Response** (200 OK):

**Without Pagination** (when page and limit not provided):
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "name": "string",
      "areaType": "NEIGHBOURHOOD | COMMUNITY | CITY | ...",
      "parentGeographicAreaId": "string (UUID)",
      "childCount": "number",
      "version": "number",
      "createdAt": "string (ISO 8601)",
      "updatedAt": "string (ISO 8601)"
    }
  ]
}
```

**With Pagination** (when page or limit provided):
```json
{
  "success": true,
  "data": [...],
  "pagination": {
    "page": "number",
    "limit": "number",
    "total": "number",
    "totalPages": "number"
  }
}
```

**Notes**:
- Returns immediate children only (not recursive)
- Respects geographic authorization rules (filters out denied areas)
- Supports batched loading for large child sets
- Each child includes `childCount` field for lazy loading support

### Get Geographic Area Ancestors

**Endpoint**: `GET /geographic-areas/:id/ancestors`

**Response** (200 OK): Array of ancestor geographic areas (from parent to root) wrapped in `{ success: true, data: [...] }`

### Get Batch Ancestors

**Endpoint**: `POST /geographic-areas/batch-ancestors`

**Description**: Fetches ancestor data for multiple geographic areas in a single optimized request. Returns a simplified parent map where each area ID maps to its parent ID. Clients can traverse the hierarchy by following parent IDs.

**Request**:
```json
{
  "areaIds": ["string (UUID)", "string (UUID)", ...]
}
```

**Query Parameters**: None

**Request Body**:
- `areaIds` (required): Array of geographic area UUIDs (maximum 100)

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "area-id-1": "parent-id-1",
    "parent-id-1": "grandparent-id-1",
    "grandparent-id-1": null,
    "area-id-2": "parent-id-2",
    "parent-id-2": null,
    "area-id-3": null
  }
}
```

**Response Format**:
- Returns a map/object where each key is a geographic area ID
- Each value is the parent ID of that area (string UUID or null for root areas)
- Clients traverse the hierarchy by following parent IDs
- Example: To get all ancestors of "area-id-1", follow: area-id-1 → parent-id-1 → grandparent-id-1 → null

**Performance Optimizations**:
- Uses iterative batch fetching with set subtraction to minimize database round trips
- Maximum queries = depth of deepest hierarchy (typically 3-5 levels)
- Deduplicates ancestor IDs before querying
- Returns minimal data (parent IDs only, not full objects)

**Errors**:
- 400: Invalid UUID format or more than 100 area IDs provided
- 401: Unauthorized (missing or invalid token)

**Example Usage**:
```typescript
// Request ancestors for 3 areas
POST /geographic-areas/batch-ancestors
{
  "areaIds": ["area-1-id", "area-2-id", "area-3-id"]
}

// Response shows parent relationships
{
  "success": true,
  "data": {
    "area-1-id": "city-id",
    "city-id": "province-id",
    "province-id": "country-id",
    "country-id": null,
    "area-2-id": "city-2-id",
    "city-2-id": null,
    "area-3-id": null
  }
}

// Client traverses hierarchy:
// area-1-id → city-id → province-id → country-id → null (4 levels)
// area-2-id → city-2-id → null (2 levels)
// area-3-id → null (top-level area, 0 levels)
```

### Get Geographic Area Venues

**Endpoint**: `GET /geographic-areas/:id/venues`

**Response** (200 OK): Array of venues in this geographic area **and all descendant areas (recursive)** wrapped in `{ success: true, data: [...] }`

**Note**: This endpoint returns venues recursively, including all venues in child geographic areas and their descendants. This matches the recursive behavior of the statistics endpoint.

### Get Geographic Area Statistics

**Endpoint**: `GET /geographic-areas/:id/statistics`

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "totalActivities": "number",
    "totalParticipants": "number",
    "totalVenues": "number",
    "activeActivities": "number"
  }
}
```

`totalParticipants` leaves out deceased participants.

**Note**: Statistics always include descendants. The `includeDescendants` parameter and `ongoingActivities` field are not currently implemented.

## Activity Participants

Each assignment links a participant to an activity in a role for a **participation period**
(a slowly changing dimension):

- `effectiveFrom` — the date the participant joined. `null` means "since the activity's start date".
- `effectiveTo` — the date the participant left. `null` means "until the activity's end date" (or still participating if the activity is ongoing).

A participant may hold the same role on an activity in several periods (leave and rejoin), but those
periods must not overlap. Analytics count a participant on a given date only when the activity is
active on that date **and** the participant's period includes it (day-granular, inclusive).

### List Activity Participants

**Endpoint**: `GET /activities/:activityId/participants`

**Response** (200 OK):
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "activityId": "string (UUID)",
      "participantId": "string (UUID)",
      "roleId": "string (UUID)",
      "notes": "string | null",
      "effectiveFrom": "string (ISO 8601) | null",
      "effectiveTo": "string (ISO 8601) | null",
      "participant": {
        "id": "string (UUID)",
        "name": "string",
        "email": "string"
      },
      "role": {
        "id": "string (UUID)",
        "name": "string",
        "isPredefined": "boolean",
        "version": "number"
      },
      "createdAt": "string (ISO 8601)"
    }
  ]
}
```

### Add Participant to Activity

**Endpoint**: `POST /activities/:activityId/participants`

**Request**:
```json
{
  "participantId": "string (UUID)",
  "roleId": "string (UUID)",
  "notes": "string (optional)",
  "effectiveFrom": "string (ISO 8601) | null (optional, joined date)",
  "effectiveTo": "string (ISO 8601) | null (optional, left date)"
}
```

**Response** (201 Created): Activity participant object wrapped in `{ success: true, data: {...} }`

**Errors**:
- 400 `VALIDATION_ERROR`: `effectiveFrom` after `effectiveTo`, or a date outside the activity's start/end dates
- 400 `DUPLICATE_ASSIGNMENT`: The participant already holds this role during an overlapping period
- 404: Activity, participant or role not found

### Update Assignment

**Endpoint**: `PUT /activities/:activityId/participants/assignments/:assignmentId`

Updates one specific assignment (participation period). Giving `participantId` moves the assignment to another
participant, keeping its role, period and notes.

**Request**:
```json
{
  "participantId": "string (UUID, optional)",
  "roleId": "string (UUID, optional)",
  "notes": "string | null (optional)",
  "effectiveFrom": "string (ISO 8601) | null (optional)",
  "effectiveTo": "string (ISO 8601) | null (optional)"
}
```

**Response** (200 OK): Updated activity participant object wrapped in `{ success: true, data: {...} }`

**Errors**: Same as Add Participant to Activity; 404 if the assignment does not belong to the activity.

### Remove Assignment

**Endpoint**: `DELETE /activities/:activityId/participants/assignments/:assignmentId`

Removes one specific assignment (participation period).

**Response** (204 No Content)

### Update Activity Participant (legacy)

**Endpoint**: `PUT /activities/:activityId/participants/:participantId`

Participant-keyed update. When the participant has several assignments on the activity, the earliest
period is updated. Prefer **Update Assignment**.

**Request**: Same as **Update Assignment**.

**Response** (200 OK): Updated activity participant object wrapped in `{ success: true, data: {...} }`

**Errors**:
- 404: Activity or participant not found

### Remove Participant from Activity

**Endpoint**: `DELETE /activities/:activityId/participants/:participantId`

Removes the participant from the activity entirely (all roles and periods).

**Response** (204 No Content)

## Activity Types

### List Activity Types

**Endpoint**: `GET /activity-types`

**Response** (200 OK):
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "name": "string",
      "isPredefined": "boolean",
      "version": "number",
      "createdAt": "string (ISO 8601)",
      "updatedAt": "string (ISO 8601)"
    }
  ]
}
```

### Create Activity Type

**Endpoint**: `POST /activity-types`

**Request**:
```json
{
  "name": "string"
}
```

**Response** (201 Created): Activity type object wrapped in `{ success: true, data: {...} }`

### Update Activity Type

**Endpoint**: `PUT /activity-types/:id`

**Request**:
```json
{
  "name": "string",
  "version": "number (optional, for optimistic locking)"
}
```

**Response** (200 OK): Updated activity type object wrapped in `{ success: true, data: {...} }`

**Errors**:
- 404: Activity type not found
- 409: Version conflict

### Delete Activity Type

**Endpoint**: `DELETE /activity-types/:id`

**Response** (204 No Content)

**Errors**:
- 404: Activity type not found
- 400: Activity type is referenced by activities (code: REFERENCED_ENTITY)

## Participant Roles

### List Participant Roles

**Endpoint**: `GET /roles`

**Response** (200 OK):
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "name": "string",
      "isPredefined": "boolean",
      "version": "number",
      "createdAt": "string (ISO 8601)",
      "updatedAt": "string (ISO 8601)"
    }
  ]
}
```

**Note**: The endpoint is `/roles` not `/participant-roles`.

### Create Participant Role

**Endpoint**: `POST /roles`

**Request**:
```json
{
  "name": "string"
}
```

**Response** (201 Created): Participant role object wrapped in `{ success: true, data: {...} }`

### Update Participant Role

**Endpoint**: `PUT /roles/:id`

**Request**:
```json
{
  "name": "string",
  "version": "number (optional, for optimistic locking)"
}
```

**Response** (200 OK): Updated participant role object wrapped in `{ success: true, data: {...} }`

**Errors**:
- 404: Role not found
- 409: Version conflict

### Delete Participant Role

**Endpoint**: `DELETE /roles/:id`

**Response** (204 No Content)

**Errors**:
- 404: Role not found
- 400: Role is referenced by assignments (code: REFERENCED_ENTITY)

## Analytics

### Get Engagement Metrics

**Endpoint**: `GET /analytics/engagement`

**Query Parameters**:
- `startDate` (optional): Period start (ISO 8601)
- `endDate` (optional): Period end (ISO 8601)
- `geographicAreaId` (optional): Filter by geographic area

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "totalActivities": "number",
    "activeActivities": "number",
    "totalParticipants": "number",
    "activeParticipants": "number",
    "participationRate": "number",
    "retentionRate": "number",
    "averageActivitySize": "number",
    "geographicBreakdown": [
      {
        "geographicAreaId": "string (UUID)",
        "geographicAreaName": "string",
        "activityCount": "number",
        "participantCount": "number"
      }
    ],
    "periodStart": "string (ISO 8601)",
    "periodEnd": "string (ISO 8601)"
  }
}
```

**Note**: Date parameters are optional, not required.

### Get Engagement Metrics (Optimized)

**Endpoint**: `POST /analytics/engagement-optimized`

**Query Parameters**:
- `startDate` (optional): Period start date (ISO 8601) - if provided with endDate, returns date range snapshots
- `endDate` (optional): Period end date (ISO 8601) - if provided with startDate, returns date range snapshots
- `activityCategoryIds` (optional): Array of activity category UUIDs to filter by (OR logic within dimension)
- `activityTypeIds` (optional): Array of activity type UUIDs to filter by (OR logic within dimension)
- `geographicAreaIds` (optional): Array of geographic area UUIDs to filter by (OR logic within dimension, includes descendants)
- `venueIds` (optional): Array of venue UUIDs to filter by (OR logic within dimension)
- `populationIds` (optional): Array of population UUIDs to filter by (OR logic within dimension)
- `groupBy` (optional): Array of grouping dimensions - valid values: `"type"`, `"category"`, `"geographicArea"`

**Response** (200 OK):

**Wire Format Structure**:
```json
{
  "success": true,
  "data": {
    "data": [
      [0, 1, 5, 12, 45],      // Example row: typeIdx=0, catIdx=1, 5 activities, 12 participants, 45 participation
      [0, -1, 8, 20, 67],     // Subset: typeIdx=0, all categories (-1), aggregated metrics
      [-1, 1, 3, 8, 23],      // Subset: all types (-1), catIdx=1, aggregated metrics
      [-1, -1, 15, 35, 120]   // Total: all types (-1), all categories (-1), total metrics
    ],
    "lookups": {
      "activityTypes": [
        { "id": "uuid-1", "name": "Workshop" },
        { "id": "uuid-2", "name": "Training" }
      ],
      "activityCategories": [
        { "id": "uuid-3", "name": "Education" },
        { "id": "uuid-4", "name": "Recreation" }
      ],
      "geographicAreas": [
        { "id": "uuid-5", "name": "Downtown" }
      ]
    },
    "metadata": {
      "columns": [
        "activityTypeIndex",
        "activityCategoryIndex",
        "activeActivities",
        "uniqueParticipants",
        "totalParticipation"
      ],
      "groupingDimensions": ["activityType", "activityCategory"],
      "hasDateRange": false
    }
  }
}
```

**Wire Format Explanation**:

1. **data**: List of lists where each inner list is a row
   - First N columns: Dimension indexes (0-based integers referencing lookup arrays, or -1 for aggregated rows)
   - Remaining columns: Metric values
   - Without date range: 3 metrics (activeActivities, uniqueParticipants, totalParticipation)
   - With date range: 8 metrics (activitiesAtStart, participantsAtStart, participationAtStart, activitiesAtEnd, participantsAtEnd, participationAtEnd, activitiesStarted, activitiesCompleted)

2. **lookups**: Ordered arrays mapping indexes to entities
   - Each dimension has an array of {id, name} objects
   - Indexes in data rows reference positions in these arrays
   - Only included for dimensions in groupBy parameter

3. **metadata**: Column definitions and query context
   - columns: Ordered list of column names matching data row structure
   - groupingDimensions: Which dimensions are grouped (matches groupBy parameter)
   - hasDateRange: Whether date range metrics are included

**Subset Grouping**: When multiple dimensions are grouped, the response automatically includes all subset groupings using -1 for aggregated dimensions. For example, grouping by type+category returns: full detail rows, type-only rows (category=-1), category-only rows (type=-1), and total row (both=-1).

**Errors**:
- 400: Validation error (invalid filters, empty arrays, invalid date range)
- 403: Geographic authorization denied
- 500: Database error
- 504: Query timeout



### Get Growth Data

**Endpoint**: `GET /analytics/growth`

**Query Parameters**:
- `startDate` (optional): Period start (ISO 8601)
- `endDate` (optional): Period end (ISO 8601)
- `period` (optional, default: "MONTH"): Time period grouping (DAY, WEEK, MONTH, YEAR)
- `activityCategoryIds`, `activityTypeIds`, `geographicAreaIds`, `venueIds`, `populationIds` (optional): Filters; OR within a dimension, AND across dimensions. Geographic areas include their descendants
- `groupBy` (optional): Break the results down by one dimension
  - `"type"`: By activity type (`groupedTimeSeries` keyed by activity type name)
  - `"category"`: By activity category (`groupedTimeSeries` keyed by activity category name)
  - `"ageCohort"`: By age cohort (`groupedTimeSeries` keyed by `Child`, `Junior Youth`, `Youth`, `Young Adult`, `Adult`, `Unknown`)
  - Omit for aggregate data only

**Response** (200 OK):

**Without groupBy (aggregate data)**:
```json
{
  "success": true,
  "data": {
    "timeSeries": [
      {
        "date": "string (YYYY-MM format for MONTH period, YYYY-MM-DD for DAY, etc.)",
        "uniqueParticipants": "number",
        "uniqueActivities": "number",
        "totalParticipation": "number"
      }
    ]
  }
}
```

**With groupBy (aggregate data plus breakdown)**:
```json
{
  "success": true,
  "data": {
    "timeSeries": [
      {
        "date": "string",
        "uniqueParticipants": "number",
        "uniqueActivities": "number",
        "totalParticipation": "number"
      }
    ],
    "groupedTimeSeries": {
      "Group Name 1": [
        {
          "date": "string",
          "uniqueParticipants": "number",
          "uniqueActivities": "number",
          "totalParticipation": "number"
        }
      ]
    }
  }
}
```

**Notes**: 
- The `groupBy` parameter accepts simplified values (`"type"`, `"category"`, `"ageCohort"`) which the backend converts to internal dimension values
- `timeSeries` always holds the aggregate totals, computed the same way with or without `groupBy`
- When `groupBy` is specified, `groupedTimeSeries` contains the breakdown. Each group is counted independently and all counts are whole numbers. A participant in activities of two types counts once in each type; an activity with participants of two age cohorts counts once in each cohort. Unique participants and unique activities can therefore add up to more than the totals in `timeSeries`; total participation adds up, except that `additionalParticipantCount` has no age and appears in no age cohort
- When `groupBy` is omitted, `groupedTimeSeries` is undefined
- Grouped by age cohort, each participant's cohort is evaluated at the end of each period, and all six cohorts are always returned
- Participants count until they leave an activity or die. This applies to all analytics: the date of death still counts, later dates do not. Grouped by age cohort, participants who died during a period count in the cohort they were in when they died; there is no `Deceased` series
- Each time period represents a snapshot of unique participants and activities engaged at that point in time (not cumulative counts)
- Date format varies by period: YYYY-MM for MONTH, YYYY-Www for WEEK, YYYY-MM-DD for DAY, YYYY for YEAR

### Get Geographic Analytics

**Endpoint**: `GET /analytics/geographic`

**Query Parameters**:
- `startDate` (optional): Period start (ISO 8601)
- `endDate` (optional): Period end (ISO 8601)

**Response** (200 OK):
```json
{
  "success": true,
  "data": [
    {
      "geographicAreaId": "string (UUID)",
      "geographicAreaName": "string",
      "areaType": "string",
      "totalActivities": "number",
      "activeActivities": "number",
      "totalParticipants": "number",
      "activeParticipants": "number"
    }
  ]
}
```

**Note**: The `geographicAreaId` filter parameter is not currently implemented for this endpoint.

## Saved Reports

Saved filters for the engagement and growth reports. See `.kiro/specs/saved-reports/design.md`.

| Endpoint | Who |
|---|---|
| **GET** `/api/v1/saved-reports?reportType=ENGAGEMENT\|GROWTH` (type optional) | All roles: own, shared and public reports |
| **GET** `/api/v1/saved-reports/:id` | All roles, with access to the report |
| **POST** `/api/v1/saved-reports` | EDITOR, ADMINISTRATOR |
| **PUT** `/api/v1/saved-reports/:id` | EDITOR, ADMINISTRATOR: the owner and those who can edit it |
| **DELETE** `/api/v1/saved-reports/:id` → 204 | The owner (EDITOR, ADMINISTRATOR) |
| **GET** `/api/v1/saved-reports/shareable-users` → `[{ id, name, email, canEdit }]` | EDITOR, ADMINISTRATOR |

**Create** (update takes the same fields except `reportType`, all optional, plus `version`):

```json
{
  "name": "Study circles, last 90 days",
  "reportType": "ENGAGEMENT",
  "filter": {
    "dateRange": { "type": "relative", "amount": 90, "unit": "day" },
    "activityCategoryIds": [],
    "activityTypeIds": ["uuid"],
    "venueIds": [],
    "populationIds": [],
    "groupBy": ["activityType", "venue"]
  },
  "isPublic": false,
  "shares": [{ "userId": "uuid", "access": "VIEW | EDIT" }]
}
```

* `dateRange` is `{ "type": "absolute", "startDate": "2026-01-01", "endDate": "2026-03-31" }`,
  `{ "type": "relative", "amount": 1-10000, "unit": "day | week | month | year" }`, or `null` for all time.
* `groupBy` for ENGAGEMENT is a list of `activityCategory`, `activityType`, `venue`, `geographicArea`. For GROWTH it is one
  of `all`, `type`, `category`, `ageCohort`, and the filter also has a `period`: `DAY`, `WEEK`, `MONTH`, `YEAR`.
* `filter` and `shares` replace what was stored. Only the owner may send `isPublic` or `shares`.

**Response**: the stored fields plus `id`, `version`, `createdAt`, `updatedAt`, and

* `access`: `OWNER`, `EDIT` or `VIEW` for the caller.
* `owner`: `{ id, name }`. `name` may be null for roles that cannot look up users.
* `filterNames`: names by ID for the records in the filter, without those that are gone or that the caller may not see.
* `shares`: `[{ userId, name, access }]`, for the owner only.

**Errors:** 400 `VALIDATION_ERROR`, 400 `DUPLICATE_NAME` (the owner already has a report of this type with the name),
400 `INVALID_REFERENCE` (unknown user in `shares`), 403 `FORBIDDEN`, 404 `NOT_FOUND` (also without access),
409 `VERSION_CONFLICT`.

## Synchronization

### Batch Sync

**Endpoint**: `POST /sync/batch`

**Request**:
```json
{
  "clientId": "string (UUID)",
  "operations": [
    {
      "id": "string (UUID)",
      "entityType": "Activity | Participant | ActivityParticipant | Venue | GeographicArea",
      "entityId": "string (UUID)",
      "operation": "CREATE | UPDATE | DELETE",
      "data": {},
      "timestamp": "string (ISO 8601)",
      "version": "number"
    }
  ]
}
```

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "results": [
      {
        "operationId": "string (UUID)",
        "success": "boolean",
        "error": {
          "code": "string",
          "message": "string"
        } | null,
        "entity": {} | null
      }
    ],
    "syncState": {
      "clientId": "string (UUID)",
      "lastSyncTimestamp": "string (ISO 8601)",
      "pendingOperations": "number",
      "conflictCount": "number"
    }
  }
}
```

## OAuth 2.1 and MCP

Cultivate hosts an MCP server for AI agents and acts as its OAuth 2.1 authorization server. The user guide is
[`MCP.md`](MCP.md); the design is `.kiro/specs/mcp-server/design.md`. These endpoints are at the root of the public
address (`PUBLIC_URL`), not under `/api/v1`, and allow cross-origin requests from any origin (without credentials).

### MCP Endpoint

**Endpoint**: `POST /mcp` (MCP Streamable HTTP, stateless; `GET` and `DELETE` → 405)

Requires an OAuth access token issued for `PUBLIC_URL/mcp`; web app session tokens are refused. Without a valid token:
`401` with `WWW-Authenticate: Bearer resource_metadata="<PUBLIC_URL>/.well-known/oauth-protected-resource/mcp"` (plus
`error="invalid_token"` when a token was sent).

Each `/api/v1` route is a tool (listed in `backend-api/src/mcp/tool-catalog.ts`), except sign-in, token refresh,
sign-out, password reset, signing out the current user everywhere, offline sync, the OpenAPI document, and the
`/oauth` routes below. Tool input: path parameters by name, `query` (query parameters by name, such as
`"filter[name][contains]"`), and `body` (the JSON body), or `fileContent` for CSV uploads. A tool call is the API
request made with the caller's token; the result is the response body as text (and `structuredContent` for JSON
objects), or `isError: true` with `HTTP <status>: <body>`. `tools/list` omits tools the user's role or the token's
scopes do not allow.

### Discovery

| Endpoint | Content |
|---|---|
| `GET /.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` | RFC 9728: `resource` (`PUBLIC_URL/mcp`), `authorization_servers` (`[PUBLIC_URL]`), `scopes_supported`, `bearer_methods_supported` |
| `GET /.well-known/oauth-authorization-server` | RFC 8414: `issuer` (`PUBLIC_URL`), the endpoints below, `response_types_supported: ["code"]`, `grant_types_supported: ["authorization_code", "refresh_token"]`, `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"]` |

### Scopes

| Scope | Allows |
|---|---|
| `cultivate:read` | Requests that change nothing: every `GET`, and the `POST` routes that only compute (analytics, geographic area batches, import parse and preview) |
| `cultivate:write` | All requests (always granted together with `cultivate:read`) |

No `scope` means both. Write access is granted only to users whose role can change data, and only if the user leaves
*Make changes* ticked. Either way the user's role and geographic authorization apply. With an access token lacking
`cultivate:write`, other routes answer `403` `INSUFFICIENT_SCOPE` with
`WWW-Authenticate: Bearer error="insufficient_scope", scope="cultivate:read cultivate:write"`.

### Register a Client

**Endpoint**: `POST /oauth/register` (RFC 7591)

```json
{ "client_name": "My Agent", "redirect_uris": ["http://127.0.0.1:33418/callback"], "token_endpoint_auth_method": "none" }
```

`redirect_uris` must be HTTPS, HTTP on a loopback address (which then matches any port), or a private-use scheme
(`cursor://...`); no fragments. `token_endpoint_auth_method`: `none` (public clients), `client_secret_basic` (the
default) or `client_secret_post`; the latter two receive a `client_secret`. `grant_types` may only list
`authorization_code` and `refresh_token`.

**Response** (201): the registered metadata with `client_id`, `client_id_issued_at` and, for confidential clients,
`client_secret` and `client_secret_expires_at: 0`. **Errors** (400): `invalid_redirect_uri`, `invalid_client_metadata`.

### Authorize

**Endpoint**: `GET /oauth/authorize`

**Query Parameters**: `response_type=code`, `client_id`, `redirect_uri` (optional when the client registered one),
`code_challenge` and `code_challenge_method=S256` (required), `state`, `scope`, `resource` (if given, `PUBLIC_URL/mcp`).

**Response**: `302` to the web app's consent page, `FRONTEND_URL/connect?request=<id>` (valid 10 minutes). The user's
decision redirects to `redirect_uri` with `code`, `state` and `iss` (RFC 9207), or with `error=access_denied`.
An unknown client or unregistered `redirect_uri` is shown as an error page (`400`) and never redirected. Other errors
are redirected with `error` (`invalid_request`, `unsupported_response_type`, `invalid_scope`, `invalid_target`),
`error_description` and `state`.

### Token

**Endpoint**: `POST /oauth/token` (`application/x-www-form-urlencoded` or JSON)

- `grant_type=authorization_code`: `code`, `code_verifier`, `redirect_uri`, `client_id` (or client authentication),
  optional `resource`. Codes expire after 60 seconds and work once; reusing one revokes what it produced.
- `grant_type=refresh_token`: `refresh_token`, `client_id`, optional `scope` (only fewer scopes than granted) and
  `resource`. The refresh token is replaced on every use; presenting a replaced one revokes the grant.

**Response** (200, `Cache-Control: no-store`):

```json
{ "access_token": "<JWT>", "token_type": "Bearer", "expires_in": 3600, "refresh_token": "<opaque>", "scope": "cultivate:read cultivate:write" }
```

The access token is a JWT carrying the same claims as a session token (`userId`, `email`, `role`, geographic
authorization), read afresh at issue, plus `token_use: "oauth_access"`, `aud` (`PUBLIC_URL/mcp`), `iss`, `gid` (the
grant), `client_id` and `scope`. It is refused once the grant is revoked, when its audience is not this server, and
when it was issued before the user's last sign-out everywhere or password change.

**Errors** (RFC 6749): `400` `invalid_request`, `invalid_grant`, `invalid_scope`, `invalid_target`,
`unsupported_grant_type`; `401` `invalid_client`.

### Revoke

**Endpoint**: `POST /oauth/revoke` (RFC 7009): `token` (a refresh or access token) and client authentication. Revokes
the grant the token belongs to. Always `200`.

### Consent and Connected Apps (web app)

These take the user's web app session token; OAuth access tokens are refused with `403` `SESSION_REQUIRED`.

| Endpoint | Description |
|---|---|
| `GET /api/v1/oauth/requests/:id` | The pending request: `{ id, client: { id, name, uri, logoUri }, redirectHost, requestedScopes, grantableScopes, expiresAt }`. `404` once expired or answered |
| `POST /api/v1/oauth/requests/:id/decision` | `{ "approve": true, "scopes": ["cultivate:read"] }` → `{ "redirectTo": "<redirect_uri>?code=...&state=...&iss=..." }`. Each request can be answered once |
| `GET /api/v1/oauth/grants` | The user's connected apps: `[{ id, clientName, clientUri, scopes, createdAt, lastUsedAt }]` |
| `DELETE /api/v1/oauth/grants/:id` | Disconnect: the app's refresh token and access tokens stop working at once |

## Error Responses

All errors follow this format:

```json
{
  "code": "string",
  "message": "string",
  "details": {}
}
```

**Note**: The `timestamp` and `requestId` fields are not currently included in error responses.

### Error Codes

- `VALIDATION_ERROR`: Request validation failed
- `AUTHENTICATION_REQUIRED`: Missing or invalid token
- `INSUFFICIENT_PERMISSIONS`: User lacks required permissions
- `NOT_FOUND`: Resource not found
- `VERSION_CONFLICT`: Optimistic locking conflict (version mismatch)
- `CIRCULAR_REFERENCE`: Circular relationship detected
- `REFERENCED_ENTITY`: Entity is referenced and cannot be deleted
- `DUPLICATE_EMAIL`: Email already exists
- `DUPLICATE_NAME`: Name already exists
- `DUPLICATE_ASSIGNMENT`: Assignment already exists
- `INVALID_REFERENCE`: Referenced entity does not exist
- `RATE_LIMIT_EXCEEDED`: Too many requests
- `INTERNAL_ERROR`: Unexpected server error

## Rate Limits

Rate limiting is implemented on all API endpoints:

- Authentication endpoints: 5 requests/minute per IP
- Mutation endpoints: 100 requests/minute per user
- Query endpoints: 1000 requests/minute per user

Rate limit headers:
- `X-RateLimit-Limit`: Request limit
- `X-RateLimit-Remaining`: Remaining requests
- `X-RateLimit-Reset`: Reset timestamp (Unix)

## Versioning

API version is included in the URL path: `/api/v1/...`

Breaking changes will increment the major version: `/api/v2/...`

## Backups

For administrators, with a web app session; OAuth access tokens are refused with 403 `SESSION_REQUIRED`. See
[BACKUPS.md](BACKUPS.md).

| Endpoint | Response |
|---|---|
| `GET /backups` | 200: `{ settings, nextBackupAt, lastFailure, operation, backups }` |
| `PUT /backups/settings` | 200: the settings. Body: `{ enabled, frequency, hour, timeZone, retentionDays }`; `frequency` is `HOURLY`, `EVERY_6_HOURS`, `EVERY_12_HOURS`, `DAILY` or `WEEKLY`; `hour` is 0 to 23 in `timeZone`, an IANA name such as `America/New_York`; `retentionDays` is 1 to 3650 |
| `POST /backups` | 202: the operation |
| `POST /backups/:id/restore` | 202: the operation |
| `DELETE /backups/:id` | 204 |
| `GET /backups/:id/archive` | 200: the backup as `application/gzip`, a gzipped tarball. If the connection ends early, the file is not whole |
| `POST /backups/import` | 201: the backup. Body: such a tarball as it is, not a form, with `Content-Type: application/gzip` |
| `GET /backups/operations/:id` | 200: the operation. **No token**: a restore ends the session it was started in |

A backup:

```json
{
  "id": "20261225T000000Z-scheduled-1f2e3d4c",
  "kind": "SCHEDULED | MANUAL | PRE_RESTORE",
  "createdAt": "2026-12-25T00:00:00.000Z",
  "createdBy": "admin@example.com | null",
  "imported": { "at": "2026-12-26T09:30:00.000Z", "by": "admin@example.com" },
  "tables": 22,
  "rows": 3585,
  "bytes": 184320,
  "compatibility": { "status": "CURRENT" }
}
```

`imported` is null for a backup that was taken here. `compatibility` may also be `{ "status": "UPGRADE", "pendingMigrations": 2 }` or `{ "status": "INCOMPATIBLE", "reason": "…" }`.

An operation, to be polled until its `state` is not `RUNNING`:

```json
{
  "id": "uuid",
  "type": "BACKUP | RESTORE",
  "state": "RUNNING | SUCCEEDED | FAILED",
  "stage": "BACKING_UP | RESTORING",
  "backupId": "string | null",
  "error": "string | null",
  "startedAt": "ISO-8601 datetime",
  "finishedAt": "ISO-8601 datetime | null"
}
```

Errors: 409 `BACKUP_BUSY` while another operation runs, 409 `BACKUP_INCOMPATIBLE`, 404 `NOT_FOUND`. Of an archive: 409
`BACKUP_DAMAGED`. Of an import: 400 `INVALID_BACKUP_ARCHIVE` with the reason in `message`, 409 `BACKUP_EXISTS`, 413
`BACKUP_TOO_LARGE`, 415 `UNSUPPORTED_MEDIA_TYPE`, 507 `STORAGE_FULL`; nothing of a refused file is kept.

**During a restore, every other endpoint answers 503 `MAINTENANCE`** with a `Retry-After` header. Afterwards all earlier tokens
are refused with 401, so clients must sign in again and should discard cached data.

## CORS

CORS is enabled for all origins in development.

Production CORS policy:
- Allowed origins: Configured web frontend domains
- Allowed methods: GET, POST, PUT, DELETE, OPTIONS
- Allowed headers: Authorization, Content-Type
- Max age: 86400 seconds

## Pagination

Pagination is implemented on all list endpoints:

**Query Parameters**:
- `page` (default: 1): Page number
- `limit` (default: 50, max: 100): Items per page

**Response**:
```json
{
  "success": true,
  "data": [],
  "pagination": {
    "page": 1,
    "limit": 50,
    "total": 150,
    "totalPages": 3
  }
}
```

**Note**: Pagination is optional. If `page` or `limit` parameters are not provided, all results are returned without pagination metadata.

## Sorting

The activity, participant and venue lists accept `sortBy` and `sortOrder`, for example
`GET /participants?page=1&limit=100&sortBy=venueAddress&sortOrder=desc`. The whole list is sorted before it is paginated.

- An unknown column or order is a 400 `VALIDATION_ERROR`.
- With `sortBy`, the response is always paginated.
- Rows that are equal in the sorted column follow the default order and then their ID, so no row is repeated or missed between pages.
- Text sorts alphabetically regardless of case. Blank values come last in either direction, except that an activity without an end date sorts as if it ended in the future, and that descending `location` puts venues without coordinates first.
- `venue*` columns of activities and participants refer to the current venue, as in `currentVenue`.
- `venueLocation` and `location` ascending put venues that have coordinates first.
- `ageCohort` sorts by date of birth, ascending from youngest to oldest. Deceased participants come last in either direction.
- `populations` sorts by the participant's population names in alphabetical order.
- `status` sorts as planned, active, completed, cancelled.

## Filtering by Column

The activity, participant and venue lists can be filtered by any of their columns but the location, as
`filter[<column>][<operator>]=<value>`, for example
`GET /participants?page=1&filter[venueAddress][contains]=main&filter[email][blank]=true`.
Repeat a parameter for several values: `filter[status][eq]=ACTIVE&filter[status][eq]=PLANNED`.

| Kind of column | Columns | Operators |
|---|---|---|
| Text | `name`, `email`, `phone`, `address`, `type`, `populations`, `geographicArea`, `venueName`, `venueAddress`, `venueGeographicArea` | `eq`, `ne`, `contains`, `notContains`, `startsWith`, `notStartsWith` |
| Enumerated | `status` (`PLANNED`, `ACTIVE`, `COMPLETED`, `CANCELLED`), `venueType` (`PUBLIC_BUILDING`, `PRIVATE_RESIDENCE`), `ageCohort` (`Child`, `Junior Youth`, `Youth`, `Young Adult`, `Adult`, `Unknown`, `Deceased`) | `eq`, `ne` |
| Date | `startDate`, `endDate`, `updatedAt` | `eq`, `ne`, `lt`, `lte`, `gt`, `gte` |

Columns that can be blank also take `blank=true` (rows without a value) or `blank=false` (rows with one): `email`,
`phone`, `populations`, `endDate` (ongoing activities), the `venue*` columns of activities and participants (rows
without a current venue, or `venueType` without a type), and `venueType` of venues.

- Text is compared without regard to case, and taken literally: `%` and `_` are no wildcards.
- `eq`, `contains` and `startsWith` match rows that meet any of their values. `ne`, `notContains` and `notStartsWith`
  match rows that meet none of them, including rows without a value. `lt`, `lte`, `gt` and `gte` must all hold, so two
  of them make a range. Separate columns, and separate operators on a column, must all hold.
- A date is a day, `YYYY-MM-DD`, in UTC as the lists show it: `lte` a day takes in the whole of it. An ISO 8601
  timestamp is compared as it is.
- `populations` matches participants that have a population meeting the condition: `ne` matches those that have none.
- `type` of activities, `geographicArea` of venues and the `venue*` columns compare names.
- Filters in the older form `filter[<name>]=<value>`, such as `filter[name]` (contains) or `filter[populationIds]`,
  still work alongside.
- An unknown column, an operator the column does not take, or an invalid value is a 400 `VALIDATION_ERROR` listing what
  is wrong in `details.errors`.

### Values to Filter By

**Endpoint**: `GET /activities/filter-values`, `GET /participants/filter-values`, `GET /venues/filter-values`

The distinct values of a text column, among the rows the user may see, alphabetically, to suggest values to filter by.
For an enumerated column, its values.

**Query Parameters**:
- `column` (required): A text or enumerated column of the list
- `search` (optional): Only values that contain this text, regardless of case
- `limit` (optional, default: 20, max: 100): At most this many values
- `geographicAreaId` (optional): Only values of rows in this area, as for the list

**Response** (200 OK):
```json
{ "success": true, "data": ["12 Main St", "9 Main Ave"] }
```

**Errors**: 400 for a column without values to suggest, such as dates; 403 for an area the user may not see.

## Timestamps

All timestamps use ISO 8601 format with UTC timezone:
- Format: `YYYY-MM-DDTHH:mm:ss.sssZ`
- Example: `2024-01-15T14:30:00.000Z`

## Implementation Checklist

### Backend API
- [x] Implement all endpoints
- [x] Add request validation with Zod
- [x] Implement JWT authentication
- [x] Add rate limiting
- [x] Generate OpenAPI specification
- [x] Add integration tests
- [x] Implement pagination
- [x] Implement optimistic locking
- [x] Add API versioning

### Web Frontend
- [ ] Generate TypeScript types from OpenAPI spec
- [ ] Implement API client with retry logic
- [ ] Add authentication interceptors
- [ ] Implement offline queue
- [ ] Add error handling
- [ ] Handle pagination
- [ ] Handle optimistic locking (version conflicts)
- [ ] Handle rate limiting (429 responses)

### iOS Mobile App
- [ ] Generate Swift models from OpenAPI spec
- [ ] Implement URLSession-based client
- [ ] Add Keychain token storage
- [ ] Implement offline queue
- [ ] Add error handling
- [ ] Handle pagination
- [ ] Handle optimistic locking
- [ ] Handle rate limiting

### Android Mobile App
- [ ] Generate Kotlin models from OpenAPI spec
- [ ] Implement Retrofit client
- [ ] Add encrypted token storage
- [ ] Implement offline queue with WorkManager
- [ ] Add error handling
- [ ] Handle pagination
- [ ] Handle optimistic locking
- [ ] Handle rate limiting

## Key Implementation Notes

### Optimistic Locking

All entities (Activity, Participant, Venue, GeographicArea, ActivityType, Role) support optimistic locking:

1. **Version Field**: All entities include a `version` field (integer, starts at 1)
2. **Update Requests**: Optionally include `version` field in PUT requests
3. **Version Check**: If version provided, server validates it matches current version
4. **Conflict Response**: Returns 409 Conflict if version mismatch
5. **Version Increment**: Server increments version on successful update

**Example Update with Optimistic Locking**:
```json
PUT /api/v1/activities/123

{
  "name": "Updated Activity",
  "version": 3
}

// Success: Returns updated activity with version: 4
// Conflict: Returns 409 with VERSION_CONFLICT code
```

### Pagination

All list endpoints support optional pagination:

1. **Optional**: Pagination is opt-in via query parameters
2. **Without Pagination**: Returns all results in `data` array
3. **With Pagination**: Include `page` or `limit` parameter to get paginated response
4. **Metadata**: Paginated responses include `pagination` object with page, limit, total, totalPages
5. **Limits**: Default limit is 50, maximum is 100

**Example Paginated Request**:
```
GET /api/v1/activities?page=2&limit=25
```

### Rate Limiting

Rate limits are enforced per endpoint type:

1. **Authentication**: 5 requests/minute per IP address
2. **Mutations** (POST, PUT, DELETE): 100 requests/minute per user
3. **Queries** (GET): 1000 requests/minute per user
4. **Headers**: All responses include X-RateLimit-* headers
5. **Exceeded**: Returns 429 Too Many Requests with RATE_LIMIT_EXCEEDED code

### Computed Fields

Some fields are computed by the server and not stored in the database:

1. **isPredefined** (ActivityType, Role): True if the entity is a seeded predefined value
2. **isOngoing** (Activity): True if endDate is null

### Authentication Flow

1. **Login**: POST /api/v1/auth/login with email/password
2. **Token**: Receive JWT access token (15 min expiry) and refresh token (7 day expiry)
3. **Requests**: Include `Authorization: Bearer <token>` header
4. **Refresh**: POST /api/v1/auth/refresh with refresh token before access token expires
5. **Logout**: POST /api/v1/auth/logout (client-side token removal)


## Map Data Endpoints

The Map Data API provides optimized endpoints for map visualization with lightweight marker data, batched pagination, lazy-loaded popup content, and coordinate-based viewport filtering.

### Get Activity Markers

**Endpoint**: `GET /api/v1/map/activities`

Returns lightweight activity marker data for map rendering with pagination and coordinate filtering support.

**Query Parameters**:
- `page` (optional, number): Page number (default: 1)
- `limit` (optional, number): Items per page (default: 100, max: 100)
- `minLat` (optional, number): Minimum latitude for bounding box filter (range: -90 to 90)
- `maxLat` (optional, number): Maximum latitude for bounding box filter (range: -90 to 90)
- `minLon` (optional, number): Minimum longitude for bounding box filter (range: -180 to 180)
- `maxLon` (optional, number): Maximum longitude for bounding box filter (range: -180 to 180)
- `geographicAreaIds` (optional, array): Geographic area UUIDs
- `activityCategoryIds` (optional, array): Activity category UUIDs
- `activityTypeIds` (optional, array): Activity type UUIDs
- `venueIds` (optional, array): Venue UUIDs
- `populationIds` (optional, array): Population UUIDs
- `startDate` (optional, string): ISO 8601 datetime
- `endDate` (optional, string): ISO 8601 datetime
- `status` (optional, string): Activity status

**Bounding Box Requirements**:
- All four bounding box parameters (minLat, maxLat, minLon, maxLon) must be provided together or none at all
- minLat must be <= maxLat
- When minLon > maxLon, indicates international date line crossing

**Response** (200 OK):
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "latitude": "number",
      "longitude": "number",
      "activityTypeId": "string (UUID)",
      "activityCategoryId": "string (UUID)"
    }
  ],
  "pagination": {
    "page": "number",
    "limit": "number",
    "total": "number",
    "totalPages": "number"
  }
}
```

**Filtering Logic**:
- Coordinate filtering: Returns only markers within viewport bounding box
- Temporal filtering: Returns activities active during query period (overlap logic)
- Geographic authorization: Applies user's authorized areas
- Combines all filters with AND logic

### Get Activity Popup Content

**Endpoint**: `GET /api/v1/map/activities/:id/popup`

Returns detailed popup content for a specific activity marker.

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "string (UUID)",
    "name": "string",
    "activityTypeName": "string",
    "activityCategoryName": "string",
    "startDate": "string (ISO 8601)",
    "participantCount": "number"
  }
}
```

### Get Participant Home Markers

**Endpoint**: `GET /api/v1/map/participant-homes`

Returns lightweight participant home marker data grouped by venue with pagination and coordinate filtering support. Participants who are deceased today, or at `endDate` if that is earlier, are left out.

**Query Parameters**:
- `page` (optional, number): Page number (default: 1)
- `limit` (optional, number): Items per page (default: 100, max: 100)
- `minLat` (optional, number): Minimum latitude for bounding box filter (range: -90 to 90)
- `maxLat` (optional, number): Maximum latitude for bounding box filter (range: -90 to 90)
- `minLon` (optional, number): Minimum longitude for bounding box filter (range: -180 to 180)
- `maxLon` (optional, number): Maximum longitude for bounding box filter (range: -180 to 180)
- `geographicAreaIds` (optional, array): Geographic area UUIDs
- `populationIds` (optional, array): Population UUIDs
- `startDate` (optional, string): ISO 8601 datetime
- `endDate` (optional, string): ISO 8601 datetime

**Response** (200 OK):
```json
{
  "success": true,
  "data": [
    {
      "venueId": "string (UUID)",
      "latitude": "number",
      "longitude": "number",
      "participantCount": "number"
    }
  ],
  "pagination": {
    "page": "number",
    "limit": "number",
    "total": "number",
    "totalPages": "number"
  }
}
```

### Get Participant Home Popup Content

**Endpoint**: `GET /api/v1/map/participant-homes/:venueId/popup`

Returns detailed popup content for a specific participant home marker.

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "venueId": "string (UUID)",
    "venueName": "string",
    "participantCount": "number",
    "participantNames": ["string"]
  }
}
```

### Get Venue Markers

**Endpoint**: `GET /api/v1/map/venues`

Returns lightweight venue marker data for map rendering with pagination and coordinate filtering support.

**Query Parameters**:
- `page` (optional, number): Page number (default: 1)
- `limit` (optional, number): Items per page (default: 100, max: 100)
- `minLat` (optional, number): Minimum latitude for bounding box filter (range: -90 to 90)
- `maxLat` (optional, number): Maximum latitude for bounding box filter (range: -90 to 90)
- `minLon` (optional, number): Minimum longitude for bounding box filter (range: -180 to 180)
- `maxLon` (optional, number): Maximum longitude for bounding box filter (range: -180 to 180)
- `geographicAreaIds` (optional, array): Geographic area UUIDs

**Response** (200 OK):
```json
{
  "success": true,
  "data": [
    {
      "id": "string (UUID)",
      "latitude": "number",
      "longitude": "number"
    }
  ],
  "pagination": {
    "page": "number",
    "limit": "number",
    "total": "number",
    "totalPages": "number"
  }
}
```

### Get Venue Popup Content

**Endpoint**: `GET /api/v1/map/venues/:id/popup`

Returns detailed popup content for a specific venue marker.

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "string (UUID)",
    "name": "string",
    "address": "string",
    "geographicAreaName": "string"
  }
}
```

### Coordinate-Based Filtering

All map marker endpoints support coordinate-based filtering using bounding box parameters:

**Bounding Box Parameters**:
- `minLat`: Minimum latitude (southwest corner)
- `maxLat`: Maximum latitude (northeast corner)
- `minLon`: Minimum longitude (southwest corner)
- `maxLon`: Maximum longitude (northeast corner)

**Validation Rules**:
- All four parameters must be provided together (all or none)
- Latitude range: -90 to 90
- Longitude range: -180 to 180
- minLat must be <= maxLat
- When minLon > maxLon, indicates international date line crossing

**International Date Line Handling**:
When the bounding box crosses the international date line (e.g., viewport from 170° to -170°), the backend uses OR logic for longitude filtering: `longitude >= minLon OR longitude <= maxLon`

**Performance Benefits**:
- Reduces data transfer by fetching only visible markers
- Enables users to interrupt large loads by zooming in
- Improves map responsiveness with large datasets
- Combines with other filters (geographic area, activity type, date range) using AND logic

**Example Request**:
```
GET /api/v1/map/activities?minLat=40.5&maxLat=40.9&minLon=-74.2&maxLon=-73.8&page=1&limit=100
```
