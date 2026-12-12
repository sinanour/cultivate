# Design Document: Backend API Package

## Overview

The Backend API package is a RESTful API service built with Node.js, Express.js, TypeScript, and Prisma ORM. It serves as the central data management and business logic layer for the Cultivate system, providing endpoints for managing activities, participants, roles, activity types, analytics, authentication, authorization, and offline synchronization.

The API follows a layered architecture with clear separation between routing, business logic, data access, and cross-cutting concerns like authentication and validation. It uses PostgreSQL as the primary data store and implements JWT-based authentication with role-based authorization.

> **Performance Optimizations**: This design document covers the core API architecture. For detailed performance optimization designs using raw SQL, CTEs, and advanced PostgreSQL features, see:
> - `.kiro/specs/analytics-optimization/design.md` - Analytics service query optimization
> - `.kiro/specs/geographic-breakdown-optimization/design.md` - Geographic breakdown query optimization
> - `.kiro/specs/map-data-optimization/design.md` - Map marker query optimization
> 
> See also: `.kiro/specs/OPTIMIZATION_SPECS.md` for an overview of all optimization specifications.

## Architecture

### Technology Stack

- **Runtime**: Node.js 18+
- **Framework**: Express.js 4.x
- **Language**: TypeScript 5.x
- **ORM**: Prisma 5.x
- **Database**: PostgreSQL 14+
- **Authentication**: JWT (jsonwebtoken library)
- **Validation**: Zod
- **Password Hashing**: bcrypt
- **Documentation**: OpenAPI 3.0 with Swagger UI

### Layered Architecture

The API follows a three-layer architecture:

1. **Presentation Layer (Routes/Controllers)**
   - Express route handlers
   - Request/response transformation
   - HTTP-specific logic
   - Input validation using Zod schemas

2. **Business Logic Layer (Services)**
   - Core business rules
   - Transaction coordination
   - Domain logic
   - Analytics calculations

3. **Data Access Layer (Repositories)**
   - Prisma ORM interactions
   - Database queries
   - Data mapping

### Cross-Cutting Concerns

- **Authentication Middleware**: JWT token validation
- **Authorization Middleware**: Role-based access control
- **Error Handling Middleware**: Consistent error responses
- **Audit Logging Middleware**: Action tracking
- **Validation Middleware**: Request validation using Zod

### Design Rationale

**Why Express.js?** Express is lightweight, widely adopted, and provides excellent middleware support for cross-cutting concerns like authentication and validation.

**Why Prisma?** Prisma provides type-safe database access, automatic migrations, and excellent TypeScript integration, reducing boilerplate and preventing runtime errors.

**Why JWT?** JWT tokens are stateless, scalable, and work well with mobile and web clients. They eliminate the need for server-side session storage.

**Why Zod?** Zod provides runtime type validation with TypeScript inference, ensuring request data matches expected schemas before processing.

## Components and Interfaces

### 1. Route Handlers

Route handlers define API endpoints and delegate to service layer:

```typescript
// Activity Category Routes
GET    /api/v1/activity-categories     -> List all activity categories
POST   /api/v1/activity-categories     -> Create activity category
PUT    /api/v1/activity-categories/:id -> Update activity category
DELETE /api/v1/activity-categories/:id -> Delete activity category

// Activity Type Routes
GET    /api/v1/activity-types          -> List all activity types
POST   /api/v1/activity-types          -> Create activity type
PUT    /api/v1/activity-types/:id      -> Update activity type
DELETE /api/v1/activity-types/:id      -> Delete activity type

// Role Routes
GET    /api/v1/roles                   -> List all roles
POST   /api/v1/roles                   -> Create role
PUT    /api/v1/roles/:id               -> Update role
DELETE /api/v1/roles/:id               -> Delete role

// Population Routes (Admin Only)
GET    /api/v1/populations             -> List all populations
POST   /api/v1/populations             -> Create population (admin only)
PUT    /api/v1/populations/:id         -> Update population (admin only)
DELETE /api/v1/populations/:id         -> Delete population (admin only)

// Participant Population Association Routes
GET    /api/v1/participants/:id/populations           -> List participant's populations
POST   /api/v1/participants/:id/populations           -> Add participant to population
DELETE /api/v1/participants/:id/populations/:populationId -> Remove participant from population

// User Routes (Admin Only)
GET    /api/v1/users                   -> List all users (admin only)
GET    /api/v1/users/:id               -> Get user by ID (admin only)
POST   /api/v1/users                   -> Create user with optional authorization rules (admin only)
PUT    /api/v1/users/:id               -> Update user (admin only)
DELETE /api/v1/users/:id               -> Delete user (admin only)

// User Self-Profile Routes (All Authenticated Users)
GET    /api/v1/users/me/profile        -> Get current user's profile (all roles)
PUT    /api/v1/users/me/profile        -> Update current user's profile (all roles)

// Geographic Authorization Routes (Admin Only)
GET    /api/v1/users/:id/geographic-authorizations -> List user's authorization rules (admin only)
POST   /api/v1/users/:id/geographic-authorizations -> Create authorization rule (admin only)
DELETE /api/v1/users/:id/geographic-authorizations/:authId -> Delete authorization rule (admin only)
GET    /api/v1/users/:id/authorized-areas -> Get user's effective authorized areas (admin only)

// Participant Routes
GET    /api/v1/participants            -> List all participants (supports ?geographicAreaId=<id>, ?filter[fieldName]=<value>, and ?fields=<comma-separated-fields> parameters)
GET    /api/v1/participants/:id        -> Get participant by ID
GET    /api/v1/participants/:id/activities -> Get participant's activity assignments
POST   /api/v1/participants            -> Create participant
PUT    /api/v1/participants/:id        -> Update participant
DELETE /api/v1/participants/:id        -> Delete participant

// Activity Routes
GET    /api/v1/activities              -> List all activities (supports ?geographicAreaId=<id>, ?filter[fieldName]=<value>, and ?fields=<comma-separated-fields> parameters)
GET    /api/v1/activities/:id          -> Get activity by ID
POST   /api/v1/activities              -> Create activity
PUT    /api/v1/activities/:id          -> Update activity
DELETE /api/v1/activities/:id          -> Delete activity

// Activity Participant Assignment Routes
GET    /api/v1/activities/:id/participants           -> List activity participants
POST   /api/v1/activities/:id/participants           -> Assign participant
PUT    /api/v1/activities/:id/participants/:participantId -> Update participant assignment
DELETE /api/v1/activities/:id/participants/:participantId -> Remove participant

// Activity Venue Association Routes
GET    /api/v1/activities/:id/venues                 -> List activity venues
POST   /api/v1/activities/:id/venues                 -> Associate venue with activity
PUT    /api/v1/activities/:id/venues/:venueHistoryId -> Update venue association
DELETE /api/v1/activities/:id/venues/:venueHistoryId -> Remove venue association

// Venue Routes
GET    /api/v1/venues                  -> List all venues (supports ?geographicAreaId=<id>, ?filter[fieldName]=<value>, and ?fields=<comma-separated-fields> parameters)
GET    /api/v1/venues/:id              -> Get venue by ID
POST   /api/v1/venues                  -> Create venue
PUT    /api/v1/venues/:id              -> Update venue
DELETE /api/v1/venues/:id              -> Delete venue
GET    /api/v1/venues/:id/activities   -> List activities at venue
GET    /api/v1/venues/:id/participants -> List participants with venue as home

// Geographic Area Routes
GET    /api/v1/geographic-areas        -> List all geographic areas (supports ?geographicAreaId=<id>, ?depth=<n>, ?filter[fieldName]=<value>, and ?fields=<comma-separated-fields> parameters)
GET    /api/v1/geographic-areas/:id    -> Get geographic area by ID (includes childCount field)
POST   /api/v1/geographic-areas        -> Create geographic area
PUT    /api/v1/geographic-areas/:id    -> Update geographic area
DELETE /api/v1/geographic-areas/:id    -> Delete geographic area
GET    /api/v1/geographic-areas/:id/children   -> List child geographic areas (includes childCount for each child, supports optional geographicAreaId query parameter to filter children to only those in the filtered area's ancestral lineage)
POST   /api/v1/geographic-areas/batch-ancestors -> Get ancestors for multiple areas in a single request
POST   /api/v1/geographic-areas/batch-details  -> Get full entity details for multiple areas in a single request
GET    /api/v1/geographic-areas/:id/venues     -> List venues in geographic area
GET    /api/v1/geographic-areas/:id/statistics -> Get statistics for geographic area

// Participant Address History Routes
GET    /api/v1/participants/:id/address-history -> Get participant's home address history

// Analytics Routes
GET    /api/v1/analytics/engagement         -> Get engagement metrics (supports geographic filter)
GET    /api/v1/analytics/growth             -> Get growth metrics (supports geographic filter)
GET    /api/v1/analytics/geographic         -> Get engagement metrics by geographic area
GET    /api/v1/analytics/activity-lifecycle -> Get activity lifecycle events (started/completed)

// Map Data Routes (Optimized for Map Visualization)
GET    /api/v1/map/activities          -> Get lightweight activity marker data (id, lat, lon, activityTypeId, activityCategoryId)
GET    /api/v1/map/activities/:id/popup -> Get detailed activity popup content (name, type, category, startDate, participantCount)
GET    /api/v1/map/participant-homes   -> Get lightweight participant home marker data (venueId, lat, lon, participantCount)
GET    /api/v1/map/participant-homes/:venueId/popup -> Get detailed participant home popup content (venueName, participantCount, participantNames)
GET    /api/v1/map/venues              -> Get lightweight venue marker data (id, lat, lon)
GET    /api/v1/map/venues/:id/popup    -> Get detailed venue popup content (name, address, geographicAreaName)

// Sync Routes
POST   /api/v1/sync/batch              -> Batch sync operations

// Auth Routes
POST   /api/v1/auth/login              -> Authenticate user
POST   /api/v1/auth/logout             -> Invalidate token
POST   /api/v1/auth/refresh            -> Refresh access token
GET    /api/v1/auth/me                 -> Get current user
POST   /api/v1/auth/invalidate-tokens  -> Invalidate all tokens for current user (all roles)
POST   /api/v1/auth/invalidate-tokens/:userId -> Invalidate all tokens for specified user (admin only)

// Documentation Routes
GET    /api/v1/docs                    -> Swagger UI
GET    /api/v1/docs/openapi.json       -> OpenAPI specification
```

### 2. Service Layer

Services implement business logic and coordinate operations:

- **ActivityCategoryService**: Manages activity category CRUD operations, validates uniqueness, prevents deletion of referenced categories
- **ActivityTypeService**: Manages activity type CRUD operations, validates uniqueness, validates activity category references, prevents deletion of referenced types
- **RoleService**: Manages role CRUD operations, validates uniqueness, prevents deletion of referenced roles
- **PopulationService**: Manages population CRUD operations (admin only for create/update/delete), validates uniqueness, prevents deletion of referenced populations, manages participant-population associations (many-to-many), validates participant and population existence, prevents duplicate associations
- **UserService**: Manages user CRUD operations (admin only), validates email is provided, accepts optional display name, validates email uniqueness, hashes passwords with bcrypt (minimum 8 characters), excludes password hashes from all responses, supports role assignment and modification, allows optional password updates, supports creating users with geographic authorization rules in a single atomic transaction, handles user deletion with cascade deletion of associated geographic authorization rules, prevents deletion of the last administrator user, provides user self-profile management endpoints (all roles), validates current password before allowing password changes, restricts profile updates to display name and password only (no email, role, or authorization rule changes)
- **ParticipantService**: Manages participant CRUD operations, validates email format and uniqueness when email is provided, validates dateOfBirth is in the past when provided, validates dateOfRegistration when provided, manages home venue associations with Type 2 SCD, retrieves participant activity assignments, calculates ageCohort derived field from dateOfBirth at query time, supports filtering by age cohorts by converting cohort names to date range conditions, supports geographic area filtering for list queries, supports unified flexible filtering on all fields via filter[] parameters with appropriate matching logic (partial matching for high-cardinality text fields, exact matching for low-cardinality fields), supports customizable attribute selection via fields parameter with dot notation for nested relations, includes population associations in all participant list responses to enable population badge display without additional API round trips, pushes all filtering and field selection to database layer via Prisma
- **ActivityService**: Manages activity CRUD operations, validates required fields, handles status transitions, manages venue associations over time, validates additionalParticipantCount is a positive integer when provided, supports geographic area filtering for list queries, supports unified flexible filtering on all fields via filter[] parameters with appropriate matching logic (partial matching for high-cardinality text fields, exact matching for low-cardinality fields), supports customizable attribute selection via fields parameter with dot notation for nested relations, pushes all filtering and field selection to database layer via Prisma
- **AssignmentService**: Manages participant-activity assignments, validates references, prevents duplicates
- **VenueService**: Manages venue CRUD operations, validates geographic area references, prevents deletion of referenced venues, retrieves associated activities and current residents (participants whose most recent address history is at the venue), supports geographic area filtering for list queries, supports unified flexible filtering on all fields via filter[] parameters with appropriate matching logic (partial matching for high-cardinality text fields, exact matching for low-cardinality fields), supports customizable attribute selection via fields parameter with dot notation for nested relations, pushes all filtering and field selection to database layer via Prisma
- **GeographicAreaService**: Manages geographic area CRUD operations, validates parent references, prevents circular relationships, prevents deletion of referenced areas, calculates hierarchical statistics, supports depth-limited hierarchical fetching for lazy loading, includes child count in responses, supports geographic area filtering for list queries (returns selected area, descendants with depth limit, and ancestors for hierarchy context), provides batch ancestor fetching for multiple areas in a single request, provides batch details fetching for complete entity data of multiple areas in a single request, supports unified flexible filtering on all fields via filter[] parameters with appropriate matching logic (partial matching for geographic area name as high-cardinality text field, exact matching for low-cardinality fields like areaType and parentGeographicAreaId), supports customizable attribute selection via fields parameter with dot notation for nested relations, pushes all filtering and field selection to database layer via Prisma, enables efficient name-based searching for global geographic area filter dropdown
- **AnalyticsService**: Calculates comprehensive engagement and growth metrics with temporal analysis (activities/participants/participation at start/end of date range, activities started/completed/cancelled), includes additionalParticipantCount in participation totals but NOT in unique participant counts, attributes additional participants to "Participant" role for role distribution, supports multi-dimensional grouping (activity category, activity type, venue, geographic area, population, date with weekly/monthly/quarterly/yearly granularity), applies flexible filtering with OR logic within dimensions and AND logic across dimensions (array filters for activity category, activity type, venue, geographic area, population; range filter for dates), aggregates data hierarchically by specified dimensions, provides activity lifecycle event data (started/completed counts grouped by category or type with filter support including population filtering), calculates total participation (non-unique participant-activity associations) alongside unique participant counts, provides geographic breakdown analytics showing metrics for immediate children of a specified parent area (or top-level areas when no parent specified) with recursive aggregation of descendant data, supports growth metrics with multi-dimensional filtering (activityCategoryIds, activityTypeIds, geographicAreaIds, venueIds, populationIds) where multiple values within a dimension use OR logic and multiple dimensions use AND logic
- **MapDataService**: Provides optimized map visualization data with lightweight marker endpoints, batched pagination (100 items per batch), and lazy-loaded popup content, returns minimal fields for fast marker rendering (coordinates and IDs only), supports incremental rendering through paginated responses with total count metadata, fetches detailed popup content on-demand when markers are clicked, supports all filtering dimensions (geographic area, activity category, activity type, venue, population, date range, status), applies geographic authorization filtering, excludes entities without coordinates from marker responses, groups participant homes by venue to avoid duplicate markers
- **SyncService**: Processes batch sync operations, maps local to server IDs, handles conflicts
- **AuthService**: Handles authentication, token generation, password hashing and validation, manages root administrator initialization from environment variables, includes authorized geographic area IDs in JWT token payload, validates token issued-at (iat) timestamp against user's lastInvalidationTimestamp, provides token invalidation functionality for multi-device logout, automatically updates lastInvalidationTimestamp on password changes
- **GeographicAuthorizationService**: Manages user geographic authorization rules (CRUD operations), evaluates user access to geographic areas (deny-first logic), calculates effective authorized areas (including descendants and ancestors), validates geographic restrictions for create operations, provides authorization filtering for all data access, enforces authorization on individual resource access (GET by ID, PUT, DELETE), validates authorization for nested resource endpoints, provides authorization bypass for administrators, logs all authorization denials
- **AuditService**: Logs user actions, stores audit records, logs geographic authorization rule changes

### 3. Repository Layer

Repositories encapsulate Prisma database access:

- **ActivityCategoryRepository**: CRUD operations for activity categories
- **ActivityTypeRepository**: CRUD operations for activity types
- **RoleRepository**: CRUD operations for roles
- **PopulationRepository**: CRUD operations for populations, reference counting for deletion validation
- **ParticipantPopulationRepository**: CRUD operations for participant-population associations, duplicate prevention
- **UserGeographicAuthorizationRepository**: CRUD operations for geographic authorization rules, queries for user's authorization rules, calculates effective authorized areas with descendants and ancestors
- **UserRepository**: CRUD operations for users, includes findAll, findByEmail, findById, create, and update methods
- **ParticipantRepository**: CRUD operations with unified flexible filtering (supports dynamic WHERE clauses for any field, geographic area filtering, pagination), includes population associations in queries using Prisma include to avoid N+1 problems
- **ActivityRepository**: CRUD operations with unified flexible filtering (supports dynamic WHERE clauses for any field, geographic area filtering, pagination)
- **AssignmentRepository**: CRUD operations for participant assignments
- **VenueRepository**: CRUD operations with unified flexible filtering (supports dynamic WHERE clauses for any field, geographic area filtering, pagination), queries for associated activities and current residents (filters participants by most recent address history)
- **GeographicAreaRepository**: CRUD operations with unified flexible filtering (supports dynamic WHERE clauses for any field, geographic area filtering, pagination), hierarchical queries for ancestors and descendants with depth limiting using WITH RECURSIVE CTEs for optimal performance, child count calculation, statistics aggregation, raw SQL queries when Prisma ORM cannot efficiently express recursive operations
- **ParticipantAddressHistoryRepository**: Temporal tracking operations for participant home address changes
- **ActivityVenueHistoryRepository**: Temporal tracking operations for activity-venue associations
- **AuditLogRepository**: Audit log storage and retrieval

### 4. Middleware Components

**Authentication Middleware**
- Validates JWT tokens from Authorization header
- Extracts user information and attaches to request
- Queries user's lastInvalidationTimestamp from database
- Compares token's iat (issued-at) timestamp with user's lastInvalidationTimestamp
- Returns 401 with error code TOKEN_INVALIDATED if token was issued before lastInvalidationTimestamp
- Returns 401 for missing or invalid tokens

**Authorization Middleware**
- Checks user role against required permissions
- Returns 403 for insufficient permissions
- Supports role-based access: ADMINISTRATOR, EDITOR, READ_ONLY

**Validation Middleware**
- Validates request body, query params, and path params using Zod schemas
- Returns 400 with detailed validation errors
- Sanitizes input to prevent injection attacks

**Error Handling Middleware**
- Catches all errors from route handlers
- Formats consistent error responses
- Logs errors with stack traces
- Maps error types to HTTP status codes

**Audit Logging Middleware**
- Logs authentication events, role changes, and entity modifications
- Records user ID, action type, entity type, entity ID, timestamp, and details
- Stores logs in database for administrator access

### 5. Validation Schemas

Zod schemas define request validation rules:

```typescript
// Activity Category Schema
ActivityCategoryCreateSchema = {
  name: string (required, min 1 char, max 100 chars)
}

// Activity Type Schema
ActivityTypeCreateSchema = {
  name: string (required, min 1 char, max 100 chars),
  activityCategoryId: string (required, valid UUID)
}

// Role Schema
RoleCreateSchema = {
  name: string (required, min 1 char, max 100 chars)
}

// Population Schema
PopulationCreateSchema = {
  name: string (required, min 1 char, max 100 chars)
}

// Participant Schema
ParticipantCreateSchema = {
  name: string (required, min 1 char, max 200 chars),
  email: string (optional, valid email format if provided),
  phone: string (optional, max 20 chars),
  notes: string (optional, max 1000 chars),
  dateOfBirth: date (optional, must be in the past if provided),
  dateOfRegistration: date (optional),
  nickname: string (optional, max 100 chars)
}

// Activity Schema
ActivityCreateSchema = {
  name: string (required, min 1 char, max 200 chars),
  activityTypeId: string (required, valid UUID),
  startDate: date (required),
  endDate: date (optional, must be after startDate if provided),
  status: enum (optional, defaults to PLANNED),
  additionalParticipantCount: number (optional, nullable, positive integer if provided),
  notes: string (optional, nullable, max 2000 chars)
}

ActivityUpdateSchema = {
  name: string (optional, min 1 char, max 200 chars),
  activityTypeId: string (optional, valid UUID),
  startDate: date (optional),
  endDate: date (optional, nullable, must be after startDate if provided),
  status: enum (optional),
  additionalParticipantCount: number (optional, nullable, positive integer if provided),
  notes: string (optional, nullable, max 2000 chars)
}

// Activity Query Schema
ActivityQuerySchema = {
  page: number (optional, default 1),
  limit: number (optional, default 100, max 100),
  geographicAreaId: string (optional, valid UUID, filters to specific area + descendants),
  activityTypeIds: string[] (optional, array of valid UUIDs, OR logic within dimension),
  activityCategoryIds: string[] (optional, array of valid UUIDs, OR logic within dimension),
  status: string[] (optional, array of PLANNED | ACTIVE | COMPLETED | CANCELLED, OR logic within dimension),
  populationIds: string[] (optional, array of valid UUIDs, OR logic within dimension),
  startDate: string (optional, ISO 8601 datetime format, filters activities starting on or after this date),
  endDate: string (optional, ISO 8601 datetime format, filters activities ending on or before this date),
  updatedAt: {
    lte: string (optional, ISO 8601 datetime format, filters activities updated on or before this date),
    lt: string (optional, ISO 8601 datetime format, filters activities updated before this date),
    gte: string (optional, ISO 8601 datetime format, filters activities updated on or after this date),
    gt: string (optional, ISO 8601 datetime format, filters activities updated after this date)
  } (optional, supports flexible date-range filtering)
}

// Assignment Schema
AssignmentCreateSchema = {
  participantId: string (required, valid UUID),
  roleId: string (required, valid UUID)
}

// Venue Schema
VenueCreateSchema = {
  name: string (required, min 1 char, max 200 chars),
  address: string (required, min 1 char, max 500 chars),
  geographicAreaId: string (required, valid UUID),
  latitude: number (optional, range -90 to 90),
  longitude: number (optional, range -180 to 180),
  venueType: enum (optional, PUBLIC_BUILDING or PRIVATE_RESIDENCE)
}

// Geographic Area Schema
GeographicAreaCreateSchema = {
  name: string (required, min 1 char, max 200 chars),
  areaType: enum (required, NEIGHBOURHOOD, COMMUNITY, CITY, CLUSTER, COUNTY, PROVINCE, STATE, COUNTRY, CONTINENT, HEMISPHERE, WORLD),
  parentGeographicAreaId: string (optional, valid UUID)
}

// Geographic Area Query Schema
GeographicAreaQuerySchema = {
  page: number (optional, default 1),
  limit: number (optional, default 50, max 100),
  geographicAreaId: string (optional, valid UUID, filters to specific area + descendants + ancestors),
  depth: number (optional, limits recursive depth of children fetched, omit for all descendants),
  filter: {
    name: string (optional, case-insensitive partial match),
    areaType: enum (optional, exact match on area type),
    parentGeographicAreaId: string (optional, valid UUID, exact match)
  },
  fields: string (optional, comma-separated field names like "id,name,areaType" or "id,name,parent.name,childCount")
}

// Note: The legacy 'search' parameter has been replaced by filter[name] for consistency with unified filtering API

// Sync Operation Schema
SyncOperationSchema = {
  operation: enum (CREATE, UPDATE, DELETE),
  entityType: string (required),
  localId: string (optional),
  serverId: string (optional),
  data: object (required for CREATE/UPDATE),
  timestamp: date (required)
}

// Auth Schemas
LoginSchema = {
  email: string (required, valid email),
  password: string (required, min 8 chars)
}

// User Schemas (Admin Only)
UserCreateSchema = {
  displayName: string (optional, min 1 char, max 200 chars),
  email: string (required, valid email, unique),
  password: string (required, min 8 chars),
  role: enum (required, ADMINISTRATOR | EDITOR | READ_ONLY),
  authorizationRules: array (optional, array of { geographicAreaId: UUID, ruleType: ALLOW | DENY })
}

UserUpdateSchema = {
  displayName: string (optional, nullable, min 1 char if provided, max 200 chars),
  email: string (optional, valid email, unique),
  password: string (optional, min 8 chars),
  role: enum (optional, ADMINISTRATOR | EDITOR | READ_ONLY)
}

// User Self-Profile Schemas (All Authenticated Users)
UserProfileUpdateSchema = {
  displayName: string (optional, nullable, min 1 char if provided, max 200 chars),
  currentPassword: string (required when newPassword is provided),
  newPassword: string (optional, min 8 chars)
}

// Activity Lifecycle Query Schema
ActivityLifecycleQuerySchema = {
  startDate: string (optional, ISO 8601 datetime format),
  endDate: string (optional, ISO 8601 datetime format),
  groupBy: enum (required, 'category' | 'type'),
  geographicAreaIds: string[] (optional, array of valid UUIDs),
  activityTypeIds: string[] (optional, array of valid UUIDs),
  venueIds: string[] (optional, array of valid UUIDs),
  populationIds: string[] (optional, array of valid UUIDs)
}

// Engagement Query Schema
EngagementQuerySchema = {
  startDate: string (optional, ISO 8601 datetime format),
  endDate: string (optional, ISO 8601 datetime format),
  groupBy: string[] (optional, array of grouping dimensions: 'category', 'type', 'venue', 'geographicArea', 'population', 'date'),
  dateGranularity: enum (optional, 'WEEK' | 'MONTH' | 'QUARTER' | 'YEAR', required when 'date' in groupBy),
  activityCategoryIds: string[] (optional, array of valid UUIDs, OR logic within dimension),
  activityTypeIds: string[] (optional, array of valid UUIDs, OR logic within dimension),
  geographicAreaIds: string[] (optional, array of valid UUIDs, OR logic within dimension),
  venueIds: string[] (optional, array of valid UUIDs, OR logic within dimension),
  populationIds: string[] (optional, array of valid UUIDs, OR logic within dimension)
}

// Growth Query Schema
GrowthQuerySchema = {
  period: enum (required, 'DAY' | 'WEEK' | 'MONTH' | 'YEAR'),
  startDate: string (optional, ISO 8601 datetime format),
  endDate: string (optional, ISO 8601 datetime format),
  groupBy: enum (optional, 'type' | 'category' | 'ageCohort'),
  activityCategoryIds: string[] (optional, array of valid UUIDs, OR logic within dimension),
  activityTypeIds: string[] (optional, array of valid UUIDs, OR logic within dimension),
  geographicAreaIds: string[] (optional, array of valid UUIDs, OR logic within dimension),
  venueIds: string[] (optional, array of valid UUIDs, OR logic within dimension),
  populationIds: string[] (optional, array of valid UUIDs, OR logic within dimension)
}

// Growth Response Schema (when groupBy is 'ageCohort')
GrowthByAgeCohortResponse = {
  success: boolean,
  timeSeries: [] (empty when groupBy is specified),
  groupedTimeSeries: {
    "Child": Array<{ period: string, uniqueParticipants: number, uniqueActivities: number (fractional), totalParticipation: number, percentageChange: number }>,
    "Junior Youth": Array<{ period: string, uniqueParticipants: number, uniqueActivities: number (fractional), totalParticipation: number, percentageChange: number }>,
    "Youth": Array<{ period: string, uniqueParticipants: number, uniqueActivities: number (fractional), totalParticipation: number, percentageChange: number }>,
    "Young Adult": Array<{ period: string, uniqueParticipants: number, uniqueActivities: number (fractional), totalParticipation: number, percentageChange: number }>,
    "Adult": Array<{ period: string, uniqueParticipants: number, uniqueActivities: number (fractional), totalParticipation: number, percentageChange: number }>,
    "Unknown": Array<{ period: string, uniqueParticipants: number, uniqueActivities: number (fractional), totalParticipation: number, percentageChange: number }>
  }
}

// Flexible Filtering Schema (applies to all entity list endpoints)
FlexibleFilterSchema = {
  filter: object (optional, key-value pairs where keys are field names and values are filter criteria),
  fields: string (optional, comma-separated list of field names to return, supports dot notation for nested relations)
}

// Participant Query Schema
ParticipantQuerySchema = {
  page: number (optional, default 1),
  limit: number (optional, default 100, max 100),
  geographicAreaId: string (optional, valid UUID, filters to specific area + descendants),
  filter: {
    name: string (optional, case-insensitive partial match),
    email: string (optional, case-insensitive partial match),
    phone: string (optional, case-insensitive partial match),
    nickname: string (optional, case-insensitive partial match),
    dateOfBirth: date (optional, exact match),
    dateOfRegistration: date (optional, exact match),
    populationIds: string[] (optional, array of valid UUIDs, OR logic),
    ageCohorts: string[] (optional, array of cohort names: "Child", "Junior Youth", "Youth", "Young Adult", "Adult", "Unknown", OR logic)
  },
  fields: string (optional, comma-separated field names like "id,name,email" or "id,name,addressHistory.venue.name")
}

// Participant Response Schema
ParticipantResponse = {
  id: string (UUID),
  name: string,
  email: string (optional, nullable),
  phone: string (optional, nullable),
  notes: string (optional, nullable),
  dateOfBirth: string (optional, nullable, ISO 8601 date),
  dateOfRegistration: string (optional, nullable, ISO 8601 date),
  nickname: string (optional, nullable),
  ageCohort: string (derived field, one of: "Child", "Junior Youth", "Youth", "Young Adult", "Adult", "Unknown"),
  createdAt: string (ISO 8601 datetime),
  updatedAt: string (ISO 8601 datetime),
  populations: Array<{ id: string, name: string }> (array of population objects, empty array if no populations)
}

// Venue Query Schema
VenueQuerySchema = {
  page: number (optional, default 1),
  limit: number (optional, default 100, max 100),
  geographicAreaId: string (optional, valid UUID, filters to specific area + descendants),
  filter: {
    name: string (optional, case-insensitive partial match),
    address: string (optional, case-insensitive partial match),
    venueType: enum (optional, PUBLIC_BUILDING | PRIVATE_RESIDENCE, exact match)
  },
  fields: string (optional, comma-separated field names like "id,name,address" or "id,name,geographicArea.name")
}

// Activity Query Schema
ActivityQuerySchema = {
  page: number (optional, default 1),
  limit: number (optional, default 100, max 100),
  geographicAreaId: string (optional, valid UUID, filters to specific area + descendants),
  filter: {
    name: string (optional, case-insensitive partial match),
    activityTypeIds: string[] (optional, array of valid UUIDs, OR logic),
    activityCategoryIds: string[] (optional, array of valid UUIDs, OR logic),
    status: string[] (optional, array of PLANNED | ACTIVE | COMPLETED | CANCELLED, OR logic),
    populationIds: string[] (optional, array of valid UUIDs, OR logic),
    startDate: string (optional, ISO 8601 datetime format, >= filter),
    endDate: string (optional, ISO 8601 datetime format, <= filter),
    updatedAt: {
      lte: string (optional, ISO 8601 datetime format, <= filter),
      lt: string (optional, ISO 8601 datetime format, < filter),
      gte: string (optional, ISO 8601 datetime format, >= filter),
      gt: string (optional, ISO 8601 datetime format, > filter)
    } (optional, supports flexible date-range filtering)
  },
  fields: string (optional, comma-separated field names like "id,name,status" or "id,name,activityType.name,activityType.activityCategory.name")
}

// Geographic Area Query Schema
GeographicAreaQuerySchema = {
  page: number (optional, default 1),
  limit: number (optional, default 50, max 100),
  geographicAreaId: string (optional, valid UUID, filters to specific area + descendants + ancestors),
  depth: number (optional, limits recursive depth of children fetched, omit for all descendants),
  filter: {
    name: string (optional, case-insensitive partial match),
    areaType: enum (optional, exact match on area type),
    parentGeographicAreaId: string (optional, valid UUID, exact match)
  },
  fields: string (optional, comma-separated field names like "id,name,areaType" or "id,name,parent.name,childCount")
}
```

### Age Cohort Calculation and Filtering

**Design Pattern:**

The Age Cohort is a derived field calculated from a participant's dateOfBirth at query time. It is not stored in the database but computed dynamically in the service layer and included in all participant responses.

**Age Cohort Definitions:**

```typescript
enum AgeCohort {
  CHILD = "Child",              // < 11 years old
  JUNIOR_YOUTH = "Junior Youth", // >= 11 and < 15 years old
  YOUTH = "Youth",              // >= 15 and < 21 years old
  YOUNG_ADULT = "Young Adult",  // >= 21 and < 30 years old
  ADULT = "Adult",              // >= 30 years old
  UNKNOWN = "Unknown"           // null dateOfBirth
}
```

**Calculation Logic:**

```typescript
function calculateAgeCohort(dateOfBirth: Date | null, referenceDate?: Date): AgeCohort {
  if (!dateOfBirth) {
    return AgeCohort.UNKNOWN;
  }
  
  const refDate = referenceDate || new Date();
  const ageInYears = refDate.getFullYear() - dateOfBirth.getFullYear();
  const monthDiff = refDate.getMonth() - dateOfBirth.getMonth();
  const dayDiff = refDate.getDate() - dateOfBirth.getDate();
  
  // Adjust age if birthday hasn't occurred yet in the reference year
  const adjustedAge = (monthDiff < 0 || (monthDiff === 0 && dayDiff < 0)) 
    ? ageInYears - 1 
    : ageInYears;
  
  if (adjustedAge < 11) return AgeCohort.CHILD;
  if (adjustedAge < 15) return AgeCohort.JUNIOR_YOUTH;
  if (adjustedAge < 21) return AgeCohort.YOUTH;
  if (adjustedAge < 30) return AgeCohort.YOUNG_ADULT;
  return AgeCohort.ADULT;
}
```

**Contextual Age Calculation:**

The reference date for age calculation depends on the context:

- **General participant queries** (GET /api/v1/participants, GET /api/v1/participants/:id, GET /api/v1/venues/:id/participants): Use current date
- **Activity participant queries** (GET /api/v1/activities/:id/participants): 
  - If activity has non-null endDate: Use activity's endDate
  - If activity has null endDate (ongoing): Use current date

This ensures historical accuracy - when viewing participants in an activity with an endDate, we see their age cohort at the time the activity ended, not their current age. For ongoing activities (null endDate), we use the current date since the activity is still in progress.

**Service Layer Implementation:**

```typescript
// In ParticipantService
async getParticipants(options: QueryOptions): Promise<PaginatedResponse<Participant>> {
  // Fetch participants from repository
  const participants = await this.participantRepository.findAllPaginated(options);
  
  // Calculate ageCohort for each participant using current date
  const participantsWithCohort = participants.data.map(participant => ({
    ...participant,
    ageCohort: this.calculateAgeCohort(participant.dateOfBirth)
  }));
  
  return {
    ...participants,
    data: participantsWithCohort
  };
}

// In ActivityService
async getActivityParticipants(activityId: string): Promise<ParticipantWithAssignment[]> {
  // Fetch activity to get endDate
  const activity = await this.activityRepository.findById(activityId);
  
  // Fetch participants with their assignments
  const participants = await this.assignmentRepository.findByActivityId(activityId);
  
  // Determine reference date for age calculation
  const referenceDate = activity.endDate || new Date();
  
  // Calculate ageCohort for each participant using contextual reference date
  const participantsWithCohort = participants.map(participant => ({
    ...participant,
    ageCohort: this.calculateAgeCohort(participant.dateOfBirth, referenceDate)
  }));
  
  return participantsWithCohort;
}
```

**Filtering by Age Cohort:**

When filtering by age cohorts, the service layer converts cohort names to date range conditions before querying the database:

```typescript
function convertCohortToDateRange(cohort: AgeCohort): { min?: Date; max?: Date } | null {
  const today = new Date();
  const currentYear = today.getFullYear();
  
  switch (cohort) {
    case AgeCohort.CHILD:
      // < 11 years old: dateOfBirth > (current date - 11 years)
      return { min: new Date(currentYear - 11, today.getMonth(), today.getDate()) };
    
    case AgeCohort.JUNIOR_YOUTH:
      // >= 11 and < 15 years old
      return {
        min: new Date(currentYear - 15, today.getMonth(), today.getDate()),
        max: new Date(currentYear - 11, today.getMonth(), today.getDate())
      };
    
    case AgeCohort.YOUTH:
      // >= 15 and < 21 years old
      return {
        min: new Date(currentYear - 21, today.getMonth(), today.getDate()),
        max: new Date(currentYear - 15, today.getMonth(), today.getDate())
      };
    
    case AgeCohort.YOUNG_ADULT:
      // >= 21 and < 30 years old
      return {
        min: new Date(currentYear - 30, today.getMonth(), today.getDate()),
        max: new Date(currentYear - 21, today.getMonth(), today.getDate())
      };
    
    case AgeCohort.ADULT:
      // >= 30 years old: dateOfBirth < (current date - 30 years)
      return { max: new Date(currentYear - 30, today.getMonth(), today.getDate()) };
    
    case AgeCohort.UNKNOWN:
      // null dateOfBirth
      return null;
    
    default:
      throw new Error(`Invalid age cohort: ${cohort}`);
  }
}

// Build Prisma WHERE clause for age cohort filtering
function buildAgeCohortFilter(cohorts: AgeCohort[]): any {
  if (cohorts.length === 0) return {};
  
  const conditions = cohorts.map(cohort => {
    if (cohort === AgeCohort.UNKNOWN) {
      return { dateOfBirth: null };
    }
    
    const range = convertCohortToDateRange(cohort);
    const condition: any = {};
    
    if (range.min) {
      condition.gte = range.min;
    }
    if (range.max) {
      condition.lt = range.max;
    }
    
    return { dateOfBirth: condition };
  });
  
  // Apply OR logic for multiple cohorts
  return conditions.length === 1 ? conditions[0] : { OR: conditions };
}
```

**Repository Layer:**

The repository layer receives the converted date range conditions and applies them to the Prisma query:

```typescript
// In ParticipantRepository
async findAllPaginated(options: QueryOptions) {
  const where: any = {};
  
  // ... other filters ...
  
  // Apply age cohort filter if provided
  if (options.filter?.ageCohorts) {
    const cohortFilter = buildAgeCohortFilter(options.filter.ageCohorts);
    Object.assign(where, cohortFilter);
  }
  
  return prisma.participant.findMany({
    where,
    // ... other query options ...
  });
}
```

**Performance Considerations:**

- Age cohort calculation is lightweight (simple date arithmetic)
- Filtering by age cohort uses indexed dateOfBirth column for efficient queries
- No additional database columns or indexes required
- Calculation happens in application layer after database query
- For large result sets, consider calculating cohort in database using CASE expressions if performance becomes an issue

### Fractional Activity Counts by Age Cohort

**Design Pattern:**

When grouping growth metrics by age cohort, activities are divided proportionally among cohorts based on the age distribution of their participants at each time period's evaluation date. This provides accurate representation of how activities serve different age groups over time.

**Evaluation Date Determination:**

The evaluation date is the reference point for calculating participant ages in time-series analytics:

```typescript
function getEvaluationDate(period: string, periodDate: Date): Date {
  switch (period) {
    case 'DAY':
      // Use the specific day
      return periodDate;
    
    case 'WEEK':
      // Use the last day of the week (Sunday)
      const lastDayOfWeek = new Date(periodDate);
      lastDayOfWeek.setDate(periodDate.getDate() + (6 - periodDate.getDay()));
      return lastDayOfWeek;
    
    case 'MONTH':
      // Use the last day of the month
      return new Date(periodDate.getFullYear(), periodDate.getMonth() + 1, 0);
    
    case 'YEAR':
      // Use December 31 of the year
      return new Date(periodDate.getFullYear(), 11, 31);
    
    default:
      throw new Error(`Invalid period: ${period}`);
  }
}
```

**Fractional Activity Calculation:**

```typescript
interface ActivityCohortDistribution {
  activityId: string;
  cohortCounts: Map<AgeCohort, number>;  // Count of participants in each cohort
  totalParticipants: number;
}

function calculateFractionalActivities(
  activities: Activity[],
  evaluationDate: Date
): Map<AgeCohort, number> {
  const fractionalCounts = new Map<AgeCohort, number>();
  
  // Initialize all cohorts to 0
  Object.values(AgeCohort).forEach(cohort => {
    fractionalCounts.set(cohort, 0);
  });
  
  for (const activity of activities) {
    // Get all participants for this activity
    const participants = activity.assignments.map(a => a.participant);
    
    if (participants.length === 0) continue;
    
    // Calculate age cohort for each participant at the evaluation date
    const cohortCounts = new Map<AgeCohort, number>();
    for (const participant of participants) {
      const cohort = calculateAgeCohort(participant.dateOfBirth, evaluationDate);
      cohortCounts.set(cohort, (cohortCounts.get(cohort) || 0) + 1);
    }
    
    // Calculate fractional contribution for each cohort
    const totalParticipants = participants.length;
    for (const [cohort, count] of cohortCounts.entries()) {
      const fraction = count / totalParticipants;
      fractionalCounts.set(cohort, fractionalCounts.get(cohort)! + fraction);
    }
  }
  
  return fractionalCounts;
}
```

**Example Calculation:**

Consider three activities in a time period:
- **Activity A**: 1 Youth, 3 Junior Youth (total: 4 participants)
  - Youth: 1/4 = 0.25 activities
  - Junior Youth: 3/4 = 0.75 activities
- **Activity B**: 2 Adults, 2 Young Adults (total: 4 participants)
  - Adult: 2/4 = 0.5 activities
  - Young Adult: 2/4 = 0.5 activities
- **Activity C**: 5 Children (total: 5 participants)
  - Child: 5/5 = 1.0 activities

**Aggregated fractional activity counts:**
- Child: 1.0
- Junior Youth: 0.75
- Youth: 0.25
- Young Adult: 0.5
- Adult: 0.5
- Unknown: 0.0

**Historical Age Cohort Evaluation:**

For time-series analytics, participant ages must be evaluated historically at each time period:

```typescript
async function calculateGrowthByAgeCohort(
  period: 'DAY' | 'WEEK' | 'MONTH' | 'YEAR',
  startDate: Date,
  endDate: Date,
  filters: GrowthFilters
): Promise<GroupedTimeSeries> {
  // Generate time periods
  const periods = generateTimePeriods(period, startDate, endDate);
  
  const groupedTimeSeries: Record<AgeCohort, TimeSeriesData[]> = {
    [AgeCohort.CHILD]: [],
    [AgeCohort.JUNIOR_YOUTH]: [],
    [AgeCohort.YOUTH]: [],
    [AgeCohort.YOUNG_ADULT]: [],
    [AgeCohort.ADULT]: [],
    [AgeCohort.UNKNOWN]: []
  };
  
  for (const periodDate of periods) {
    // Determine evaluation date for this period
    const evaluationDate = getEvaluationDate(period, periodDate);
    
    // Fetch activities active during this period (with filters applied)
    const activities = await getActivitiesForPeriod(periodDate, filters);
    
    // Calculate fractional activities by cohort
    const fractionalActivities = calculateFractionalActivities(activities, evaluationDate);
    
    // Calculate unique participants by cohort
    const participantsByCohort = new Map<AgeCohort, Set<string>>();
    
    // Calculate total participation by cohort
    const participationByCohort = new Map<AgeCohort, number>();
    
    for (const activity of activities) {
      for (const assignment of activity.assignments) {
        const participant = assignment.participant;
        const cohort = calculateAgeCohort(participant.dateOfBirth, evaluationDate);
        
        // Track unique participants
        if (!participantsByCohort.has(cohort)) {
          participantsByCohort.set(cohort, new Set());
        }
        participantsByCohort.get(cohort)!.add(participant.id);
        
        // Track total participation
        participationByCohort.set(cohort, (participationByCohort.get(cohort) || 0) + 1);
      }
    }
    
    // Build time-series data for each cohort
    for (const cohort of Object.values(AgeCohort)) {
      groupedTimeSeries[cohort].push({
        period: periodDate.toISOString(),
        uniqueParticipants: participantsByCohort.get(cohort)?.size || 0,
        uniqueActivities: fractionalActivities.get(cohort) || 0,
        totalParticipation: participationByCohort.get(cohort) || 0,
        percentageChange: 0  // Calculate after all periods processed
      });
    }
  }
  
  // Calculate percentage changes for each cohort
  for (const cohort of Object.values(AgeCohort)) {
    calculatePercentageChanges(groupedTimeSeries[cohort]);
  }
  
  return groupedTimeSeries;
}
```

**Key Design Points:**

- **Historical Accuracy**: Participant ages are evaluated at each time period's evaluation date, not their current age
- **Fractional Activities**: Activities are divided proportionally based on participant age distribution
- **Whole Number Participants**: Unique participant counts remain discrete (no fractions)
- **Whole Number Participation**: Total participation counts remain discrete (no fractions)
- **All Cohorts Included**: Response includes all six cohorts even if some have zero values
- **Filter Application**: All filters (activity type, category, geographic area, venue, population) are applied before age cohort grouping
- **Cohort Transitions**: A participant who transitions from Junior Youth to Youth across multiple years is counted in the appropriate cohort for each time period

**Performance Considerations:**

- Age cohort calculation is performed in-memory after fetching activities and participants
- For large datasets, consider caching evaluation date calculations
- Fractional arithmetic is lightweight (simple division)
- Historical evaluation requires fetching participant dateOfBirth for all assignments
- Consider database-level calculation using CASE expressions for very large datasets

### Unified Filtering and Attribute Selection Architecture

**Design Pattern:**

The API implements a unified filtering system that allows clients to filter on any entity field and customize which attributes are returned in responses. This single implementation pattern applies to all entity list endpoints (participants, activities, venues, geographic areas).

**Key Design Principles:**

1. **Geographic Area Filter is First-Class:** The `geographicAreaId` parameter remains a top-level query parameter for hierarchical filtering
2. **Unified Filter Syntax:** All other attribute filtering uses `filter[fieldName]=value` syntax
3. **Database-Level Optimization:** All filtering and field selection pushed to Prisma WHERE and SELECT clauses
4. **Single Code Path:** One implementation handles all filtering scenarios
5. **No Legacy Parameters:** Removed dedicated parameters like `activityTypeIds`, `status`, `search` - all use unified `filter[]` API

**Filter Parameter Format:**
```typescript
// URL format: ?filter[fieldName]=value
// Example: ?filter[name]=john&filter[email]=gmail.com

// Parsed into object:
{
  filter: {
    name: "john",
    email: "gmail.com"
  }
}
```

**Fields Parameter Format:**
```typescript
// URL format: ?fields=field1,field2,relation.field3
// Example: ?fields=id,name,activityType.name

// Parsed into array:
["id", "name", "activityType.name"]
```

**Implementation Strategy:**

1. **Query Parameter Parsing:**
   - Use Express middleware to parse `filter[fieldName]` parameters into structured filter object
   - Parse `fields` parameter into array of field names
   - Validate field names against entity schema
   - Keep `geographicAreaId` as a separate top-level parameter

2. **Dynamic Prisma Query Building:**
   - Build Prisma `where` clause dynamically based on filter object
   - Use `contains` mode for high-cardinality text fields (case-insensitive partial match)
   - Use `in` operator for low-cardinality array fields (exact match)
   - Build Prisma `select` clause dynamically based on fields array
   - Use Prisma `include` for nested relation fields with dot notation
   - All filtering logic executed at database level (no Node.js filtering)

3. **Field Classification:**
   - **High-Cardinality Fields** (partial matching): participant name, participant email, participant phone, participant nickname, venue name, venue address, activity name, geographic area name
   - **Low-Cardinality Fields** (exact matching): activityTypeIds, activityCategoryIds, role, populationIds, areaType, venueType, status, parentGeographicAreaId

**Service Layer Pattern:**

```typescript
interface UnifiedQueryOptions {
  page?: number;
  limit?: number;
  geographicAreaId?: string;      // First-class geographic filter
  filter?: Record<string, any>;   // Dynamic filter object
  fields?: string[];               // Array of field names to return
  depth?: number;                  // For geographic areas only
}

async getEntities(options: UnifiedQueryOptions) {
  // Build geographic area filter (first-class)
  const geographicWhere = await this.buildGeographicFilter(options.geographicAreaId);
  
  // Build dynamic attribute filters
  const attributeWhere = this.buildWhereClause(options.filter);
  
  // Combine filters with AND logic
  const where = { ...geographicWhere, ...attributeWhere };
  
  // Build dynamic select clause
  const select = options.fields 
    ? this.buildSelectClause(options.fields)
    : undefined;  // undefined = return all fields
  
  // Execute single optimized query
  return this.repository.findMany({
    where,
    select,
    skip: (options.page - 1) * options.limit,
    take: options.limit
  });
}

private buildWhereClause(filter?: Record<string, any>): any {
  if (!filter) return {};
  
  const where: any = {};
  
  for (const [field, value] of Object.entries(filter)) {
    if (this.isHighCardinalityField(field)) {
      // Partial matching for text fields
      where[field] = { contains: value, mode: 'insensitive' };
    } else if (Array.isArray(value)) {
      // Exact matching for array fields (OR logic within dimension)
      where[field] = { in: value };
    } else {
      // Exact matching for single values
      where[field] = value;
    }
  }
  
  return where;
}

private buildSelectClause(fields: string[]): any {
  const select: any = {};
  
  for (const field of fields) {
    if (field.includes('.')) {
      // Nested relation field (e.g., "activityType.name")
      const [relation, ...nestedFields] = field.split('.');
      if (!select[relation]) {
        select[relation] = { select: {} };
      }
      // Build nested select recursively
      this.addNestedField(select[relation].select, nestedFields);
    } else {
      // Direct field
      select[field] = true;
    }
  }
  
  return select;
}
```

**Performance Optimizations:**

- Database indexes on all high-cardinality text fields (name, email, address, phone)
- All filtering logic executed at database level via Prisma WHERE clauses
- All field selection executed at database level via Prisma SELECT and INCLUDE clauses
- Efficient JOIN handling for nested relation fields
- No post-query filtering in Node.js - everything pushed to PostgreSQL
- Population associations included in participant queries using Prisma include to avoid N+1 problems

**Population Associations in Participant Responses:**

All participant list endpoints (GET /api/v1/participants, GET /api/v1/venues/:id/participants, GET /api/v1/activities/:id/participants) include population associations by default to enable population badge display in the frontend without additional API round trips.

**Implementation Pattern:**

```typescript
// In ParticipantRepository
async findAllPaginated(options: QueryOptions) {
  return prisma.participant.findMany({
    where: buildWhereClause(options),
    select: options.fields ? buildSelectClause(options.fields) : undefined,
    include: {
      participantPopulations: {
        include: {
          population: {
            select: { id: true, name: true }
          }
        }
      }
    },
    skip: (options.page - 1) * options.limit,
    take: options.limit
  });
}

// Transform response to flatten populations
function transformParticipantResponse(participant: any) {
  return {
    ...participant,
    populations: participant.participantPopulations?.map(pp => pp.population) || []
  };
}
```

**Response Format:**

```typescript
{
  success: true,
  data: [
    {
      id: "uuid",
      name: "John Doe",
      email: "john@example.com",
      populations: [
        { id: "pop-uuid-1", name: "Youth" },
        { id: "pop-uuid-2", name: "Seekers" }
      ],
      // ... other fields
    }
  ],
  pagination: { page: 1, limit: 100, total: 250, totalPages: 3 }
}
```

**Design Rationale:**

- **Unified API**: Single implementation path for all entity filtering - simpler codebase
- **Geographic Area First-Class**: Hierarchical filtering remains a top-level parameter for clarity
- **Flexible Filtering**: Enables FilterGroupingPanel to filter on any field without backend code changes
- **Attribute Selection**: Reduces network bandwidth by 80-90% for lightweight requests (e.g., dropdown options)
- **Type-Safe**: Zod validation ensures filter and field names are valid
- **Performance**: Database-level filtering and field selection minimize data transfer and CPU usage
- **Extensible**: Adding new filterable fields requires no API changes, only schema updates
- **Simplified**: Removed legacy parameters (search, activityTypeIds, status, etc.) - all use unified filter[] API
- **Geographic Area Name Search**: The filter[name] parameter enables efficient searching in the global geographic area filter dropdown, supporting fast typeahead with partial matching on potentially millions of geographic areas using GIN trigram indexes

### Optional Field Clearing

**Design Pattern for Clearing Optional Fields:**

The API supports clearing optional fields by explicitly sending null or empty string values in update requests. This is distinct from omitting fields, which preserves existing values.

**Field Clearing Behavior:**
- **Field omitted from request**: Existing value is preserved (no change)
- **Field set to null or empty string**: Field is cleared (set to null in database)

**Update Schema Pattern:**
```typescript
// Participant Update Schema
ParticipantUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  email: z.string().email().nullable().optional(),  // nullable() allows explicit null
  phone: z.string().max(20).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  dateOfBirth: z.coerce.date().nullable().optional(),
  dateOfRegistration: z.coerce.date().nullable().optional(),
  nickname: z.string().max(100).nullable().optional()
});

// Venue Update Schema
VenueUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  address: z.string().min(1).max(500).optional(),
  geographicAreaId: z.string().uuid().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  venueType: z.enum(['PUBLIC_BUILDING', 'PRIVATE_RESIDENCE']).nullable().optional()
});

// Activity Update Schema
ActivityUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  activityTypeId: z.string().uuid().optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().nullable().optional(),  // Can be cleared to make ongoing
  status: z.enum(['PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED']).optional()
});

// Assignment Update Schema
AssignmentUpdateSchema = z.object({
  roleId: z.string().uuid().optional(),
  notes: z.string().max(1000).nullable().optional()
});
```

**Service Layer Implementation:**

Services must handle both undefined (omit) and null (clear) values:

```typescript
async updateParticipant(id: string, data: ParticipantUpdateData): Promise<Participant> {
  // Build update object - only include fields present in request
  const updateData: any = {};
  
  // For each field, check if it's in the request
  if ('name' in data) updateData.name = data.name;
  if ('email' in data) updateData.email = data.email;  // null clears, undefined omits
  if ('phone' in data) updateData.phone = data.phone;
  if ('notes' in data) updateData.notes = data.notes;
  if ('dateOfBirth' in data) updateData.dateOfBirth = data.dateOfBirth;
  if ('dateOfRegistration' in data) updateData.dateOfRegistration = data.dateOfRegistration;
  if ('nickname' in data) updateData.nickname = data.nickname;
  
  return this.participantRepository.update(id, updateData);
}
```

**Clearable Optional Fields by Entity:**

- **Participant**: email, phone, notes, dateOfBirth, dateOfRegistration, nickname
- **Venue**: latitude, longitude, venueType
- **Activity**: endDate (converts finite activity to ongoing), notes
- **Assignment**: notes
- **GeographicArea**: parentGeographicAreaId (removes parent, makes it a root area)

**Key Design Points:**
- Uses Zod's `.nullable()` modifier to accept null values
- Services check for field presence using `'field' in data` to distinguish omit vs clear
- Null values are stored as NULL in PostgreSQL
- API responses return null for cleared fields (not empty strings)
- Maintains backward compatibility - clients not aware of clearing continue to work

### Activity Lifecycle Events Endpoint

**GET /api/v1/analytics/activity-lifecycle**

Returns activity lifecycle event data showing activities started and completed within a time period (or all time), grouped by activity category or type.

**Query Parameters:**
- `startDate` (optional): ISO 8601 datetime string - start of analysis period (omit for all history)
- `endDate` (optional): ISO 8601 datetime string - end of analysis period (omit for all history)
- `groupBy` (required): 'category' or 'type' - grouping dimension
- `geographicAreaIds` (optional): Array of geographic area UUIDs - filters to activities at venues in these areas or descendants
- `activityTypeIds` (optional): Array of activity type UUIDs - filters to specific activity types
- `venueIds` (optional): Array of venue UUIDs - filters to activities at specific venues
- `populationIds` (optional): Array of population UUIDs - filters to activities with participants in these populations

**Response:**
```typescript
{
  success: true,
  data: Array<{
    groupName: string,      // Category or type name
    started: number,        // Count of activities started in period
    completed: number       // Count of activities completed in period
  }>
}
```

**Business Logic:**
- When both dates provided: Started count where `startDate >= startDate AND startDate <= endDate`, Completed count where `endDate >= startDate AND endDate <= endDate AND status = COMPLETED`
- When only startDate provided: Started count where `startDate >= startDate`, Completed count where `endDate >= startDate AND status = COMPLETED`
- When only endDate provided: Started count where `startDate <= endDate`, Completed count where `endDate <= endDate AND status = COMPLETED`
- When no dates provided: All started activities, all completed activities (all-time metrics)
- Excludes cancelled activities from both counts
- When multiple filters provided, applies AND logic
- Results sorted alphabetically by groupName
- Returns empty array when no activities match filters

### Batch Ancestors Endpoint

**POST /api/v1/geographic-areas/batch-ancestors**

Returns ancestor parent IDs for multiple geographic areas in a single optimized request using WITH RECURSIVE CTEs, minimizing backend round trips for the frontend's intelligent ancestor batching.

**Request Body:**
```typescript
{
  areaIds: string[]  // Array of geographic area UUIDs (min 1, max 100)
}
```

**Response:**
```typescript
{
  success: true,
  data: {
    [areaId: string]: string | null  // Maps area ID to parent ID (null for root areas)
  }
}
```

**Example:**
```typescript
// Request
POST /api/v1/geographic-areas/batch-ancestors
{
  "areaIds": ["area-1-id", "area-2-id", "area-3-id"]
}

// Response
{
  "success": true,
  "data": {
    "area-1-id": "parent-1-id",
    "parent-1-id": "grandparent-1-id",
    "grandparent-1-id": null,
    "area-2-id": "parent-2-id",
    "parent-2-id": null,
    "area-3-id": null  // Top-level area (no parent)
  }
}
```

**Business Logic:**
- Validates all provided area IDs are valid UUIDs (returns 400 if invalid)
- Validates array contains between 1 and 100 area IDs (returns 400 if out of range)
- For each area ID, fetches complete ancestor chain from immediate parent to root
- Uses WITH RECURSIVE common table expression (CTE) in PostgreSQL for optimal performance:
  ```sql
  WITH RECURSIVE ancestor_tree AS (
    -- Base case: Start with requested area IDs
    SELECT id, "parentGeographicAreaId" as parent_id, 0 as depth
    FROM "GeographicArea"
    WHERE id = ANY($1::uuid[])
    
    UNION ALL
    
    -- Recursive case: Get parents of current level
    SELECT ga.id, ga."parentGeographicAreaId" as parent_id, at.depth + 1
    FROM "GeographicArea" ga
    INNER JOIN ancestor_tree at ON ga.id = at.parent_id
    WHERE ga."parentGeographicAreaId" IS NOT NULL
  )
  SELECT DISTINCT id, parent_id FROM ancestor_tree;
  ```
- Returns parent map where each area ID maps to its immediate parent ID (or null for root)
- Clients traverse hierarchy by following parent IDs: area → parent → grandparent → ... → null
- Returns empty object for non-existent area IDs (graceful handling)
- Applies geographic authorization filtering (only returns areas user is authorized to see)
- When Prisma ORM cannot efficiently express WITH RECURSIVE, uses raw SQL via prisma.$queryRaw()

**Performance Optimizations:**
- Single WITH RECURSIVE CTE query fetches all ancestors across all requested areas in one database round trip
- Eliminates N+1 query problem by avoiding iterative parent lookups
- Uses database indexes on parentGeographicAreaId for fast traversal
- Returns minimal parent map (not full objects) for efficiency - clients use batch-details for full data
- Deduplicates ancestor IDs automatically through DISTINCT clause

### Batch Details Endpoint

**POST /api/v1/geographic-areas/batch-details**

Returns complete entity details for multiple geographic areas in a single optimized request, complementing the batch-ancestors endpoint by allowing the frontend to fetch full geographic area data after obtaining ancestor IDs.

**Request Body:**
```typescript
{
  areaIds: string[]  // Array of geographic area UUIDs (min 1, max 100)
}
```

**Response:**
```typescript
{
  success: true,
  data: {
    [areaId: string]: {
      id: string,
      name: string,
      areaType: string,
      parentGeographicAreaId: string | null,
      childCount: number,
      createdAt: string,
      updatedAt: string
    }
  }
}
```

**Example:**
```typescript
// Request
POST /api/v1/geographic-areas/batch-details
{
  "areaIds": ["area-1-id", "area-2-id", "area-3-id"]
}

// Response
{
  "success": true,
  "data": {
    "area-1-id": {
      "id": "area-1-id",
      "name": "Downtown",
      "areaType": "NEIGHBOURHOOD",
      "parentGeographicAreaId": "city-1-id",
      "childCount": 0,
      "createdAt": "2025-01-01T00:00:00Z",
      "updatedAt": "2025-01-01T00:00:00Z"
    },
    "area-2-id": {
      "id": "area-2-id",
      "name": "Vancouver",
      "areaType": "CITY",
      "parentGeographicAreaId": "province-1-id",
      "childCount": 15,
      "createdAt": "2025-01-01T00:00:00Z",
      "updatedAt": "2025-01-01T00:00:00Z"
    }
    // area-3-id omitted (non-existent or unauthorized)
  }
}
```

**Business Logic:**
- Validates all provided area IDs are valid UUIDs (returns 400 if invalid)
- Validates array contains between 1 and 100 area IDs (returns 400 if out of range)
- Fetches all requested geographic areas in a single database query using WHERE id IN (...) clause
- Returns complete geographic area objects with all fields
- Omits non-existent area IDs from response map (graceful handling)
- Applies geographic authorization filtering (omits unauthorized areas)
- Optimizes query by fetching all areas in a single SELECT with WHERE id IN (...) clause
- Calculates childCount for each area using efficient COUNT subquery or separate batched query

**Performance Optimizations:**
- Single database query fetches all requested areas using WHERE id IN (...)
- Uses database indexes on id (primary key) for fast lookup
- Returns complete entity data including childCount for immediate use
- Complements batch-ancestors by providing full details after ancestor IDs are obtained
- Optimizes childCount calculation by batching COUNT queries when possible

**Integration Pattern:**
```typescript
// Step 1: Fetch ancestor parent IDs for a batch of areas
const ancestorResponse = await fetch('/api/v1/geographic-areas/batch-ancestors', {
  method: 'POST',
  body: JSON.stringify({ areaIds: ['area-1', 'area-2', 'area-3'] })
});
// Response: { "area-1": "parent-1", "parent-1": "grandparent-1", "grandparent-1": null, ... }

// Step 2: Collect all unique ancestor IDs by traversing parent map
const allAncestorIds = new Set();
for (const [areaId, parentId] of Object.entries(ancestorResponse.data)) {
  if (parentId) allAncestorIds.add(parentId);
}

// Step 3: Fetch full details for all ancestors in a single request
const detailsResponse = await fetch('/api/v1/geographic-areas/batch-details', {
  method: 'POST',
  body: JSON.stringify({ areaIds: Array.from(allAncestorIds) })
});

// Now have complete geographic area objects with all fields for display
```

### WITH RECURSIVE Implementation for Hierarchical Queries

**Design Rationale:**

Geographic area hierarchies can be arbitrarily deep (e.g., Neighbourhood → City → Province → Country → Continent → Hemisphere → World). Traditional iterative approaches that fetch one level at a time result in N database round trips for N levels of hierarchy, causing unacceptable latency.

PostgreSQL's WITH RECURSIVE common table expressions (CTEs) enable fetching entire hierarchies in a single database query, regardless of depth. This is critical for:
- Ancestor fetching (traversing up the hierarchy)
- Descendant fetching (traversing down the hierarchy)
- Authorization evaluation (checking if an area is within allowed/denied subtrees)

**Ancestor Fetching with WITH RECURSIVE:**

```sql
-- Fetch all ancestors for multiple areas in one query
WITH RECURSIVE ancestor_tree AS (
  -- Base case: Start with requested area IDs
  SELECT 
    id, 
    "parentGeographicAreaId" as parent_id, 
    0 as depth
  FROM "GeographicArea"
  WHERE id = ANY($1::uuid[])
  
  UNION ALL
  
  -- Recursive case: Get parents of current level
  SELECT 
    ga.id, 
    ga."parentGeographicAreaId" as parent_id, 
    at.depth + 1
  FROM "GeographicArea" ga
  INNER JOIN ancestor_tree at ON ga.id = at.parent_id
  WHERE ga."parentGeographicAreaId" IS NOT NULL
)
SELECT DISTINCT id, parent_id FROM ancestor_tree;
```

**Descendant Fetching with WITH RECURSIVE:**

```sql
-- Fetch all descendants for a single area in one query
WITH RECURSIVE descendant_tree AS (
  -- Base case: Start with the parent area
  SELECT 
    id, 
    "parentGeographicAreaId", 
    0 as depth
  FROM "GeographicArea"
  WHERE id = $1::uuid
  
  UNION ALL
  
  -- Recursive case: Get children of current level
  SELECT 
    ga.id, 
    ga."parentGeographicAreaId", 
    dt.depth + 1
  FROM "GeographicArea" ga
  INNER JOIN descendant_tree dt ON ga."parentGeographicAreaId" = dt.id
)
SELECT id FROM descendant_tree WHERE id != $1::uuid;
```

**Prisma ORM Limitations:**

Prisma does not natively support WITH RECURSIVE CTEs in its query builder API. For optimal performance, the repository layer must use raw SQL queries via `prisma.$queryRaw()` or `prisma.$queryRawUnsafe()`:

```typescript
// In GeographicAreaRepository
async findBatchAncestorsOptimized(areaIds: string[]): Promise<Record<string, string | null>> {
  const result = await this.prisma.$queryRaw<Array<{ id: string; parent_id: string | null }>>`
    WITH RECURSIVE ancestor_tree AS (
      SELECT id, "parentGeographicAreaId" as parent_id, 0 as depth
      FROM "GeographicArea"
      WHERE id = ANY(${areaIds}::uuid[])
      
      UNION ALL
      
      SELECT ga.id, ga."parentGeographicAreaId" as parent_id, at.depth + 1
      FROM "GeographicArea" ga
      INNER JOIN ancestor_tree at ON ga.id = at.parent_id
      WHERE ga."parentGeographicAreaId" IS NOT NULL
    )
    SELECT DISTINCT id, parent_id FROM ancestor_tree;
  `;
  
  // Convert array result to map
  const parentMap: Record<string, string | null> = {};
  for (const row of result) {
    parentMap[row.id] = row.parent_id;
  }
  
  return parentMap;
}

async findDescendantsOptimized(areaId: string): Promise<string[]> {
  const result = await this.prisma.$queryRaw<Array<{ id: string }>>`
    WITH RECURSIVE descendant_tree AS (
      SELECT id, "parentGeographicAreaId", 0 as depth
      FROM "GeographicArea"
      WHERE id = ${areaId}::uuid
      
      UNION ALL
      
      SELECT ga.id, ga."parentGeographicAreaId", dt.depth + 1
      FROM "GeographicArea" ga
      INNER JOIN descendant_tree dt ON ga."parentGeographicAreaId" = dt.id
    )
    SELECT id FROM descendant_tree WHERE id != ${areaId}::uuid;
  `;
  
  return result.map(row => row.id);
}
```

**Performance Characteristics:**

| Operation | Iterative Approach | WITH RECURSIVE CTE |
|-----------|-------------------|-------------------|
| Fetch 5-level hierarchy | 5 database queries | 1 database query |
| Fetch 100 areas' ancestors | 100-500 queries | 1 query |
| Latency for deep hierarchy | 50-500ms | 5-20ms |
| Database load | High (N queries) | Low (1 query) |

**Implementation Requirements:**

1. All ancestor fetching MUST use WITH RECURSIVE CTEs via raw SQL
2. All descendant fetching MUST use WITH RECURSIVE CTEs via raw SQL
3. Batch operations MUST process multiple areas in a single CTE query
4. Single-area operations SHOULD be deprecated in favor of batch operations with array size 1
5. All geographic area queries MUST be optimized for sub-20ms database latency
6. Repository layer MUST handle raw SQL result mapping to TypeScript types

### Children Endpoint with Filter Context

**GET /api/v1/geographic-areas/:id/children**

Returns immediate children of a specific geographic area, with optional filtering to support global geographic area filter context in tree views.

**Query Parameters:**
- `page` (optional): Page number for pagination
- `limit` (optional): Items per page
- `geographicAreaId` (optional): Global filter context - when provided, returns only children that are in the direct ancestral lineage of the filtered area

**Response:**
```typescript
{
  success: true,
  data: Array<GeographicArea> // or paginated response with pagination metadata
}
```

**Business Logic:**

**Without Filter (geographicAreaId not provided):**
- Returns ALL immediate children of the parent area
- Applies authorization filtering (excludes denied children)
- Standard behavior for detail views and unfiltered tree navigation

**With Filter (geographicAreaId provided):**
- Determines the relationship between the filter and the parent being expanded
- **If parent is an ancestor of the filter** (filter is below parent):
  - Fetches ancestors of the filtered area
  - Adds the filtered area itself to the ancestor set
  - Returns only children that are in the ancestor set
  - This shows only the path leading to the filtered area
- **If parent is NOT an ancestor of the filter** (filter is above parent):
  - Returns ALL children of the parent
  - This allows full exploration of descendants when filter is at a higher level
- Enables filtered tree view to show only the relevant branch when navigating upward, but full descendants when navigating downward

**Example Scenarios:**

**Scenario 1: Filter by leaf node, expand root**
```
Hierarchy: World → North America, Europe, Asia → Canada → BC → Vancouver → Downtown
Filter: Downtown (leaf node)
Expand: World (root)
Returns: ONLY North America (ancestor of Downtown)
Does NOT return: Europe, Asia (not in Downtown's lineage)
```

**Scenario 2: Filter by intermediate node, expand ancestor**
```
Filter: Vancouver (city)
Expand: North America (continent)
Returns: ONLY Canada (ancestor of Vancouver)
Does NOT return: USA (not in Vancouver's lineage)
```

**Scenario 3: Filter by child, expand parent**
```
Filter: Vancouver (city)
Expand: BC (province, parent of Vancouver)
Returns: Vancouver (the filtered area itself, which is a child of BC)
Does NOT return: Other cities in BC
```

**Scenario 4: Filter by high-level area, expand descendant**
```
Filter: Canada (country)
Expand: BC (province, child of Canada)
Returns: Vancouver (all children of BC, since BC is a descendant of the filter)
```

**Scenario 5: Filter by top-level, expand any descendant**
```
Filter: World
Expand: North America
Returns: Canada, USA (all children, since they are descendants of the filter)
```

**Scenario 6: No filter**
```
Filter: None
Expand: World
Returns: North America, Europe, Asia (all children)
```

**Scenario 5: Filter equals parent**
```
Filter: Canada
Expand: Canada
Returns: BC, Ontario (all children of Canada)
```

**Implementation:**

```typescript
async getChildren(id: string, userId?: string, userRole?: string, geographicAreaId?: string): Promise<GeographicArea[]> {
    // Validate authorization
    await this.getGeographicAreaById(id, userId, userRole);

    // Fetch all children
    const children = await this.geographicAreaRepository.findChildren(id);

    // Apply authorization filtering
    let filteredChildren = children;
    if (userId && userRole !== 'ADMINISTRATOR') {
        const authInfo = await this.geographicAuthorizationService.getAuthorizationInfo(userId);
        if (authInfo.hasGeographicRestrictions) {
            filteredChildren = children.filter(child => authInfo.authorizedAreaIds.includes(child.id));
        }
    }

    // Apply global filter context (if provided and different from parent)
    if (geographicAreaId && geographicAreaId !== id) {
        const filterAncestors = await this.geographicAreaRepository.findAncestors(geographicAreaId);
        const filterAncestorIds = new Set(filterAncestors.map(a => a.id));
        
        if (filterAncestorIds.has(id)) {
            // Parent is an ancestor of the filter (filter is below parent)
            // Only show children in the filtered area's lineage
            const ancestorIds = new Set(filterAncestors.map(a => a.id));
            ancestorIds.add(geographicAreaId); // Include the filtered area itself
            
            filteredChildren = filteredChildren.filter(child => ancestorIds.has(child.id));
        }
        // else: Parent is NOT an ancestor of the filter (filter is above parent)
        // Return all children (they are all descendants of the filter)
    }

    return filteredChildren;
}
```

**Design Rationale:**
- Enables filtered tree views to show only the relevant branch of the hierarchy when navigating upward
- Allows full exploration of descendants when filter is at a higher level
- Includes the filtered area itself when it's a direct child of the parent being expanded
- Prevents confusion from seeing unrelated sibling branches when filter is below the parent
- Shows all descendants when filter is above the parent (natural drill-down behavior)
- Maintains performance by filtering in-memory (children count is typically small)
- Backward compatible - filter parameter is optional
- Works seamlessly with authorization filtering

### Map Data API Endpoints

The Map Data API provides specialized endpoints optimized for map visualization with lightweight marker data, batched pagination for incremental rendering, and lazy-loaded popup content.

**Design Rationale:**
- Separates coordinate data (needed for rendering) from descriptive data (needed for popups)
- Enables fast initial map rendering with first batch of 100 markers
- Supports incremental rendering as additional batches are fetched
- Provides total count on first request for accurate progress indicators
- Reduces bandwidth by loading popup content only when user clicks a marker
- Supports both activity type and activity category visualization modes

**GET /api/v1/map/activities**

Returns lightweight activity marker data for map rendering with pagination support.

**Query Parameters:**
- `page` (optional): Page number (default: 1)
- `limit` (optional): Items per page (default: 100, max: 100)
- `minLat` (optional): Minimum latitude for bounding box filter (range: -90 to 90)
- `maxLat` (optional): Maximum latitude for bounding box filter (range: -90 to 90)
- `minLon` (optional): Minimum longitude for bounding box filter (range: -180 to 180)
- `maxLon` (optional): Maximum longitude for bounding box filter (range: -180 to 180)
- `geographicAreaIds` (optional): Array of geographic area UUIDs
- `activityCategoryIds` (optional): Array of activity category UUIDs
- `activityTypeIds` (optional): Array of activity type UUIDs
- `venueIds` (optional): Array of venue UUIDs
- `populationIds` (optional): Array of population UUIDs
- `startDate` (optional): ISO 8601 datetime string
- `endDate` (optional): ISO 8601 datetime string
- `status` (optional): Activity status filter

**Response:**
```typescript
{
  success: true,
  data: Array<{
    id: string,                // Activity UUID
    latitude: number,          // Venue latitude
    longitude: number,         // Venue longitude
    activityTypeId: string,    // For color-coding by type
    activityCategoryId: string // For color-coding by category
  }>,
  pagination: {
    page: number,
    limit: number,
    total: number,              // Total count of matching activities
    totalPages: number
  }
}
```

**Business Logic:**
- Returns only activities with current venue that has non-null coordinates
- Determines current venue from most recent venue history (handles null effectiveFrom as activity startDate)
- **Coordinate Filtering:** When bounding box parameters (minLat, maxLat, minLon, maxLon) are provided, filters to include only markers within the viewport bounds
- Handles international date line crossing: when minLon > maxLon, uses OR logic for longitude (longitude >= minLon OR longitude <= maxLon)
- Combines coordinate filtering with other filters using AND logic
- Applies all filters using same logic as analytics endpoints
- **Temporal Filtering:** When startDate and/or endDate filters are provided, returns only activities that were active at any point during the query period using overlap logic:
  - Activity overlaps with query period if: `(activity.startDate <= queryEndDate) AND (activity.endDate >= queryStartDate OR activity.endDate IS NULL)`
  - If only startDate provided: `(activity.endDate >= queryStartDate OR activity.endDate IS NULL)`
  - If only endDate provided: `(activity.startDate <= queryEndDate)`
  - Excludes activities that started after the query period ended
  - Excludes activities that ended before the query period started
  - Includes ongoing activities (null endDate) that started before or during the query period
- Applies geographic authorization filtering
- Excludes activities without venue or without coordinates
- Returns pagination metadata including total count on every request
- Limits results to 100 items per page for optimal incremental rendering

**GET /api/v1/map/activities/:id/popup**

Returns detailed popup content for a specific activity marker.

**Response:**
```typescript
{
  success: true,
  data: {
    id: string,
    name: string,
    activityTypeName: string,
    activityCategoryName: string,
    startDate: string,
    participantCount: number
  }
}
```

**GET /api/v1/map/participant-homes**

Returns lightweight participant home marker data grouped by venue with pagination support.

**Query Parameters:**
- `page` (optional): Page number (default: 1)
- `limit` (optional): Items per page (default: 100, max: 100)
- `minLat` (optional): Minimum latitude for bounding box filter (range: -90 to 90)
- `maxLat` (optional): Maximum latitude for bounding box filter (range: -90 to 90)
- `minLon` (optional): Minimum longitude for bounding box filter (range: -180 to 180)
- `maxLon` (optional): Maximum longitude for bounding box filter (range: -180 to 180)
- `geographicAreaIds` (optional): Array of geographic area UUIDs
- `populationIds` (optional): Array of population UUIDs
- `startDate` (optional): ISO 8601 datetime string - start of query period
- `endDate` (optional): ISO 8601 datetime string - end of query period

**Response:**
```typescript
{
  success: true,
  data: Array<{
    venueId: string,           // Venue UUID
    latitude: number,          // Venue latitude
    longitude: number,         // Venue longitude
    participantCount: number   // Count of participants at this venue
  }>,
  pagination: {
    page: number,
    limit: number,
    total: number,              // Total count of venue markers
    totalPages: number
  }
}
```

**Business Logic:**
- Groups participants by their home venues that were active during the query period
- **Coordinate Filtering:** When bounding box parameters (minLat, maxLat, minLon, maxLon) are provided, filters to include only markers within the viewport bounds
- Handles international date line crossing: when minLon > maxLon, uses OR logic for longitude (longitude >= minLon OR longitude <= maxLon)
- Combines coordinate filtering with other filters using AND logic
- **Temporal Filtering:** When startDate and/or endDate filters are provided, returns all addresses that were active at any point during the query period:
  - For each participant, examines all address history records
  - An address is active during the query period if:
    - The address effectiveFrom date is before or during the query period AND
    - The next address (if any) started after or during the query period (or no next address exists)
  - Handles null effectiveFrom as the earliest possible date (oldest address)
  - When a participant had multiple addresses during the query period, includes all applicable venues
  - When no date filters provided, returns only current home venue (most recent address history)
- Returns one marker per venue with participant count (may include same venue multiple times if multiple participants lived there during query period)
- Applies geographic authorization filtering
- Excludes participants without home venue or without coordinates
- Returns pagination metadata including total count on every request

**GET /api/v1/map/participant-homes/:venueId/popup**

Returns detailed popup content for a specific participant home marker.

**Response:**
```typescript
{
  success: true,
  data: {
    venueId: string,
    venueName: string,
    participantCount: number,
    participantNames: string[]  // Array of participant names at this venue
  }
}
```

**GET /api/v1/map/venues**

Returns lightweight venue marker data for map rendering with pagination support.

**Query Parameters:**
- `page` (optional): Page number (default: 1)
- `limit` (optional): Items per page (default: 100, max: 100)
- `minLat` (optional): Minimum latitude for bounding box filter (range: -90 to 90)
- `maxLat` (optional): Maximum latitude for bounding box filter (range: -90 to 90)
- `minLon` (optional): Minimum longitude for bounding box filter (range: -180 to 180)
- `maxLon` (optional): Maximum longitude for bounding box filter (range: -180 to 180)
- `geographicAreaIds` (optional): Array of geographic area UUIDs

**Response:**
```typescript
{
  success: true,
  data: Array<{
    id: string,        // Venue UUID
    latitude: number,  // Venue latitude
    longitude: number  // Venue longitude
  }>,
  pagination: {
    page: number,
    limit: number,
    total: number,      // Total count of venue markers
    totalPages: number
  }
}
```

**Business Logic:**
- Returns all venues with non-null coordinates
- **Coordinate Filtering:** When bounding box parameters (minLat, maxLat, minLon, maxLon) are provided, filters to include only markers within the viewport bounds
- Handles international date line crossing: when minLon > maxLon, uses OR logic for longitude (longitude >= minLon OR longitude <= maxLon)
- Combines coordinate filtering with geographic area filtering using AND logic
- Applies geographic authorization filtering
- No activity or participant filtering (shows all venues)
- Returns pagination metadata including total count on every request

**GET /api/v1/map/venues/:id/popup**

Returns detailed popup content for a specific venue marker.

**Response:**
```typescript
{
  success: true,
  data: {
    id: string,
    name: string,
    address: string,
    geographicAreaName: string
  }
}
```

**Performance Optimizations:**
- Database indexes on latitude, longitude, and foreign key fields
- Minimal field selection in queries (SELECT only needed columns)
- Efficient joins for current venue determination
- Pagination with 100-item batches for incremental rendering
- Total count calculation optimized with database COUNT queries
- Cache headers for client-side caching
- Geographic authorization applied at query level (not post-processing)

### 6. Fake Data Generation Script

The fake data generation script is a development utility for creating large volumes of realistic test data for load testing and performance validation.

**Script Location:** `backend-api/scripts/generate-fake-data.ts`

**Execution:**
```bash
npm run generate-fake-data -- --areas=10000 --venues=1000000 --participants=10000000 --activities=20000000
```

**Architecture:**

```typescript
interface GenerationConfig {
  geographicAreas: number;    // Default: 10,000
  venues: number;             // Default: 1,000,000
  participants: number;       // Default: 10,000,000
  activities: number;         // Default: 20,000,000
}

interface GeographicAreaDistribution {
  COUNTRY: 0.02;      // 2%
  STATE: 0.05;        // 5%
  PROVINCE: 0.03;     // 3%
  CLUSTER: 0.20;      // 20%
  CITY: 0.30;         // 30%
  NEIGHBOURHOOD: 0.40; // 40%
}

// MD5-based UUID generation for idempotency
function generateDeterministicUUID(name: string): string {
  const hash = crypto.createHash('md5').update(name).digest('hex');
  // Format as UUID: xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-${hash.slice(16,20)}-${hash.slice(20,32)}`;
}

// Pseudo-random assignment using UUID modulo
function assignToEntity(uuid: string, totalEntities: number): number {
  const numericValue = parseInt(uuid.replace(/-/g, '').slice(0, 8), 16);
  return numericValue % totalEntities;
}
```

**Safety Mechanisms:**

1. **Environment Check:**
   - Script checks `NODE_ENV` environment variable
   - Exits immediately with error if not set to "development"
   - Prevents accidental execution in production

2. **User Confirmation:**
   - Prompts user with summary of records to be created
   - Requires explicit "yes" confirmation before proceeding
   - Allows user to cancel before any database operations

3. **Database Connection:**
   - Uses same environment variables as main API (DATABASE_URL)
   - Validates connection before starting generation
   - Provides clear error messages for connection failures

**Geographic Area Generation:**

```typescript
// Type distribution
const distribution = {
  COUNTRY: Math.floor(total * 0.02),
  STATE: Math.floor(total * 0.05),
  PROVINCE: Math.floor(total * 0.03),
  CLUSTER: Math.floor(total * 0.20),
  CITY: Math.floor(total * 0.30),
  NEIGHBOURHOOD: Math.floor(total * 0.40)
};

// Hierarchy rules
const hierarchyRules = {
  COUNTRY: { parent: null },
  STATE: { parent: ['COUNTRY'] },
  PROVINCE: { parent: ['COUNTRY'] },
  CLUSTER: { parent: ['COUNTRY', 'STATE', 'PROVINCE'] },
  CITY: { parent: ['CLUSTER', 'COUNTY', 'PROVINCE', 'STATE', 'COUNTRY'] },
  NEIGHBOURHOOD: { parent: ['CITY', 'COMMUNITY'] }
};

// Consistent subdivision type per country
// For each country, randomly select one subdivision type (STATE, PROVINCE, or CLUSTER)
// All immediate children of that country use the selected type
```

**Naming Patterns:**

- **Geographic Areas:** `{Type} {Serial}` (e.g., "Country 001", "City 1234", "Neighbourhood 5678")
- **Venues:** `{GeographicAreaName} Venue {Serial}` (e.g., "City 1234 Venue 042")
- **Participants:** `Participant {Serial}` (e.g., "Participant 0000001")
- **Activities:** `Activity {Serial}` (e.g., "Activity 0000001")

**Coordinate Generation:**

```typescript
// Global coordinate distribution for countries
const countryCoordinates = [
  { lat: 40.7128, lon: -74.0060 },  // New York
  { lat: 51.5074, lon: -0.1278 },   // London
  { lat: 35.6762, lon: 139.6503 },  // Tokyo
  // ... more distributed points
];

// Assign country to coordinate using modulo
const countryIndex = assignToEntity(countryUUID, countryCoordinates.length);
const baseCoords = countryCoordinates[countryIndex];

// For venues in a geographic area, generate coordinates within 10km radius
function generateVenueCoordinates(baseCoords, venueIndex) {
  const angle = (venueIndex * 137.5) % 360; // Golden angle for distribution
  const distance = Math.sqrt(venueIndex % 100) * 0.09; // Up to ~10km
  const lat = baseCoords.lat + (distance * Math.cos(angle * Math.PI / 180));
  const lon = baseCoords.lon + (distance * Math.sin(angle * Math.PI / 180));
  return { lat, lon };
}
```

**Batch Operations:**

```typescript
// Process in batches to avoid memory issues
const BATCH_SIZE = 1000;

async function generateGeographicAreas(config: GenerationConfig) {
  const areas = [];
  
  for (let i = 0; i < config.geographicAreas; i++) {
    const type = determineType(i, config.geographicAreas);
    const name = `${type} ${String(i).padStart(6, '0')}`;
    const id = generateDeterministicUUID(name);
    const parentId = determineParent(type, i, areas);
    
    areas.push({ id, name, areaType: type, parentGeographicAreaId: parentId });
    
    // Upsert in batches
    if (areas.length >= BATCH_SIZE) {
      await prisma.geographicArea.createMany({
        data: areas,
        skipDuplicates: true
      });
      areas.length = 0;
    }
  }
  
  // Final batch
  if (areas.length > 0) {
    await prisma.geographicArea.createMany({
      data: areas,
      skipDuplicates: true
    });
  }
}
```

**Activity Participant Assignment:**

```typescript
// Determine number of participants per activity (3-15)
function getParticipantCount(activityUUID: string): number {
  const numericValue = parseInt(activityUUID.replace(/-/g, '').slice(0, 8), 16);
  return 3 + (numericValue % 13); // 3 to 15 inclusive
}

// Assign participants to activity
async function assignParticipants(activityId: string, totalParticipants: number) {
  const count = getParticipantCount(activityId);
  const assignments = [];
  
  for (let i = 0; i < count; i++) {
    const participantIndex = assignToEntity(activityId + i, totalParticipants);
    const participantId = generateDeterministicUUID(`Participant ${String(participantIndex).padStart(8, '0')}`);
    const roleIndex = assignToEntity(activityId + participantId, 5); // 5 predefined roles
    const roleId = getPredefinedRoleId(roleIndex);
    
    assignments.push({
      id: generateDeterministicUUID(`${activityId}-${participantId}-${roleId}`),
      activityId,
      participantId,
      roleId
    });
  }
  
  return assignments;
}
```

**Progress Reporting:**

```typescript
// Console output during generation
console.log('Generating geographic areas...');
console.log(`  Created ${count} geographic areas (${percentage}%)`);
console.log('Generating venues...');
console.log(`  Created ${count} venues (${percentage}%)`);
console.log('Generating participants...');
console.log(`  Created ${count} participants (${percentage}%)`);
console.log('Generating activities...');
console.log(`  Created ${count} activities (${percentage}%)`);
console.log('Generating assignments...');
console.log(`  Created ${count} assignments (${percentage}%)`);
console.log('\nGeneration complete!');
console.log(`Total records created: ${totalCount}`);
```

**Fake Data Removal:**

The script supports removing all auto-generated fake data via the `--remove` flag, enabling operators to clean up test data while preserving manually created records.

**Execution:**
```bash
npm run generate-fake-data -- --remove
```

**Removal Strategy:**

```typescript
// Identify fake data by deterministic naming patterns
const FAKE_DATA_PATTERNS = {
  geographicAreas: /^(COUNTRY|STATE|PROVINCE|CLUSTER|COUNTY|CITY|COMMUNITY|NEIGHBOURHOOD|CONTINENT|HEMISPHERE|WORLD) \d{6}$/,
  venues: /^Area [0-9a-f]{8} Venue \d{3}$/,
  participants: /^Participant \d{8}$/,
  activities: /^Activity \d{8}$/
};

// Deletion order respects foreign key constraints
async function removeFakeData(prisma: PrismaClient) {
  // 1. Delete assignments (references activities, participants, roles)
  const assignmentCount = await prisma.assignment.deleteMany({
    where: {
      AND: [
        { activity: { name: { regex: FAKE_DATA_PATTERNS.activities } } },
        { participant: { name: { regex: FAKE_DATA_PATTERNS.participants } } }
      ]
    }
  });
  
  // 2. Delete activity venue history (references activities, venues)
  await prisma.activityVenueHistory.deleteMany({
    where: {
      activity: { name: { regex: FAKE_DATA_PATTERNS.activities } }
    }
  });
  
  // 3. Delete activities
  const activityCount = await prisma.activity.deleteMany({
    where: { name: { regex: FAKE_DATA_PATTERNS.activities } }
  });
  
  // 4. Delete participant address history (references participants, venues)
  await prisma.participantAddressHistory.deleteMany({
    where: {
      participant: { name: { regex: FAKE_DATA_PATTERNS.participants } }
    }
  });
  
  // 5. Delete participants
  const participantCount = await prisma.participant.deleteMany({
    where: { name: { regex: FAKE_DATA_PATTERNS.participants } }
  });
  
  // 6. Delete venues
  const venueCount = await prisma.venue.deleteMany({
    where: { name: { regex: FAKE_DATA_PATTERNS.venues } }
  });
  
  // 7. Delete geographic areas (in reverse hierarchy order)
  const areaCount = await prisma.geographicArea.deleteMany({
    where: { name: { regex: FAKE_DATA_PATTERNS.geographicAreas } }
  });
  
  return { assignmentCount, activityCount, participantCount, venueCount, areaCount };
}
```

**Preservation Logic:**

```typescript
// Predefined data is preserved by checking isPredefined flag
// Manual data is preserved by not matching naming patterns

// Examples of preserved data:
// - Activity categories (all have isPredefined=true)
// - Activity types (all have isPredefined=true)
// - Roles (predefined roles)
// - Root administrator user
// - Manually created participants (e.g., "John Doe", "Jane Smith")
// - Manually created venues (e.g., "Community Center", "Main Hall")
// - Manually created activities (e.g., "Weekly Study Circle")
// - Manually created geographic areas (e.g., "Downtown", "West Side")
```

**Safety Mechanisms for Removal:**

1. **Environment Check:** Same as generation - requires NODE_ENV=development
2. **User Confirmation:** Prompts with summary of records to be deleted
3. **Pattern Matching:** Only deletes records matching deterministic naming patterns
4. **Cascade Handling:** Deletes in correct order to avoid foreign key violations

**Design Rationale:**

- **MD5-based UUIDs**: Ensures idempotency - running script multiple times produces identical data
- **Upsert operations**: Prevents duplicate key errors on re-runs
- **Batch processing**: Handles large volumes without memory exhaustion
- **Deterministic naming**: Makes data predictable and debuggable, enables selective removal
- **Pseudo-random assignment**: Distributes data evenly while remaining deterministic
- **Hierarchical consistency**: Geographic areas follow realistic parent-child relationships
- **Leaf-node venues**: Matches real-world pattern where venues exist at most granular level
- **Coordinate clustering**: Venues in same area have nearby coordinates (realistic)
- **Variable activity size**: Activities have 3-15 participants (realistic range)
- **Pattern-based removal**: Enables mixing auto-generated and manual test data

## Data Models

### Database Schema

The API uses Prisma to define the following database models:

**User**
- id: UUID (primary key)
- displayName: String (optional, nullable)
- email: String (unique)
- passwordHash: String
- role: Enum (ADMINISTRATOR, EDITOR, READ_ONLY)
- lastInvalidationTimestamp: DateTime (optional, nullable, defaults to null, indexed)
- createdAt: DateTime
- updatedAt: DateTime
- geographicAuthorizations: UserGeographicAuthorization[] (relation)

**UserGeographicAuthorization**
- id: UUID (primary key)
- userId: UUID (foreign key)
- geographicAreaId: UUID (foreign key)
- ruleType: Enum (ALLOW, DENY)
- createdAt: DateTime
- createdBy: UUID (foreign key to User)
- user: User (relation)
- geographicArea: GeographicArea (relation)
- creator: User (relation)
- Unique constraint: (userId, geographicAreaId) to prevent duplicate rules

**ActivityCategory**
- id: UUID (primary key)
- name: String (unique)
- isPredefined: Boolean
- createdAt: DateTime
- updatedAt: DateTime
- activityTypes: ActivityType[] (relation)

**ActivityType**
- id: UUID (primary key)
- name: String (unique)
- activityCategoryId: UUID (foreign key)
- isPredefined: Boolean
- createdAt: DateTime
- updatedAt: DateTime
- activityCategory: ActivityCategory (relation)
- activities: Activity[] (relation)

**Role**
- id: UUID (primary key)
- name: String (unique)
- createdAt: DateTime
- updatedAt: DateTime
- assignments: Assignment[] (relation)

**Population**
- id: UUID (primary key)
- name: String (unique)
- createdAt: DateTime
- updatedAt: DateTime
- participantPopulations: ParticipantPopulation[] (relation)

**ParticipantPopulation**
- id: UUID (primary key)
- participantId: UUID (foreign key)
- populationId: UUID (foreign key)
- createdAt: DateTime
- participant: Participant (relation)
- population: Population (relation)
- Unique constraint: (participantId, populationId) to prevent duplicate associations

**Participant**
- id: UUID (primary key)
- name: String
- email: String (optional, unique if provided)
- phone: String (optional)
- notes: String (optional)
- dateOfBirth: DateTime (optional)
- dateOfRegistration: DateTime (optional)
- nickname: String (optional)
- createdAt: DateTime
- updatedAt: DateTime
- assignments: Assignment[] (relation)
- addressHistory: ParticipantAddressHistory[] (relation)
- participantPopulations: ParticipantPopulation[] (relation)
- **ageCohort: String (derived field, not stored)** - Calculated from dateOfBirth: "Child" (< 11 years), "Junior Youth" (>= 11 and < 15 years), "Youth" (>= 15 and < 21 years), "Young Adult" (>= 21 and < 30 years), "Adult" (>= 30 years), "Unknown" (null dateOfBirth)

**ParticipantAddressHistory**
- id: UUID (primary key)
- participantId: UUID (foreign key)
- venueId: UUID (foreign key)
- effectiveFrom: DateTime (optional, nullable)
- createdAt: DateTime
- participant: Participant (relation)
- venue: Venue (relation)
- Unique constraint: (participantId, effectiveFrom) to prevent duplicates including null

**Venue**
- id: UUID (primary key)
- name: String
- address: String
- geographicAreaId: UUID (foreign key)
- latitude: Decimal (optional)
- longitude: Decimal (optional)
- venueType: Enum (PUBLIC_BUILDING, PRIVATE_RESIDENCE, optional)
- createdAt: DateTime
- updatedAt: DateTime
- geographicArea: GeographicArea (relation)
- activityVenueHistory: ActivityVenueHistory[] (relation)
- participantAddressHistory: ParticipantAddressHistory[] (relation)

**GeographicArea**
- id: UUID (primary key)
- name: String
- areaType: Enum (NEIGHBOURHOOD, COMMUNITY, CITY, CLUSTER, COUNTY, PROVINCE, STATE, COUNTRY, CONTINENT, HEMISPHERE, WORLD)
- parentGeographicAreaId: UUID (foreign key, optional)
- createdAt: DateTime
- updatedAt: DateTime
- parent: GeographicArea (self-relation, optional)
- children: GeographicArea[] (self-relation)
- venues: Venue[] (relation)

**Activity**
- id: UUID (primary key)
- name: String
- activityTypeId: UUID (foreign key)
- startDate: DateTime
- endDate: DateTime (optional)
- status: Enum (PLANNED, ACTIVE, COMPLETED, CANCELLED)
- additionalParticipantCount: Int (optional, nullable, positive integer if provided)
- notes: String (optional, nullable, max 2000 chars)
- createdAt: DateTime
- updatedAt: DateTime
- activityType: ActivityType (relation)
- assignments: Assignment[] (relation)
- activityVenueHistory: ActivityVenueHistory[] (relation)

**ActivityVenueHistory**
- id: UUID (primary key)
- activityId: UUID (foreign key)
- venueId: UUID (foreign key)
- effectiveFrom: DateTime (optional, nullable)
- createdAt: DateTime
- activity: Activity (relation)
- venue: Venue (relation)
- Unique constraint: (activityId, effectiveFrom) to prevent duplicates including null

**Assignment**
- id: UUID (primary key)
- activityId: UUID (foreign key)
- participantId: UUID (foreign key)
- roleId: UUID (foreign key)
- createdAt: DateTime
- activity: Activity (relation)
- participant: Participant (relation)
- role: Role (relation)
- Unique constraint: (activityId, participantId, roleId)

**AuditLog**
- id: UUID (primary key)
- userId: UUID (foreign key, optional/nullable for pre-authentication events)
- actionType: String
- entityType: String
- entityId: String
- details: JSON
- timestamp: DateTime
- user: User (relation, optional)

### Data Relationships

- ActivityCategory has many ActivityTypes (one-to-many)
- ActivityType belongs to one ActivityCategory (many-to-one)
- ActivityType has many Activities (one-to-many)
- Activity belongs to one ActivityType (many-to-one)
- Activity has many Assignments (one-to-many)
- Activity has many ActivityVenueHistory records (one-to-many)
- Participant has many Assignments (one-to-many)
- Participant has many ParticipantAddressHistory records (one-to-many)
- Participant has many ParticipantPopulation records (one-to-many)
- Population has many ParticipantPopulation records (one-to-many)
- ParticipantPopulation belongs to one Participant and one Population (many-to-one for each)
- Role has many Assignments (one-to-many)
- Assignment belongs to one Activity, one Participant, and one Role (many-to-one for each)
- Venue belongs to one GeographicArea (many-to-one)
- Venue has many ActivityVenueHistory records (one-to-many)
- Venue has many ParticipantAddressHistory records (one-to-many)
- GeographicArea has many Venues (one-to-many)
- GeographicArea has many child GeographicAreas (one-to-many, self-referential)
- GeographicArea belongs to one parent GeographicArea (many-to-one, self-referential, optional)
- ActivityVenueHistory belongs to one Activity and one Venue (many-to-one for each)
- ParticipantAddressHistory belongs to one Participant and one Venue (many-to-one for each)
- User has many AuditLogs (one-to-many)
- User has many UserGeographicAuthorization records (one-to-many)
- UserGeographicAuthorization belongs to one User (many-to-one)
- UserGeographicAuthorization belongs to one GeographicArea (many-to-one)
- UserGeographicAuthorization has one creator User (many-to-one)
- GeographicArea has many UserGeographicAuthorization records (one-to-many)

### Temporal Data and Null EffectiveFrom Handling

**ParticipantAddressHistory and ActivityVenueHistory** support optional/nullable `effectiveFrom` dates with special semantics:

**Null EffectiveFrom for Participant Address History:**
- A null `effectiveFrom` date represents the **oldest/initial home address** for a participant
- Only one address history record per participant can have a null `effectiveFrom`
- When determining "current" address, null `effectiveFrom` is treated as the earliest possible date
- Ordering: null values sort to the end (oldest) when ordering by `effectiveFrom DESC`

**Null EffectiveFrom for Activity Venue History:**
- A null `effectiveFrom` date means the venue association **started with the activity** (uses activity's `startDate`)
- Only one venue history record per activity can have a null `effectiveFrom`
- When determining "current" venue, null `effectiveFrom` is treated as earlier than any dated record, even one dated on or before the activity's `startDate`
- Ordering: null values sort to the end (initial venue) when ordering by `effectiveFrom DESC`

**Implementation Considerations:**

1. **Current Record Determination:**
   - For participants: Current address is the record with the most recent non-null `effectiveFrom`, or the null record if no non-null records exist
   - For activities: Current venue is the record with the most recent non-null `effectiveFrom`, or the null record if no non-null records exist

2. **Filtering and Analytics:**
   - When filtering by geographic area, the system must correctly identify the current venue considering null dates
   - Null `effectiveFrom` for activities should be treated as the activity's `startDate` for temporal queries
   - Null `effectiveFrom` for participants should be treated as the earliest date for temporal queries

3. **Validation:**
   - Database unique constraint on `(participantId, effectiveFrom)` prevents duplicate null values
   - Database unique constraint on `(activityId, effectiveFrom)` prevents duplicate null values
   - Application-level validation provides clear error messages when attempting to create duplicate null records

### Geographic Authorization Architecture

The system implements granular geographic authorization to control user access at the geographic area level:

**Authorization Model:**
- **Allow-listing**: Users can be granted access to specific geographic areas
- **Deny-listing**: Users can be explicitly denied access to specific geographic areas
- **Precedence**: DENY rules take precedence over ALLOW rules
- **Hierarchical Access**: ALLOW rules grant access to the area and all descendants
- **Ancestor Access**: ALLOW rules grant read-only access to all ancestor areas
- **Default Behavior**: Users with no authorization rules have unrestricted access

**Authorization Evaluation Logic:**

```typescript
function evaluateAccess(userId: string, geographicAreaId: string): AccessLevel {
  const rules = getUserAuthorizationRules(userId);
  
  // No rules = unrestricted access
  if (rules.length === 0) {
    return AccessLevel.FULL;
  }
  
  // Check for DENY rules first (including ancestors)
  const ancestors = getAncestors(geographicAreaId);
  for (const rule of rules.filter(r => r.ruleType === 'DENY')) {
    if (rule.geographicAreaId === geographicAreaId || ancestors.includes(rule.geographicAreaId)) {
      return AccessLevel.NONE;
    }
  }
  
  // Check for ALLOW rules
  for (const rule of rules.filter(r => r.ruleType === 'ALLOW')) {
    const descendants = getDescendants(rule.geographicAreaId);
    const ancestors = getAncestors(rule.geographicAreaId);
    
    // Full access to allowed area and descendants
    if (rule.geographicAreaId === geographicAreaId || descendants.includes(geographicAreaId)) {
      return AccessLevel.FULL;
    }
    
    // Read-only access to ancestors
    if (ancestors.includes(geographicAreaId)) {
      return AccessLevel.READ_ONLY;
    }
  }
  
  // No matching rules = no access
  return AccessLevel.NONE;
}
```

**JWT Token Enhancement:**

The JWT token payload is enhanced to include authorized geographic area IDs for efficient authorization checks:

```typescript
interface JWTPayload {
  sub: string;                    // User ID
  email: string;
  systemRole: SystemRole;
  authorizedAreaIds: string[];    // IDs of areas user can access (full access)
  readOnlyAreaIds: string[];      // IDs of ancestor areas (read-only access)
  hasGeographicRestrictions: boolean;  // True if user has any authorization rules
  iat: number;
  exp: number;
}
```

**Token Invalidation Mechanism:**

The system implements a token invalidation mechanism that allows users to revoke all authorization tokens across all devices:

```typescript
// User model includes lastInvalidationTimestamp field
interface User {
  id: string;
  email: string;
  passwordHash: string;
  role: SystemRole;
  lastInvalidationTimestamp: Date | null;  // Null = never invalidated
  // ... other fields
}

// Authentication middleware validates token against invalidation timestamp
async function validateToken(token: string): Promise<User> {
  // Decode and verify JWT signature
  const payload = jwt.verify(token, JWT_SECRET) as JWTPayload;
  
  // Fetch user from database
  const user = await userRepository.findById(payload.sub);
  if (!user) {
    throw new UnauthorizedError('USER_NOT_FOUND');
  }
  
  // Check if token was issued before last invalidation
  if (user.lastInvalidationTimestamp) {
    const tokenIssuedAt = new Date(payload.iat * 1000);  // Convert Unix timestamp to Date
    if (tokenIssuedAt < user.lastInvalidationTimestamp) {
      throw new UnauthorizedError('TOKEN_INVALIDATED');
    }
  }
  
  return user;
}

// Token invalidation service method
async function invalidateAllTokens(userId: string, requestingUserId: string, requestingUserRole: string): Promise<void> {
  // Non-administrators can only invalidate their own tokens
  const targetUserId = (requestingUserRole === 'ADMINISTRATOR') ? userId : requestingUserId;
  
  // Update lastInvalidationTimestamp to current time
  await userRepository.update(targetUserId, {
    lastInvalidationTimestamp: new Date()
  });
  
  // Audit the invalidation event
  await auditService.log({
    userId: requestingUserId,
    actionType: 'TOKEN_INVALIDATION',
    entityType: 'USER',
    entityId: targetUserId,
    details: {
      invalidatedBy: requestingUserId,
      invalidatedFor: targetUserId
    }
  });
}

// Automatic invalidation on password change
async function updateUserPassword(userId: string, newPassword: string): Promise<void> {
  const passwordHash = await bcrypt.hash(newPassword, 10);
  
  await userRepository.update(userId, {
    passwordHash,
    lastInvalidationTimestamp: new Date()  // Automatically invalidate all tokens
  });
}
```

**Design Rationale:**
- **Database-Persisted Timestamp**: Storing lastInvalidationTimestamp in the database ensures invalidation persists across server restarts
- **Null Default**: Null value indicates user has never invalidated tokens, avoiding unnecessary timestamp comparisons for most users
- **iat Comparison**: Comparing JWT's iat (issued-at) timestamp with lastInvalidationTimestamp provides precise control over which tokens are invalidated
- **Automatic Password Invalidation**: Updating lastInvalidationTimestamp on password changes ensures compromised credentials cannot be used even if attacker has existing tokens
- **Administrator Override**: Administrators can invalidate tokens for any user, enabling security response to compromised accounts
- **Self-Service**: Non-administrators can invalidate their own tokens for multi-device logout scenarios
- **Indexed Field**: Database index on lastInvalidationTimestamp ensures fast token validation queries

**Implicit Filtering:**

When no explicit `geographicAreaId` parameter is provided in API requests, the system automatically filters results based on the user's authorized areas:

```typescript
async getParticipants(page?, limit?, geographicAreaId?, search?, userId?) {
  // Determine effective geographic filter
  let effectiveAreaIds: string[] | undefined;
  
  if (geographicAreaId) {
    // Explicit filter provided - validate authorization
    if (!isAuthorized(userId, geographicAreaId)) {
      throw new ForbiddenError('GEOGRAPHIC_AUTHORIZATION_DENIED');
    }
    effectiveAreaIds = [geographicAreaId, ...getDescendants(geographicAreaId)];
  } else {
    // No explicit filter - apply implicit filtering based on authorization
    const authInfo = getUserAuthorizationInfo(userId);
    if (authInfo.hasGeographicRestrictions) {
      effectiveAreaIds = authInfo.authorizedAreaIds;
    }
    // If no restrictions, effectiveAreaIds remains undefined (no filtering)
  }
  
  // Apply geographic filter to query
  return this.participantRepository.findMany({ 
    geographicAreaIds: effectiveAreaIds,
    search,
    page,
    limit
  });
}
```

**Create Operation Validation:**

When users create entities associated with geographic areas, the system validates authorization:

```typescript
async createVenue(data: VenueCreateData, userId: string) {
  // Validate user is authorized to create in this geographic area
  const accessLevel = evaluateAccess(userId, data.geographicAreaId);
  if (accessLevel !== AccessLevel.FULL) {
    throw new ForbiddenError('GEOGRAPHIC_AUTHORIZATION_DENIED');
  }
  
  return this.venueRepository.create(data);
}

async createGeographicArea(data: GeographicAreaCreateData, userId: string) {
  const authInfo = getUserAuthorizationInfo(userId);
  
  // If user has geographic restrictions
  if (authInfo.hasGeographicRestrictions) {
    // Prevent creating top-level areas
    if (!data.parentGeographicAreaId) {
      throw new ForbiddenError('CANNOT_CREATE_TOP_LEVEL_AREA');
    }
    
    // Validate parent is in authorized areas
    const accessLevel = evaluateAccess(userId, data.parentGeographicAreaId);
    if (accessLevel !== AccessLevel.FULL) {
      throw new ForbiddenError('GEOGRAPHIC_AUTHORIZATION_DENIED');
    }
  }
  
  return this.geographicAreaRepository.create(data);
}
```

**Individual Resource Access Authorization:**

When users access individual resources by ID (detail views, updates, deletes), the system validates authorization:

```typescript
async getParticipantById(id: string, userId: string) {
  // Fetch participant with current home venue
  const participant = await this.participantRepository.findById(id);
  if (!participant) {
    throw new NotFoundError('Participant not found');
  }
  
  // Determine current home venue from address history
  const currentAddress = await this.getParticipantCurrentAddress(participant.id);
  if (!currentAddress) {
    // No address history - allow access (participant not yet associated with any area)
    return participant;
  }
  
  // Validate authorization to access the venue's geographic area
  const accessLevel = evaluateAccess(userId, currentAddress.venue.geographicAreaId);
  if (accessLevel === AccessLevel.NONE) {
    throw new ForbiddenError('GEOGRAPHIC_AUTHORIZATION_DENIED');
  }
  
  return participant;
}

async getActivityById(id: string, userId: string) {
  // Fetch activity with current venue
  const activity = await this.activityRepository.findById(id);
  if (!activity) {
    throw new NotFoundError('Activity not found');
  }
  
  // Determine current venue from venue history
  const currentVenue = await this.getActivityCurrentVenue(activity.id);
  if (!currentVenue) {
    // No venue history - allow access (activity not yet associated with any area)
    return activity;
  }
  
  // Validate authorization to access the venue's geographic area
  const accessLevel = evaluateAccess(userId, currentVenue.geographicAreaId);
  if (accessLevel === AccessLevel.NONE) {
    throw new ForbiddenError('GEOGRAPHIC_AUTHORIZATION_DENIED');
  }
  
  return activity;
}

async getVenueById(id: string, userId: string) {
  // Fetch venue
  const venue = await this.venueRepository.findById(id);
  if (!venue) {
    throw new NotFoundError('Venue not found');
  }
  
  // Validate authorization to access the venue's geographic area
  const accessLevel = evaluateAccess(userId, venue.geographicAreaId);
  if (accessLevel === AccessLevel.NONE) {
    throw new ForbiddenError('GEOGRAPHIC_AUTHORIZATION_DENIED');
  }
  
  return venue;
}

async getGeographicAreaById(id: string, userId: string) {
  // Fetch geographic area
  const area = await this.geographicAreaRepository.findById(id);
  if (!area) {
    throw new NotFoundError('Geographic area not found');
  }
  
  // Validate authorization (includes read-only access to ancestors)
  const accessLevel = evaluateAccess(userId, id);
  if (accessLevel === AccessLevel.NONE) {
    throw new ForbiddenError('GEOGRAPHIC_AUTHORIZATION_DENIED');
  }
  
  return area;
}
```

**Update and Delete Authorization:**

All update (PUT) and delete (DELETE) operations follow the same authorization pattern as GET operations - they first validate that the user has access to the resource's geographic area before allowing the operation.

**Nested Resource Authorization:**

Nested resource endpoints (e.g., `/participants/:id/activities`, `/venues/:id/participants`) enforce authorization on the parent resource:

```typescript
async getParticipantActivities(participantId: string, userId: string) {
  // First validate access to the participant
  await this.getParticipantById(participantId, userId);  // Throws 403 if not authorized
  
  // If authorized, return activities
  return this.assignmentRepository.findByParticipant(participantId);
}
```

**Administrator Bypass:**

Users with ADMINISTRATOR role bypass geographic authorization checks for administrative operations, allowing them to manage all resources regardless of geographic restrictions.

**Design Rationale:**
- Storing authorized area IDs in JWT reduces database queries for every request
- Deny-first evaluation provides clear security semantics
- Hierarchical access (descendants + ancestors) aligns with geographic hierarchy model
- Implicit filtering ensures users never see unauthorized data in lists
- Individual resource authorization prevents URL-based bypass attacks
- Read-only ancestor access enables navigation context without granting full access
- Consistent authorization across all access patterns (lists, details, updates, deletes, nested resources)
- Administrator bypass enables system management without geographic restrictions

### Geographic Area Filter Scope Limitation (Bug Fix)

**Issue:** When filtering geographic areas by an explicit `geographicAreaId` parameter, the API was incorrectly including areas outside the selected area's tree structure.

**Problem:** The original implementation would return:
- The selected area ✓
- All descendants of the selected area ✓
- All ancestors of the selected area ✓
- **All descendants of the ancestors** ✗ (siblings and their descendants)

**Example:** When filtering by "Vancouver" (a City), the API would incorrectly return:
- Vancouver, Downtown, Kitsilano ✓
- British Columbia, Canada, North America, World ✓
- **Victoria, James Bay, Ontario, Toronto, USA, Seattle** ✗ (siblings and their descendants)

**Root Cause:** The `getEffectiveGeographicAreaIds()` method was not properly isolating the selected area's tree when combining with ancestors. When authorization filtering was applied, it would include any authorized area, not just those in the selected area's direct lineage.

**Fix:** Updated `getEffectiveGeographicAreaIds()` to ensure that when an explicit filter is provided:
1. Fetch ONLY the selected area and its descendants
2. Filter descendants by authorization (if user has restrictions)
3. Fetch ONLY the direct ancestors of the selected area
4. Filter ancestors by authorization (if user has restrictions)
5. Combine selected + descendants + direct ancestors ONLY

**Corrected Logic:**

```typescript
private async getEffectiveGeographicAreaIds(
    explicitGeographicAreaId: string | undefined,
    authorizedAreaIds: string[],
    hasGeographicRestrictions: boolean
): Promise<string[] | undefined> {
    if (explicitGeographicAreaId) {
        // Validate user has access to this area
        if (hasGeographicRestrictions && !authorizedAreaIds.includes(explicitGeographicAreaId)) {
            throw new Error('GEOGRAPHIC_AUTHORIZATION_DENIED');
        }

        // Get descendants of the explicit area ONLY
        const descendantIds = await this.geographicAreaRepository.findBatchDescendants([explicitGeographicAreaId]);
        
        // Start with selected area + its descendants
        let treeAreaIds = [explicitGeographicAreaId, ...descendantIds];

        // If user has restrictions, filter to only authorized areas within this tree
        if (hasGeographicRestrictions) {
            treeAreaIds = treeAreaIds.filter(id => authorizedAreaIds.includes(id));
        }

        // Return ONLY the selected area and its descendants
        // Ancestors will be added separately in the calling method
        return treeAreaIds;
    }

    // No explicit filter - apply implicit filtering if user has restrictions
    if (hasGeographicRestrictions) {
        return authorizedAreaIds;
    }

    return undefined;
}
```

**Updated Combination Logic:**

```typescript
if (selectedArea) {
    // Get ancestors for navigation context
    const ancestors = await this.geographicAreaRepository.findAncestors(geographicAreaId!);
    
    // Filter ancestors to only authorized ones if user has restrictions
    let ancestorIds = ancestors.map(a => a.id);
    if (hasGeographicRestrictions) {
        ancestorIds = ancestorIds.filter(id => 
            authorizedAreaIds.includes(id) || readOnlyAreaIds.includes(id)
        );
    }

    // Combine: selected area + descendants (from effectiveAreaIds) + direct ancestors ONLY
    allAreaIds = [...new Set([...effectiveAreaIds, ...ancestorIds])];
}
```

**Key Changes:**
- `getEffectiveGeographicAreaIds()` now returns ONLY the selected area and its descendants
- Ancestors are fetched and added separately in the calling methods
- Ancestor filtering is applied independently from descendant filtering
- This ensures we never include siblings or descendants of ancestors

**Impact:** This fix applies to all geographic area list endpoints:
- `GET /api/v1/geographic-areas`
- `GET /api/v1/geographic-areas` (with depth parameter)
- `GET /api/v1/geographic-areas` (with filter[] parameters)
- All paginated variants

### Referential Integrity

- Foreign key constraints enforce referential integrity
- Cascade deletes are NOT used to prevent accidental data loss
- Deletion of referenced entities (ActivityCategory, ActivityType, Role, Population, Venue, GeographicArea) is prevented by checking for existing references
- Deletion of Activities cascades to Assignments and ActivityVenueHistory (business rule: removing an activity removes all assignments and venue history)
- Deletion of Participants cascades to Assignments, ParticipantAddressHistory, and ParticipantPopulation (business rule: removing a participant removes all assignments, address history, and population memberships)
- Circular parent-child relationships in GeographicArea are prevented by validation logic

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Resource Management Properties

**Property 1: Resource creation persistence**
*For any* valid resource (activity category, activity type, role, participant, activity), creating it via POST should result in the resource being retrievable via GET with the same data.
**Validates: Requirements 1.2, 1.9, 2.2, 3.3, 4.3**

**Property 2: Resource update persistence**
*For any* existing resource and valid update data, updating it via PUT should result in the resource reflecting the new data when retrieved via GET.
**Validates: Requirements 1.3, 1.10, 2.3, 3.4, 4.4**

**Property 3: Resource deletion removes resource**
*For any* existing resource without references, deleting it via DELETE should result in the resource no longer being retrievable via GET (404 response).
**Validates: Requirements 1.4, 1.11, 2.4, 3.5, 4.5**

### Validation Properties

**Property 4: Name uniqueness enforcement**
*For any* activity category, activity type, or role, attempting to create a duplicate with the same name should be rejected with a 400 error.
**Validates: Requirements 1.5, 1.12, 2.5**

**Property 5: Required field validation**
*For any* resource creation request missing required fields (name for participants, name/activityTypeId/startDate for activities, etc.), the API should reject it with a 400 error and detailed validation message.
**Validates: Requirements 3.7, 4.6, 5.4**

**Property 6: Email format validation**
*For any* participant creation or update with an email provided that has an invalid format, the API should reject it with a 400 error.
**Validates: Requirements 3.9**

**Property 7: Email uniqueness enforcement**
*For any* participant, attempting to create or update with a duplicate email (when email is provided) should be rejected with a 400 error.
**Validates: Requirements 3.10**

**Property 8: Optional field acceptance**
*For any* participant creation with or without optional email, phone, notes, dateOfBirth, dateOfRegistration, and nickname fields, the API should accept it and persist the provided values.
**Validates: Requirements 3.8**

**Property 8A: Date of birth validation**
*For any* participant creation or update with a dateOfBirth provided that is not in the past, the API should reject it with a 400 error.
**Validates: Requirements 3.11**

**Property 8B: Date of registration validation**
*For any* participant creation or update with a dateOfRegistration provided that is not a valid date, the API should reject it with a 400 error.
**Validates: Requirements 3.12**

**Property 9: Activity date validation**
*For any* finite activity, attempting to create it without an end date should be rejected with a 400 error.
**Validates: Requirements 4.7**

**Property 10: Ongoing activity end date**
*For any* ongoing activity, creating it without an end date should be accepted and the end date should be null.
**Validates: Requirements 4.8**

**Property 11: Default status assignment**
*For any* new activity created without specifying status, the status should default to PLANNED.
**Validates: Requirements 4.9**

**Property 12: Status value validation**
*For any* activity, attempting to set status to a value other than PLANNED, ACTIVE, COMPLETED, or CANCELLED should be rejected with a 400 error.
**Validates: Requirements 4.10**

### Referential Integrity Properties

**Property 13: Referenced entity deletion prevention**
*For any* activity category, activity type, or role that is referenced by existing activity types, activities, or assignments, attempting to delete it should be rejected with a 400 error.
**Validates: Requirements 1.6, 1.15, 2.6**

**Property 14: Assignment reference validation**
*For any* assignment creation with non-existent activity, participant, or role IDs, the API should reject it with a 400 error.
**Validates: Requirements 5.5**

**Property 15: Duplicate assignment prevention**
*For any* existing assignment, attempting to create another assignment with the same activity, participant, and role should be rejected with a 400 error.
**Validates: Requirements 5.6**

**Property 16: Assignment deletion completeness**
*For any* assignment, deleting it should result in the assignment no longer appearing in the activity's participant list.
**Validates: Requirements 5.7**

### Search and Query Properties

**Property 17: Participant search accuracy**
*For any* search query, all returned participants should have names or emails that match the query string (case-insensitive).
**Validates: Requirements 3.6**

**Property 18: Participant retrieval by ID**
*For any* existing participant, retrieving it by ID should return the correct participant data.
**Validates: Requirements 3.2**

**Property 18A: Participant activities retrieval**
*For any* existing participant, retrieving their activities should return all assignments with complete activity and role details.
**Validates: Requirements 3.18**

**Property 18B: Participant population associations inclusion**
*For any* participant list endpoint (GET /api/v1/participants, GET /api/v1/venues/:id/participants, GET /api/v1/activities/:id/participants), each participant object in the response should include a populations array containing all population objects (with id and name fields) the participant belongs to, fetched in a single optimized query without N+1 problems.
**Validates: Requirements 29.1, 29.2, 29.3, 29.4, 29.5, 29.6, 29.7, 29.8, 29.9, 29.10, 29.14**

**Property 19: Activity retrieval by ID**
*For any* existing activity, retrieving it by ID should return the correct activity data including related activity type.
**Validates: Requirements 4.2**

**Property 19A: Activity type filter accuracy**
*For any* activity type filter with one or more activity type IDs, all returned activities should have an activity type ID matching at least one of the specified IDs.
**Validates: Requirements 4.21, 4.22**

**Property 19B: Activity category filter accuracy**
*For any* activity category filter with one or more activity category IDs, all returned activities should belong to an activity type whose category ID matches at least one of the specified IDs.
**Validates: Requirements 4.23, 4.24**

**Property 19C: Activity status filter accuracy**
*For any* status filter with one or more status values, all returned activities should have a status matching at least one of the specified values.
**Validates: Requirements 4.25, 4.26**

**Property 19D: Activity population filter accuracy**
*For any* population filter with one or more population IDs, all returned activities should have at least one participant who belongs to at least one of the specified populations.
**Validates: Requirements 4.27, 4.28**

**Property 19E: Activity start date filter accuracy**
*For any* startDate filter, all returned activities should have a startDate greater than or equal to the specified date.
**Validates: Requirements 4.29, 4.30**

**Property 19F: Activity end date filter accuracy**
*For any* endDate filter, all returned activities should have an endDate less than or equal to the specified date or have a null endDate (ongoing activities).
**Validates: Requirements 4.31, 4.32**

**Property 19G: Activity multi-dimensional filter AND logic**
*For any* combination of activity filters (e.g., activityTypeIds AND status AND populationIds), all returned activities should satisfy all specified filter conditions.
**Validates: Requirements 4.33**

**Property 19H: Activity within-dimension OR logic**
*For any* filter dimension with multiple values (e.g., status=[ACTIVE, PLANNED]), all returned activities should match at least one value within that dimension.
**Validates: Requirements 4.34**

**Property 19I: Activity filter array parameter normalization**
*For any* activity filter request with array parameters provided as single values, multiple parameters, or comma-separated values, the API should correctly parse them into arrays and apply the filters.
**Validates: Requirements 4.35, 4.36, 4.37, 4.38**

### Analytics Properties

**Property 20: Activities at start of date range counting**
*For any* date range, engagement metrics should correctly count activities that existed (were created and not yet completed or cancelled) at the start of the date range.
**Validates: Requirements 6.2**

**Property 21: Activities at end of date range counting**
*For any* date range, engagement metrics should correctly count activities that existed (were created and not yet completed or cancelled) at the end of the date range.
**Validates: Requirements 6.3**

**Property 22: Activities started within range counting**
*For any* date range, engagement metrics should correctly count activities whose start date falls within the date range.
**Validates: Requirements 6.4**

**Property 23: Activities completed within range counting**
*For any* date range, engagement metrics should correctly count activities whose status changed to COMPLETED within the date range.
**Validates: Requirements 6.5**

**Property 24: Activities cancelled within range counting**
*For any* date range, engagement metrics should correctly count activities whose status changed to CANCELLED within the date range.
**Validates: Requirements 6.6**

**Property 25: Participants at start of date range counting**
*For any* date range, engagement metrics should correctly count unique participants who were assigned to at least one activity at the start of the date range.
**Validates: Requirements 6.7**

**Property 26: Participants at end of date range counting**
*For any* date range, engagement metrics should correctly count unique participants who were assigned to at least one activity at the end of the date range.
**Validates: Requirements 6.8**

**Property 27: Aggregate activity counts**
*For any* engagement metrics request, activity counts should be provided in aggregate across all activity categories and types.
**Validates: Requirements 6.9**

**Property 27A: Activity counts by category breakdown**
*For any* engagement metrics request, activity counts should be broken down by activity category.
**Validates: Requirements 6.10**

**Property 28: Activity counts by type breakdown**
*For any* engagement metrics request, activity counts should be broken down by activity type.
**Validates: Requirements 6.11**

**Property 29: Aggregate participant counts**
*For any* engagement metrics request, participant counts should be provided in aggregate across all activity categories and types.
**Validates: Requirements 6.12**

**Property 29A: Participant counts by category breakdown**
*For any* engagement metrics request, participant counts should be broken down by activity category.
**Validates: Requirements 6.13**

**Property 30: Participant counts by type breakdown**
*For any* engagement metrics request, participant counts should be broken down by activity type.
**Validates: Requirements 6.14**

**Property 30A: Participation at start of date range counting**
*For any* date range, engagement metrics should correctly count total participation (non-unique participant-activity associations) at the start of the date range.
**Validates: Requirements 6.8a**

**Property 30B: Participation at end of date range counting**
*For any* date range, engagement metrics should correctly count total participation (non-unique participant-activity associations) at the end of the date range.
**Validates: Requirements 6.8b**

**Property 30C: Aggregate participation counts**
*For any* engagement metrics request, participation counts (non-unique) should be provided in aggregate across all activity categories and types.
**Validates: Requirements 6.14a**

**Property 30D: Participation counts by category breakdown**
*For any* engagement metrics request, participation counts (non-unique) should be broken down by activity category.
**Validates: Requirements 6.14b**

**Property 30E: Participation counts by type breakdown**
*For any* engagement metrics request, participation counts (non-unique) should be broken down by activity type.
**Validates: Requirements 6.14c**

**Property 30F: Population filter participant count scoping**
*For any* engagement metrics request with a population filter, participant counts should be calculated based only on participants who belong to at least one of the specified populations.
**Validates: Requirements 6.19d**

**Property 30G: Population filter participation count scoping**
*For any* engagement metrics request with a population filter, participation counts should be calculated based only on participant-activity associations where the participant belongs to at least one of the specified populations.
**Validates: Requirements 6.19e**

**Property 30H: Population filter partial activity participant counting**
*For any* activity with multiple participants where only some belong to at least one of the specified populations, engagement metrics with a populationIds filter should count only the participants who belong to at least one of the specified populations (e.g., 3 out of 5 participants results in a count of 3, not 5).
**Validates: Requirements 6.29**

**Property 31: Multi-dimensional grouping support**
*For any* engagement metrics request with multiple grouping dimensions, the response should organize metrics hierarchically by the specified dimensions in order.
**Validates: Requirements 6.15, 6.33**

**Property 31A: Engagement metrics activity category filter**
*For any* engagement metrics request with an activityCategoryIds filter, only activities belonging to at least one of the specified activity categories should be included (OR logic within dimension).
**Validates: Requirements 6.16, 6.17**

**Property 31B: Engagement metrics activity type filter**
*For any* engagement metrics request with an activityTypeIds filter, only activities of at least one of the specified activity types should be included (OR logic within dimension).
**Validates: Requirements 6.18, 6.19**

**Property 31C: Engagement metrics geographic area filter**
*For any* engagement metrics request with a geographicAreaIds filter, only activities and participants associated with venues in at least one of the specified geographic areas or their descendants should be included (OR logic within dimension).
**Validates: Requirements 6.20, 6.21**

**Property 31D: Engagement metrics venue filter**
*For any* engagement metrics request with a venueIds filter, only activities at at least one of the specified venues should be included (OR logic within dimension).
**Validates: Requirements 6.22, 6.23**

**Property 31E: Engagement metrics population filter participant inclusion**
*For any* engagement metrics request with a populationIds filter, only participants who belong to at least one of the specified populations should be included (OR logic within dimension).
**Validates: Requirements 6.24, 6.25**

**Property 31F: Engagement metrics population filter activity inclusion**
*For any* engagement metrics request with a populationIds filter, only activities that have at least one participant belonging to at least one of the specified populations should be included.
**Validates: Requirements 6.26**

**Property 31G: Engagement metrics population filter participant count scoping**
*For any* engagement metrics request with a populationIds filter, participant counts should be calculated based only on participants who belong to at least one of the specified populations.
**Validates: Requirements 6.27**

**Property 31H: Engagement metrics population filter participation count scoping**
*For any* engagement metrics request with a populationIds filter, participation counts should be calculated based only on participant-activity associations where the participant belongs to at least one of the specified populations.
**Validates: Requirements 6.28**

**Property 32: Engagement metrics multi-dimensional filter AND logic**
*For any* engagement metrics request with multiple filter dimensions (e.g., activityCategoryIds AND venueIds AND populationIds), all filters should be applied using AND logic across dimensions.
**Validates: Requirements 6.31**

**Property 33: Engagement metrics within-dimension OR logic**
*For any* engagement metrics request with multiple values within a single filter dimension (e.g., venueIds=[A, B]), the API should apply OR logic within that dimension (venue IN (A, B)).
**Validates: Requirements 6.32**

**Property 34: Date range filter**
*For any* engagement metrics request with a date range filter, only activities and participants within the specified date range should be included.
**Validates: Requirements 6.30**

**Property 35: All-time metrics without date range**
*For any* engagement metrics request without a date range, metrics should be calculated for all time.
**Validates: Requirements 6.34**

**Property 36: Role distribution calculation**
*For any* engagement metrics request, the response should include role distribution across all activities within the filtered and grouped results.
**Validates: Requirements 6.35**

**Property 37: Engagement metrics array parameter normalization**
*For any* engagement metrics request with array parameters (activityCategoryIds, activityTypeIds, geographicAreaIds, venueIds, populationIds), the API should correctly parse single values, multiple parameters, and comma-separated values into arrays.
**Validates: Requirements 6.40, 6.41, 6.42, 6.43**

**Property 38: Date grouping granularity**
*For any* engagement metrics request with date grouping, the system should support weekly, monthly, quarterly, and yearly granularity.
**Validates: Requirements 6.15**

**Property 39: Time period grouping**
*For any* time period parameter (DAY, WEEK, MONTH, YEAR), growth metrics should correctly group data into the specified periods.
**Validates: Requirements 7.2**

**Property 40: Unique participant counting per period**
*For any* time period, growth metrics should count unique participants who were engaged in activities during that period (snapshot, not cumulative).
**Validates: Requirements 7.4**

**Property 41: Unique activity counting per period**
*For any* time period, growth metrics should count unique activities that were active during that period (snapshot, not cumulative).
**Validates: Requirements 7.5**

**Property 42A: Total participation counting per period**
*For any* time period, growth metrics should count total participation (non-unique participant-activity associations) during that period (snapshot, not cumulative).
**Validates: Requirements 7.5a**

**Property 43: Chronological ordering**
*For any* growth metrics response, time-series data should be ordered from earliest to latest period.
**Validates: Requirements 7.6**

**Property 44: Percentage change calculation**
*For any* two consecutive time periods, the percentage change for participants, activities, and participation should be calculated as ((current - previous) / previous) * 100.
**Validates: Requirements 7.7**

**Property 45: Optional grouping by activity type**
*For any* growth metrics request with groupBy='type', the response should include separate time-series data for each activity type showing unique participants, unique activities, and total participation per period.
**Validates: Requirements 7.10, 7.11**

**Property 46: Optional grouping by activity category**
*For any* growth metrics request with groupBy='category', the response should include separate time-series data for each activity category showing unique participants, unique activities, and total participation per period.
**Validates: Requirements 7.12**

**Property 47: Aggregate growth without grouping**
*For any* growth metrics request without a groupBy parameter, the response should include aggregate time-series data for unique participants, unique activities, and total participation across all activity types and categories.
**Validates: Requirements 7.13**

**Property 47_participation: Time-series participation data inclusion**
*For any* growth metrics response, each time period should include unique participant counts, unique activity counts, and total participation counts.
**Validates: Requirements 7.14a**

**Property 47G: Growth metrics activity category filter**
*For any* growth metrics request with an activityCategoryIds filter, only activities belonging to at least one of the specified activity categories should be included (OR logic within dimension).
**Validates: Requirements 7.8, 7.9**

**Property 47H: Growth metrics activity type filter**
*For any* growth metrics request with an activityTypeIds filter, only activities of at least one of the specified activity types should be included (OR logic within dimension).
**Validates: Requirements 7.10, 7.11**

**Property 47I: Growth metrics geographic area filter**
*For any* growth metrics request with a geographicAreaIds filter, only activities and participants associated with venues in at least one of the specified geographic areas or their descendants should be included (OR logic within dimension).
**Validates: Requirements 7.12, 7.13**

**Property 47J: Growth metrics venue filter**
*For any* growth metrics request with a venueIds filter, only activities at at least one of the specified venues should be included (OR logic within dimension).
**Validates: Requirements 7.14, 7.15**

**Property 47K: Growth metrics population filter participant inclusion**
*For any* growth metrics request with a populationIds filter, only participants who belong to at least one of the specified populations should be included (OR logic within dimension).
**Validates: Requirements 7.16, 7.17**

**Property 47L: Growth metrics population filter activity inclusion**
*For any* growth metrics request with a populationIds filter, only activities that have at least one participant belonging to at least one of the specified populations should be included.
**Validates: Requirements 7.18**

**Property 47M: Growth metrics population filter participant count scoping**
*For any* growth metrics request with a populationIds filter, unique participant counts should be calculated based only on participants who belong to at least one of the specified populations.
**Validates: Requirements 7.19**

**Property 47N: Growth metrics population filter participation count scoping**
*For any* growth metrics request with a populationIds filter, total participation counts should be calculated based only on participant-activity associations where the participant belongs to at least one of the specified populations.
**Validates: Requirements 7.20**

**Property 47O: Growth metrics population filter partial activity participant counting**
*For any* activity with multiple participants where only some belong to at least one of the specified populations, growth metrics with a populationIds filter should count only the participants who belong to at least one of the specified populations in each time period (e.g., 3 out of 5 participants results in a count of 3, not 5).
**Validates: Requirements 7.21**

**Property 47P: Growth metrics multi-dimensional filter AND logic**
*For any* growth metrics request with multiple filter dimensions (e.g., activityCategoryIds AND venueIds AND populationIds), all filters should be applied using AND logic across dimensions.
**Validates: Requirements 7.22**

**Property 47Q: Growth metrics within-dimension OR logic**
*For any* growth metrics request with multiple values within a single filter dimension (e.g., venueIds=[A, B]), the API should apply OR logic within that dimension (venue IN (A, B)).
**Validates: Requirements 7.23**

**Property 47R: Growth metrics array parameter normalization**
*For any* growth metrics request with array parameters (activityCategoryIds, activityTypeIds, geographicAreaIds, venueIds, populationIds), the API should correctly parse single values, multiple parameters, and comma-separated values into arrays.
**Validates: Requirements 7.30, 7.31, 7.32, 7.33**

### Activity Lifecycle Events Properties

**Property 47A: Lifecycle started count accuracy**
*For any* activity, if it started within the specified time period, it should be counted exactly once in the "started" series for its corresponding group (category or type).
**Validates: Requirements 6A.6, 6A.8**

**Property 47B: Lifecycle completed count accuracy**
*For any* activity, if it completed within the specified time period and has status COMPLETED, it should be counted exactly once in the "completed" series for its corresponding group (category or type).
**Validates: Requirements 6A.7, 6A.8**

**Property 47C: Lifecycle cancelled exclusion**
*For any* cancelled activity, it should not be counted in either the "started" or "completed" series, regardless of its dates.
**Validates: Requirements 6A.8**

**Property 47D: Lifecycle filter combination**
*For any* combination of filters (geographicAreaIds, activityTypeIds, venueIds), only activities matching all applied filters should be included in the lifecycle event counts.
**Validates: Requirements 6A.9, 6A.10, 6A.11, 6A.12, 6A.13, 6A.14, 6A.15**

**Property 47E: Lifecycle grouping accuracy**
*For any* groupBy parameter ('category' or 'type'), the results should be grouped by the specified dimension with accurate group names.
**Validates: Requirements 6A.4, 6A.5**

**Property 47F: Lifecycle result sorting**
*For any* lifecycle events response, the results should be sorted alphabetically by groupName.
**Validates: Requirements 6A.17**

### Data Persistence Properties

**Property 48: Immediate persistence**
*For any* create or update operation, the data should be immediately retrievable in subsequent GET requests.
**Validates: Requirements 8.2**

**Property 49: Transaction atomicity**
*For any* batch operation affecting multiple tables, either all operations should succeed or all should fail (no partial updates).
**Validates: Requirements 8.3**

**Property 50: Foreign key constraint enforcement**
*For any* operation attempting to create invalid foreign key references, the database should reject it with an error.
**Validates: Requirements 8.4**

**Property 51: Database error handling**
*For any* database operation failure, the API should return an appropriate error response with a descriptive message.
**Validates: Requirements 8.5**

### Flexible Filtering and Attribute Selection Properties

**Property 234: High-cardinality field partial matching**
*For any* high-cardinality text field filter (name, email, phone, address, nickname), all returned entities should contain the filter text anywhere within the field value (case-insensitive).
**Validates: Requirements 28.7, 28.27, 28.28, 28.29, 28.30, 28.35, 28.36, 28.40, 28.48**

**Property 235: Low-cardinality field exact matching**
*For any* low-cardinality enumerated field filter (activityType, activityCategory, role, population, areaType, venueType, status), all returned entities should have field values exactly matching at least one of the specified values.
**Validates: Requirements 28.8, 28.37, 28.43, 28.44, 28.49**

**Property 236: Multiple filter AND logic**
*For any* combination of filter parameters, all returned entities should satisfy all specified filter conditions (AND logic across different filters).
**Validates: Requirements 28.11, 28.34, 28.39, 28.47, 28.51**

**Property 237: Attribute selection field limiting**
*For any* fields parameter specifying a subset of entity attributes, the response should contain only the specified attributes for each entity.
**Validates: Requirements 28.16, 28.23, 28.24, 28.25, 28.26**

**Property 238: Nested relation field inclusion**
*For any* fields parameter using dot notation (e.g., "activityType.name"), the response should include the nested relation data with only the specified nested fields.
**Validates: Requirements 28.20, 28.21**

**Property 239: Invalid field name rejection**
*For any* fields parameter containing invalid field names, the API should return 400 Bad Request with a validation error listing the invalid field names.
**Validates: Requirements 28.18, 28.19**

**Property 240: Default full entity response**
*For any* list query without a fields parameter, the API should return all attributes for each entity (backward compatible behavior).
**Validates: Requirements 28.17, 28.61**

**Property 241: Legacy and new filter combination**
*For any* combination of legacy filter parameters (geographicAreaId, activityTypeIds, search) and new filter[fieldName] parameters, the API should apply all filters using AND logic.
**Validates: Requirements 28.12, 28.13, 28.60**

**Property 242: Filtered total count accuracy**
*For any* combination of filters (geographic authorization + legacy filters + flexible filters), the total count in pagination metadata should reflect the count of entities matching all applied filters.
**Validates: Requirements 28.58**

**Property 243: Participant email filter example**
*For any* request GET /api/v1/participants?filter[email]=@gmail.com&fields=id,email, the response should contain only participants with "@gmail.com" in their email, returning only id and email fields.
**Validates: Requirements 28.63**

**Property 244: Venue multi-filter example**
*For any* request GET /api/v1/venues?filter[name]=community&filter[venueType]=PUBLIC_BUILDING&fields=id,name, the response should contain only public building venues with "community" in their name, returning only id and name fields.
**Validates: Requirements 28.64**

**Property 245: Activity nested field example**
*For any* request GET /api/v1/activities?filter[name]=study&filter[status]=ACTIVE,PLANNED&fields=id,name,activityType.name, the response should contain only active or planned activities with "study" in their name, returning id, name, and the nested activity type name.
**Validates: Requirements 28.65**

**Property 246: Geographic area type filter example**
*For any* request GET /api/v1/geographic-areas?filter[areaType]=CITY&fields=id,name,areaType,childCount, the response should contain only city-type geographic areas, returning id, name, areaType, and childCount fields.
**Validates: Requirements 28.66**

### Synchronization Properties

**Property 52: Batch sync atomicity**
*For any* batch of sync operations, either all operations should succeed or all should fail within a single transaction.
**Validates: Requirements 9.2**

**Property 53: Local to server ID mapping**
*For any* sync operation creating a new entity with a local ID, the response should include a mapping from the local ID to the generated server ID.
**Validates: Requirements 9.3**

**Property 54: Operation status reporting**
*For any* batch sync request, the response should include success or failure status for each individual operation.
**Validates: Requirements 9.4**

**Property 55: Last-write-wins conflict resolution**
*For any* conflicting sync operations on the same entity, the operation with the latest timestamp should be applied.
**Validates: Requirements 9.5**

**Property 56: Conflict information reporting**
*For any* sync conflict, the response should include conflict details identifying the conflicting entity and timestamps.
**Validates: Requirements 9.6**

**Property 57: Sync operation type support**
*For any* sync batch, the API should correctly process CREATE, UPDATE, and DELETE operation types.
**Validates: Requirements 9.7**

### Authentication Properties

**Property 58: Invalid credential rejection**
*For any* login attempt with incorrect email or password, the API should reject it with a 401 error.
**Validates: Requirements 10.5**

**Property 59: Token generation on authentication**
*For any* successful login, the API should return both a JWT access token and a refresh token.
**Validates: Requirements 10.6**

**Property 60: Password hashing**
*For any* user, the password should never be stored in plain text; only the bcrypt hash should be stored.
**Validates: Requirements 10.7**

**Property 61: Access token expiration**
*For any* access token older than 15 minutes, the API should reject it with a 401 error.
**Validates: Requirements 10.8**

**Property 62: Refresh token expiration**
*For any* refresh token older than 7 days, the API should reject it with a 401 error.
**Validates: Requirements 10.9**

**Property 62A: Root administrator environment variable extraction**
*For any* system startup, the root administrator username should be extracted from the SRP_ROOT_ADMIN_EMAIL environment variable.
**Validates: Requirements 10.10**

**Property 62B: Root administrator password extraction**
*For any* system startup, the root administrator password should be extracted from the SRP_ROOT_ADMIN_PASSWORD environment variable.
**Validates: Requirements 10.11**

**Property 62C: Root administrator database seeding**
*For any* database seed operation, a user record should be created with the email from SRP_ROOT_ADMIN_EMAIL and hashed password from SRP_ROOT_ADMIN_PASSWORD.
**Validates: Requirements 10.12, 10.13**

**Property 62D: Root administrator password hashing**
*For any* root administrator user creation during seeding, the password should be hashed using bcrypt before storage.
**Validates: Requirements 10.13**

**Property 62E: Root administrator role assignment**
*For any* root administrator user created during seeding, the user should be assigned the ADMINISTRATOR system role.
**Validates: Requirements 10.14**

### Authorization Properties

**Property 63: Protected endpoint authentication requirement**
*For any* protected endpoint request without a valid JWT token, the API should return 401 Unauthorized.
**Validates: Requirements 11.1**

**Property 64: Administrator full access**
*For any* operation, users with ADMINISTRATOR role should be able to perform it successfully.
**Validates: Requirements 11.3**

**Property 65: Editor write access**
*For any* create, update, or delete operation on activities, participants, or configurations, users with EDITOR role should be able to perform it successfully.
**Validates: Requirements 11.4**

**Property 66: Read-only user restrictions**
*For any* create, update, or delete operation, users with READ_ONLY role should receive a 403 Forbidden error.
**Validates: Requirements 11.5**

**Property 67: Unauthorized action rejection**
*For any* operation that a user's role doesn't permit, the API should return 403 Forbidden.
**Validates: Requirements 11.6**

**Property 68: Permission validation enforcement**
*For any* protected operation, the API should validate user permissions before executing the operation.
**Validates: Requirements 11.7**

### User Management Properties

**Property 68a: User list retrieval**
*For any* GET /api/v1/users request from an administrator, the API should return all users with displayName, email, and role fields without password hashes.
**Validates: Requirements 11A.1, 11A.17, 11A.18**

**Property 68b: User creation validation**
*For any* POST /api/v1/users request with valid displayName, email, password (minimum 8 characters), and role, the API should create a new user with hashed password.
**Validates: Requirements 11A.2, 11A.6, 11A.7, 11A.8, 11A.9, 11A.10**

**Property 68b_auth: User creation with authorization rules**
*For any* POST /api/v1/users request with valid user data and an array of authorization rules, the API should create the user and all authorization rules in a single atomic transaction.
**Validates: Requirements 11A.11, 11A.12**

**Property 68c: User email uniqueness**
*For any* attempt to create or update a user with an email that already exists for a different user, the API should return a DUPLICATE_EMAIL error.
**Validates: Requirements 11A.7, 11A.16**

**Property 68d: User update flexibility**
*For any* PUT /api/v1/users/:id request, the API should allow updating displayName, email, password, and role independently, with password being optional.
**Validates: Requirements 11A.13, 11A.14, 11A.15**

**Property 68e: User management administrator restriction**
*For any* user management endpoint request from a non-administrator, the API should return 403 Forbidden.
**Validates: Requirements 11A.4, 11A.5**

**Property 68f: Password hash exclusion**
*For any* user object returned by the API, the password hash field should not be included in the response.
**Validates: Requirements 11A.18**

**Property 68g: Display name optional acceptance**
*For any* POST /api/v1/users request with or without a displayName, the API should accept it and persist the provided value (or null if not provided).
**Validates: Requirements 11A.6a**

**Property 68h: User deletion with cascade**
*For any* DELETE /api/v1/users/:id request, the API should delete the user and all associated geographic authorization rules in a single atomic transaction.
**Validates: Requirements 11A.3a, 11A.3b**

**Property 68i: Last administrator deletion prevention**
*For any* DELETE /api/v1/users/:id request where the user is the last administrator in the system, the API should reject the deletion with a 400 error.
**Validates: Requirements 11A.3c**

### Audit Logging Properties

**Property 69: Authentication event logging**
*For any* login, logout, or token refresh event, an audit log entry should be created.
**Validates: Requirements 12.1**

**Property 70: Role change logging**
*For any* user role modification, an audit log entry should be created.
**Validates: Requirements 12.2**

**Property 71: Entity modification logging**
*For any* create, update, or delete operation on entities, an audit log entry should be created.
**Validates: Requirements 12.3**

**Property 72: Audit log completeness**
*For any* audit log entry, it should contain action type, entity type, entity ID, and timestamp, with user ID included when available (nullable for pre-authentication events).
**Validates: Requirements 12.4, 12.4a, 12.4b**

**Property 73: Audit log detail format**
*For any* audit log entry, additional details should be stored as valid JSON.
**Validates: Requirements 12.5**

**Property 74: Audit log access restriction**
*For any* request to access audit logs, only users with ADMINISTRATOR role should be able to retrieve them.
**Validates: Requirements 12.6**

### Error Handling Properties

**Property 75: Consistent error format**
*For any* error response, it should include code, message, and details fields in a consistent structure.
**Validates: Requirements 13.1**

**Property 76: Validation error status code**
*For any* request with invalid input data, the API should return 400 Bad Request.
**Validates: Requirements 13.2**

**Property 77: Authentication error status code**
*For any* request with missing or invalid authentication, the API should return 401 Unauthorized.
**Validates: Requirements 13.3**

**Property 78: Authorization error status code**
*For any* request with insufficient permissions, the API should return 403 Forbidden.
**Validates: Requirements 13.4**

**Property 79: Not found error status code**
*For any* request for a non-existent resource, the API should return 404 Not Found.
**Validates: Requirements 13.5**

**Property 80: Internal error status code**
*For any* unexpected server error, the API should return 500 Internal Server Error.
**Validates: Requirements 13.6**

**Property 81: Error logging with stack traces**
*For any* error, the API should log it with a stack trace for debugging purposes.
**Validates: Requirements 13.7**

### Documentation Properties

**Property 82: OpenAPI specification completeness**
*For any* API endpoint, it should be documented in the OpenAPI specification with request and response schemas.
**Validates: Requirements 14.3**

**Property 83: Example documentation**
*For any* API endpoint, the OpenAPI specification should include example requests and responses.
**Validates: Requirements 14.4**

**Property 84: Error response documentation**
*For any* API endpoint, all possible error responses should be documented in the OpenAPI specification.
**Validates: Requirements 14.5**

### Input Validation Properties

**Property 85: Request body validation**
*For any* request with a body, the API should validate it against the defined Zod schema and reject invalid data with 400.
**Validates: Requirements 15.1**

**Property 86: Parameter validation**
*For any* request with query or path parameters, the API should validate them and reject invalid values with 400.
**Validates: Requirements 15.2**

**Property 87: Detailed validation errors**
*For any* validation failure, the error response should include specific details about which fields failed validation and why.
**Validates: Requirements 15.3**

**Property 88: Input sanitization**
*For any* user input, the API should sanitize it to prevent SQL injection, XSS, and other injection attacks.
**Validates: Requirements 15.5**

### Venue Management Properties

**Property 89: Venue creation with geographic area**
*For any* valid venue with name, address, and existing geographic area ID, creating it via POST should result in the venue being retrievable with the correct geographic area association.
**Validates: Requirements 5A.3, 5A.7, 5A.8**

**Property 90: Venue geographic area validation**
*For any* venue creation or update with a non-existent geographic area ID, the API should reject it with a 400 error.
**Validates: Requirements 5A.8**

**Property 91: Venue optional fields**
*For any* venue creation with or without optional latitude, longitude, and venue type fields, the API should accept it and persist the provided values.
**Validates: Requirements 5A.9**

**Property 92: Venue deletion prevention**
*For any* venue referenced by activities or participants, attempting to delete it should be rejected with a 400 error explaining which entities reference it.
**Validates: Requirements 5A.10, 5A.11**

**Property 93: Venue search accuracy**
*For any* search query, all returned venues should have names or addresses that match the query string (case-insensitive).
**Validates: Requirements 5A.6**

**Property 94: Venue activities retrieval**
*For any* venue, retrieving its activities should return all activities currently or historically associated with that venue.
**Validates: Requirements 5A.12**

**Property 95: Venue participants retrieval**
*For any* venue, retrieving its participants should return only participants whose most recent address history record is at this venue (current residents only, not historical).
**Validates: Requirements 5A.13, 5A.14**

### Geographic Area Management Properties

**Property 96: Geographic area creation**
*For any* valid geographic area with name and area type, creating it via POST should result in the geographic area being retrievable.
**Validates: Requirements 5B.3, 5B.6**

**Property 97: Geographic area parent validation**
*For any* geographic area creation with a non-existent parent geographic area ID, the API should reject it with a 400 error.
**Validates: Requirements 5B.8**

**Property 98: Circular relationship prevention**
*For any* geographic area, attempting to set its parent to itself or to one of its descendants should be rejected with a 400 error.
**Validates: Requirements 5B.9**

**Property 99: Geographic area type validation**
*For any* geographic area, the area type should be one of: NEIGHBOURHOOD, COMMUNITY, CITY, CLUSTER, COUNTY, PROVINCE, STATE, COUNTRY, CONTINENT, HEMISPHERE, or WORLD.
**Validates: Requirements 5B.10**

**Property 100: Geographic area deletion prevention**
*For any* geographic area referenced by venues or child geographic areas, attempting to delete it should be rejected with a 400 error.
**Validates: Requirements 5B.11**

**Property 101: Geographic area children retrieval**
*For any* geographic area, retrieving its children should return all geographic areas that have it as their parent.
**Validates: Requirements 5B.12**

**Property 102: Geographic area ancestors retrieval**
*For any* geographic area, retrieving its ancestors should return the complete hierarchy path from the area to the root, ordered from child to root.
**Validates: Requirements 5B.13**

**Property 103: Geographic area venues retrieval**
*For any* geographic area, retrieving its venues should return all venues in that geographic area and all descendant areas (recursive aggregation).
**Validates: Requirements 5B.14**

**Property 104: Geographic area statistics calculation**
*For any* geographic area, the statistics should include activity and participant counts for the area and all its descendants.
**Validates: Requirements 5B.15**

### Participant Address History Properties

**Property 105: Address history creation on venue update**
*For any* participant whose home venue is updated, a new ParticipantAddressHistory record should be created with the new venue and current timestamp as effectiveFrom.
**Validates: Requirements 3.11**

**Property 106: Address history retrieval**
*For any* participant, retrieving their address history should return all ParticipantAddressHistory records ordered by effectiveFrom descending (most recent first).
**Validates: Requirements 3.12**

**Property 107: Current address identification**
*For any* participant with address history, the current address should be the record with the most recent non-null effectiveFrom date, or the record with null effectiveFrom if no non-null records exist.
**Validates: Requirements 3.11**

**Property 108: Address history duplicate prevention**
*For any* participant, attempting to create an address history record with the same effectiveFrom date (including null) as an existing record should be rejected with a 400 error.
**Validates: Requirements 3.20**

**Property 108A: Address history null effectiveFrom uniqueness**
*For any* participant, attempting to create a second address history record with a null effectiveFrom date when one already exists should be rejected with a 400 error.
**Validates: Requirements 3.18, 3.19**

**Property 108B: Address history null effectiveFrom interpretation**
*For any* participant address history record with a null effectiveFrom date, the system should treat it as the oldest home address for that participant.
**Validates: Requirements 3.18**

### Activity Venue Association Properties

**Property 109: Activity venue association creation**
*For any* activity and valid venue ID, associating the venue via POST should result in an ActivityVenueHistory record being created with the current timestamp as effectiveFrom.
**Validates: Requirements 4.11, 4.13**

**Property 110: Activity venue history retrieval**
*For any* activity, retrieving its venues should return all ActivityVenueHistory records ordered by effectiveFrom descending (most recent first).
**Validates: Requirements 4.12, 4.15**

**Property 111: Current venue identification**
*For any* activity with venue history, the current venue should be the record with the most recent non-null effectiveFrom date, or the record with null effectiveFrom if no non-null records exist.
**Validates: Requirements 4.11**

**Property 112: Activity venue duplicate prevention**
*For any* activity, attempting to create a venue association with the same effectiveFrom date (including null) as an existing record should be rejected with a 400 error.
**Validates: Requirements 4.19**

**Property 112A: Activity venue null effectiveFrom uniqueness**
*For any* activity, attempting to create a second venue association with a null effectiveFrom date when one already exists should be rejected with a 400 error.
**Validates: Requirements 4.17, 4.18**

**Property 112B: Activity venue null effectiveFrom interpretation**
*For any* activity venue association with a null effectiveFrom date, the system should treat the venue association start date as the same as the activity start date.
**Validates: Requirements 4.17**

### Geographic Analytics Properties

**Property 113: Geographic area filtering for engagement**
*For any* engagement metrics request with a geographic area filter, only activities and participants associated with venues in that geographic area or its descendants should be included.
**Validates: Requirements 6.21**

**Property 114: Geographic breakdown calculation**
*For any* geographic breakdown request with a parent geographic area ID, the API should return metrics for all immediate children of that parent area, with each child's metrics aggregating data from the child and all its descendants. When no parent is specified, the API should return metrics for all top-level geographic areas (areas with null parent).
**Validates: Requirements 6B.1, 6B.2, 6B.3, 6B.4, 6B.5**

**Property 115: Geographic area filtering for growth**
*For any* growth metrics request with a geographic area filter, only activities and participants associated with venues in that geographic area or its descendants should be included.
**Validates: Requirements 7.7, 7.8**

**Property 116: Hierarchical statistics aggregation**
*For any* geographic area, statistics should include data from all descendant geographic areas in the hierarchy.
**Validates: Requirements 5B.15**

**Property 116A: Analytics null effectiveFrom handling for activities**
*For any* activity with a null effectiveFrom date in its venue history, analytics queries should treat the venue association start date as the activity's startDate.
**Validates: Requirements 6.26, 6.28**

**Property 116B: Analytics null effectiveFrom handling for participants**
*For any* participant with a null effectiveFrom date in their address history, analytics queries should treat it as the oldest home address (earlier than any non-null date).
**Validates: Requirements 6.27, 6.29**

**Property 116C: Current venue determination with null dates**
*For any* activity or participant with venue/address history containing null effectiveFrom dates, the system should correctly identify the current venue/address by treating null dates according to their semantic meaning.
**Validates: Requirements 6.26, 6.27, 6.28, 6.29**

**Property 116D: Depth-limited geographic area fetching**
*For any* GET /api/geographic-areas request with a depth parameter, the API should return geographic areas with children fetched only up to the specified depth level.
**Validates: Requirements 5B.2, 5B.3, 5B.4, 5B.5, 5B.6, 5B.7, 5B.8**

**Property 116E: Child count accuracy**
*For any* geographic area returned by the API, the childCount field should accurately reflect the number of immediate children that area has.
**Validates: Requirements 5B.10, 5B.11, 5B.23**

**Property 116F: Backward compatibility with omitted depth**
*For any* GET /api/geographic-areas request without a depth parameter, the API should return all descendant nodes recursively (existing behavior).
**Validates: Requirements 5B.3**

### Pagination Properties

**Property 117: Page parameter validation**
*For any* paginated list request with an invalid page number (less than 1), the API should reject it with a 400 error.
**Validates: Requirements 17.5**

**Property 118: Limit parameter validation**
*For any* paginated list request with a limit greater than 100, the API should reject it with a 400 error.
**Validates: Requirements 17.7**

**Property 119: Pagination metadata accuracy**
*For any* paginated list response, the pagination metadata should correctly reflect the total count, current page, limit, and total pages.
**Validates: Requirements 17.8**

**Property 120: Pagination data consistency**
*For any* paginated list request, the returned data should contain exactly the items for the requested page based on the limit.
**Validates: Requirements 17.9**

### Optimistic Locking Properties

**Property 121: Version field inclusion**
*For any* entity response (Activity, Participant, Venue, GeographicArea, ActivityType, Role), it should include a version field.
**Validates: Requirements 18.1**

**Property 122: Version mismatch rejection**
*For any* update request with a version that doesn't match the current entity version, the API should return 409 Conflict.
**Validates: Requirements 18.2, 18.3**

**Property 123: Version increment on update**
*For any* successful update operation, the entity's version number should be incremented by 1.
**Validates: Requirements 18.4**

### Rate Limiting Properties

**Property 124: Authentication rate limit enforcement**
*For any* IP address making more than 5 authentication requests per minute, the API should return 429 Too Many Requests.
**Validates: Requirements 19.1**

**Property 125: Mutation rate limit enforcement**
*For any* authenticated user making more than 100 mutation requests per minute, the API should return 429 Too Many Requests.
**Validates: Requirements 19.2**

**Property 126: Query rate limit enforcement**
*For any* authenticated user making more than 1000 query requests per minute, the API should return 429 Too Many Requests.
**Validates: Requirements 19.3**

**Property 127: Rate limit header inclusion**
*For any* API response, it should include X-RateLimit-Limit, X-RateLimit-Remaining, and X-RateLimit-Reset headers.
**Validates: Requirements 19.5**

### API Versioning Properties

**Property 128: Version path inclusion**
*For any* API endpoint, it should be accessible via the /api/v1/... path.
**Validates: Requirements 20.1**

**Property 129: Backward compatibility within version**
*For any* endpoint within the same major version, changes should maintain backward compatibility.
**Validates: Requirements 20.2**

### Global Geographic Area Filter Properties

**Property 130: Participant geographic filtering**
*For any* participant list request with a geographic area filter, only participants whose current home venue is in the specified geographic area or its descendants should be returned.
**Validates: Requirements 3.19**

**Property 131: Activity geographic filtering**
*For any* activity list request with a geographic area filter, only activities whose current venue is in the specified geographic area or its descendants should be returned.
**Validates: Requirements 4.17**

**Property 132: Venue geographic filtering**
*For any* venue list request with a geographic area filter, only venues in the specified geographic area or its descendants should be returned.
**Validates: Requirements 5A.14**

**Property 133: Geographic area hierarchy filtering**
*For any* geographic area list request with a geographic area filter, the response should include the specified area, all its descendants, and all its ancestors to maintain hierarchy context.
**Validates: Requirements 5B.16**
*For any* valid geographic area with name and area type, creating it via POST should result in the geographic area being retrievable.
**Validates: Requirements 5B.3, 5B.6**

**Property 81: Geographic area parent validation**
*For any* geographic area creation with a non-existent parent geographic area ID, the API should reject it with a 400 error.
**Validates: Requirements 5B.8**

**Property 82: Circular relationship prevention**
*For any* geographic area, attempting to set its parent to itself or to one of its descendants should be rejected with a 400 error.
**Validates: Requirements 5B.9**

**Property 83: Geographic area type validation**
*For any* geographic area, the area type should be one of: NEIGHBOURHOOD, COMMUNITY, CITY, CLUSTER, COUNTY, PROVINCE, STATE, COUNTRY, CONTINENT, HEMISPHERE, or WORLD.
**Validates: Requirements 5B.10**

**Property 84: Geographic area deletion prevention**
*For any* geographic area referenced by venues or child geographic areas, attempting to delete it should be rejected with a 400 error.
**Validates: Requirements 5B.11**

**Property 85: Geographic area children retrieval**
*For any* geographic area, retrieving its children should return all geographic areas that have it as their parent.
**Validates: Requirements 5B.12**

**Property 86: Geographic area ancestors retrieval**
*For any* geographic area, retrieving its ancestors should return the complete hierarchy path from the area to the root, ordered from child to root.
**Validates: Requirements 5B.13**

**Property 87: Geographic area venues retrieval**
*For any* geographic area, retrieving its venues should return all venues in that geographic area and all descendant areas (recursive aggregation).
**Validates: Requirements 5B.14**

**Property 88: Geographic area statistics calculation**
*For any* geographic area, the statistics should include activity and participant counts for the area and all its descendants.
**Validates: Requirements 5B.15**

### Participant Address History Properties

**Property 89: Address history creation on venue update**
*For any* participant whose home venue is updated, a new ParticipantAddressHistory record should be created with the new venue and current timestamp as effectiveFrom.
**Validates: Requirements 3.11**

**Property 90: Address history retrieval**
*For any* participant, retrieving their address history should return all ParticipantAddressHistory records ordered by effectiveFrom descending (most recent first).
**Validates: Requirements 3.12**

**Property 91: Current address identification**
*For any* participant with address history, the current address should be the record with the most recent non-null effectiveFrom date, or the record with null effectiveFrom if no non-null records exist.
**Validates: Requirements 3.11**

**Property 92: Address history duplicate prevention**
*For any* participant, attempting to create an address history record with the same effectiveFrom date (including null) as an existing record should be rejected with a 400 error.
**Validates: Requirements 3.20**

**Property 92A: Address history null effectiveFrom uniqueness**
*For any* participant, attempting to create a second address history record with a null effectiveFrom date when one already exists should be rejected with a 400 error.
**Validates: Requirements 3.18, 3.19**

**Property 92B: Address history null effectiveFrom interpretation**
*For any* participant address history record with a null effectiveFrom date, the system should treat it as the oldest home address for that participant.
**Validates: Requirements 3.18**

### Activity Venue Association Properties

**Property 93: Activity venue association creation**
*For any* activity and valid venue ID, associating the venue via POST should result in an ActivityVenueHistory record being created with the current timestamp as effectiveFrom.
**Validates: Requirements 4.11, 4.13**

**Property 94: Activity venue history retrieval**
*For any* activity, retrieving its venues should return all ActivityVenueHistory records ordered by effectiveFrom descending (most recent first).
**Validates: Requirements 4.12, 4.15**

**Property 95: Current venue identification**
*For any* activity with venue history, the current venue should be the record with the most recent non-null effectiveFrom date, or the record with null effectiveFrom if no non-null records exist.
**Validates: Requirements 4.11**

**Property 96: Activity venue duplicate prevention**
*For any* activity, attempting to create a venue association with the same effectiveFrom date (including null) as an existing record should be rejected with a 400 error.
**Validates: Requirements 4.19**

**Property 96A: Activity venue null effectiveFrom uniqueness**
*For any* activity, attempting to create a second venue association with a null effectiveFrom date when one already exists should be rejected with a 400 error.
**Validates: Requirements 4.17, 4.18**

**Property 96B: Activity venue null effectiveFrom interpretation**
*For any* activity venue association with a null effectiveFrom date, the system should treat the venue association start date as the same as the activity start date.
**Validates: Requirements 4.17**

### Geographic Analytics Properties

**Property 97: Geographic area filtering for engagement**
*For any* engagement metrics request with a geographic area filter, only activities and participants associated with venues in that geographic area or its descendants should be included.
**Validates: Requirements 6.9, 6.10**

**Property 98: Geographic breakdown calculation**
*For any* geographic breakdown request with a parent geographic area ID, the API should return metrics for all immediate children of that parent area, with each child's metrics aggregating data from the child and all its descendants. When no parent is specified, the API should return metrics for all top-level geographic areas (areas with null parent).
**Validates: Requirements 6B.1, 6B.2, 6B.3, 6B.4, 6B.5**

**Property 98A: Geographic breakdown respects deny rules**
*For any* geographic breakdown request where a user has DENY rules for specific geographic areas, those denied areas and all their descendants should be excluded from the breakdown results, and metrics for parent areas should only aggregate data from authorized descendant areas.
**Validates: Requirements 6B.15, 6B.16, 6B.17**

**Property 99: Growth metrics multi-dimensional filtering**
*For any* growth metrics request with multiple filter dimensions (activityCategoryIds, activityTypeIds, geographicAreaIds, venueIds, populationIds), the API should apply OR logic within each dimension and AND logic across dimensions.
**Validates: Requirements 7.8, 7.9, 7.10, 7.11, 7.12, 7.13, 7.14, 7.15, 7.16, 7.17, 7.18, 7.22, 7.23**

**Property 100: Hierarchical statistics aggregation**
*For any* geographic area, statistics should include data from all descendant geographic areas in the hierarchy.
**Validates: Requirements 5B.15**

### Pagination Properties

**Property 101: Page parameter validation**
*For any* paginated list request with an invalid page number (less than 1), the API should reject it with a 400 error.
**Validates: Requirements 17.5**

**Property 102: Limit parameter validation**
*For any* paginated list request with a limit greater than 100, the API should reject it with a 400 error.
**Validates: Requirements 17.7**

**Property 103: Pagination metadata accuracy**
*For any* paginated list response, the pagination metadata should correctly reflect the total count, current page, limit, and total pages.
**Validates: Requirements 17.8**

**Property 104: Pagination data consistency**
*For any* paginated list request, the returned data should contain exactly the items for the requested page based on the limit.
**Validates: Requirements 17.9**

### Optimistic Locking Properties

**Property 105: Version field inclusion**
*For any* entity response (Activity, Participant, Venue, GeographicArea, ActivityType, Role), it should include a version field.
**Validates: Requirements 18.1**

**Property 106: Version mismatch rejection**
*For any* update request with a version that doesn't match the current entity version, the API should return 409 Conflict.
**Validates: Requirements 18.2, 18.3**

**Property 107: Version increment on update**
*For any* successful update operation, the entity's version number should be incremented by 1.
**Validates: Requirements 18.4**

### Rate Limiting Properties

**Property 108: Authentication rate limit enforcement**
*For any* IP address making more than 5 authentication requests per minute, the API should return 429 Too Many Requests.
**Validates: Requirements 19.1**

**Property 109: Mutation rate limit enforcement**
*For any* authenticated user making more than 100 mutation requests per minute, the API should return 429 Too Many Requests.
**Validates: Requirements 19.2**

**Property 110: Query rate limit enforcement**
*For any* authenticated user making more than 1000 query requests per minute, the API should return 429 Too Many Requests.
**Validates: Requirements 19.3**

**Property 111: Rate limit header inclusion**
*For any* API response, it should include X-RateLimit-Limit, X-RateLimit-Remaining, and X-RateLimit-Reset headers.
**Validates: Requirements 19.5**

### API Versioning Properties

**Property 112: Version path inclusion**
*For any* API endpoint, it should be accessible via the /api/v1/... path.
**Validates: Requirements 20.1**

**Property 113: Backward compatibility within version**
*For any* endpoint within the same major version, changes should maintain backward compatibility.
**Validates: Requirements 20.2**

### Global Geographic Area Filter Properties

**Property 114: Participant geographic filtering**
*For any* participant list request with a geographic area filter, only participants whose current home venue is in the specified geographic area or its descendants should be returned.
**Validates: Requirements 3.19**

**Property 115: Activity geographic filtering**
*For any* activity list request with a geographic area filter, only activities whose current venue is in the specified geographic area or its descendants should be returned.
**Validates: Requirements 4.17**

**Property 116: Venue geographic filtering**
*For any* venue list request with a geographic area filter, only venues in the specified geographic area or its descendants should be returned.
**Validates: Requirements 5A.14**

**Property 117: Geographic area hierarchy filtering**
*For any* geographic area list request with a geographic area filter, the response should include the specified area, all its descendants, and all its ancestors to maintain hierarchy context.
**Validates: Requirements 5B.16**

### High-Cardinality Filtering Properties

**Property 118: Venue text search filtering**
*For any* venue list request with a search query parameter, only venues whose name or address contains the search text (case-insensitive) should be returned.
**Validates: Requirements 21.1, 21.4**

**Property 119: Participant text search filtering**
*For any* participant list request with a search query parameter, only participants whose name or email contains the search text (case-insensitive) should be returned.
**Validates: Requirements 21.2, 21.5**

**Property 120: Geographic area text search filtering**
*For any* geographic area list request with a search query parameter, only geographic areas whose name contains the search text (case-insensitive) should be returned.
**Validates: Requirements 21.3, 21.6**

**Property 121: Combined search and geographic filtering**
*For any* list request with both search and geographicAreaId query parameters, both filters should be applied using AND logic.
**Validates: Requirements 21.7**

**Property 122: Filtered result pagination**
*For any* filtered list request with page and limit parameters, the response should include correctly paginated results and accurate pagination metadata.
**Validates: Requirements 21.8, 21.9**

**Property 123: Search query optimization**
*For any* text-based search query on indexed fields (name, address, email), the database query should use appropriate indexes for efficient execution.
**Validates: Requirements 21.10**

### Activity Lifecycle Query Parameter Normalization Properties

**Property 148: Single geographic area ID normalization**
*For any* single geographic area ID provided as a query parameter, the API should parse it as an array with one element and correctly filter activities.
**Validates: Requirements 6A.24, 6A.13**

**Property 149: Multiple geographic area IDs preservation**
*For any* multiple geographic area IDs provided as query parameters, the API should parse them as an array and correctly filter activities.
**Validates: Requirements 6A.25, 6A.13**

**Property 150: Comma-separated geographic area IDs splitting**
*For any* comma-separated geographic area IDs provided as a query parameter, the API should parse them as separate array elements and correctly filter activities.
**Validates: Requirements 6A.26, 6A.13**

**Property 151: Empty geographic area result handling**
*For any* geographic area filter where no venues exist in those areas, the API should return an empty array.
**Validates: Requirements 6A.29, 6A.21**

**Property 152: Geographic area UUID validation**
*For any* invalid UUID provided in geographicAreaIds parameter, the API should return 400 Bad Request with a descriptive error message.
**Validates: Requirements 6A.30, 6A.31**

**Property 153: Activity lifecycle groupBy validation**
*For any* groupBy parameter value other than 'category' or 'type', the API should return 400 Bad Request.
**Validates: Requirements 6A.3, 6A.22**

**Property 154: Activity lifecycle date validation**
*For any* invalid ISO 8601 datetime string provided for startDate or endDate, the API should return 400 Bad Request.
**Validates: Requirements 6A.2, 6A.22**

### Geographic Authorization Properties

**Property 155: Authorization rule creation**
*For any* valid user ID, geographic area ID, and rule type (ALLOW or DENY), creating an authorization rule via POST should result in the rule being retrievable via GET.
**Validates: Requirements 24.2, 24.5, 24.6**

**Property 156: Duplicate authorization rule prevention**
*For any* user and geographic area combination, attempting to create a second authorization rule should be rejected with a 400 error.
**Validates: Requirements 24.7**

**Property 157: Deny rule precedence**
*For any* user with both ALLOW and DENY rules for overlapping geographic areas, the DENY rule should take precedence and deny access.
**Validates: Requirements 24.9, 24.10**

**Property 158: Descendant access from allow rule**
*For any* user with an ALLOW rule for a geographic area, the user should have full access to that area and all its descendant areas.
**Validates: Requirements 24.11, 24.37**

**Property 159: Ancestor read-only access from allow rule**
*For any* user with an ALLOW rule for a geographic area, the user should have read-only access to all ancestor areas.
**Validates: Requirements 24.12, 24.38**

**Property 160: Unrestricted access with no rules**
*For any* user with no geographic authorization rules, the user should have access to all geographic areas.
**Validates: Requirements 24.13**

**Property 161: Restricted access with rules**
*For any* user with at least one geographic authorization rule, the user should only have access to explicitly authorized areas (and their descendants/ancestors).
**Validates: Requirements 24.14**

**Property 162: Implicit filtering on list endpoints**
*For any* list endpoint request without an explicit geographicAreaId parameter from a user with geographic restrictions, the API should implicitly filter results to only authorized geographic areas.
**Validates: Requirements 24.23**

**Property 163: Explicit filter authorization validation**
*For any* list endpoint request with an explicit geographicAreaId parameter, the API should validate that the user is authorized to access that geographic area and return 403 if not.
**Validates: Requirements 24.24, 24.25**

**Property 164: Venue creation authorization**
*For any* venue creation request, the API should validate that the user is authorized to access the venue's geographic area and return 403 if not.
**Validates: Requirements 24.28**

**Property 165: Activity creation authorization**
*For any* activity creation request with a venue, the API should validate that the user is authorized to access the venue's geographic area and return 403 if not.
**Validates: Requirements 24.29**

**Property 166: Geographic area creation authorization**
*For any* geographic area creation request from a user with geographic restrictions, the API should validate that the parent area is within authorized areas and return 403 if not.
**Validates: Requirements 24.26**

**Property 167: Top-level area creation restriction**
*For any* geographic area creation request without a parent from a user with geographic restrictions, the API should return 403 Forbidden.
**Validates: Requirements 24.27**

**Property 168: Authorization filtering on analytics**
*For any* analytics endpoint request from a user with geographic restrictions, the API should filter results to only include data from authorized geographic areas.
**Validates: Requirements 24.19, 24.20, 24.21**

**Property 169: Authorization filtering on exports**
*For any* export endpoint request from a user with geographic restrictions, the API should export only data from authorized geographic areas.
**Validates: Requirements 24.22**

**Property 170: JWT token includes authorized areas**
*For any* JWT token generated for a user with geographic authorization rules, the token payload should include the authorized area IDs.
**Validates: Requirements 24.33, 24.34, 24.35**

**Property 171: Authorization management admin restriction**
*For any* geographic authorization management endpoint request from a non-administrator, the API should return 403 Forbidden.
**Validates: Requirements 24.31, 24.32**

**Property 172: Authorization rule audit logging**
*For any* geographic authorization rule creation or deletion, an audit log entry should be created.
**Validates: Requirements 24.39**

### Individual Resource Access Authorization Properties

**Property 173: Participant detail access authorization**
*For any* GET /api/v1/participants/:id request, the API should determine the participant's current home venue from their most recent address history record, validate that the venue's geographic area is within the user's authorized areas, and return 403 Forbidden with GEOGRAPHIC_AUTHORIZATION_DENIED if not authorized.
**Validates: Requirements 25.1, 25.5, 25.6, 25.7**

**Property 174: Activity detail access authorization**
*For any* GET /api/v1/activities/:id request, the API should determine the activity's current venue from its most recent venue history record, validate that the venue's geographic area is within the user's authorized areas, and return 403 Forbidden with GEOGRAPHIC_AUTHORIZATION_DENIED if not authorized.
**Validates: Requirements 25.2, 25.8, 25.9, 25.10**

**Property 175: Venue detail access authorization**
*For any* GET /api/v1/venues/:id request, the API should validate that the venue's geographic area is within the user's authorized areas and return 403 Forbidden with GEOGRAPHIC_AUTHORIZATION_DENIED if not authorized.
**Validates: Requirements 25.3, 25.11, 25.12**

**Property 176: Geographic area detail access authorization**
*For any* GET /api/v1/geographic-areas/:id request, the API should validate that the geographic area is within the user's authorized areas (including read-only access to ancestors) and return 403 Forbidden with GEOGRAPHIC_AUTHORIZATION_DENIED if not authorized.
**Validates: Requirements 25.4, 25.13, 25.14**

**Property 177: Participant update authorization**
*For any* PUT /api/v1/participants/:id request, the API should validate that the participant's current home venue's geographic area is within the user's authorized areas and return 403 Forbidden if not authorized.
**Validates: Requirements 25.15, 25.23**

**Property 178: Activity update authorization**
*For any* PUT /api/v1/activities/:id request, the API should validate that the activity's current venue's geographic area is within the user's authorized areas and return 403 Forbidden if not authorized.
**Validates: Requirements 25.16, 25.24**

**Property 179: Venue update authorization**
*For any* PUT /api/v1/venues/:id request, the API should validate that the venue's geographic area is within the user's authorized areas and return 403 Forbidden if not authorized.
**Validates: Requirements 25.17, 25.25**

**Property 180: Geographic area update authorization**
*For any* PUT /api/v1/geographic-areas/:id request, the API should validate that the geographic area is within the user's authorized areas and return 403 Forbidden if not authorized.
**Validates: Requirements 25.18, 25.26**

**Property 181: Participant deletion authorization**
*For any* DELETE /api/v1/participants/:id request, the API should validate that the participant's current home venue's geographic area is within the user's authorized areas and return 403 Forbidden if not authorized.
**Validates: Requirements 25.19, 25.27**

**Property 182: Activity deletion authorization**
*For any* DELETE /api/v1/activities/:id request, the API should validate that the activity's current venue's geographic area is within the user's authorized areas and return 403 Forbidden if not authorized.
**Validates: Requirements 25.20, 25.28**

**Property 183: Venue deletion authorization**
*For any* DELETE /api/v1/venues/:id request, the API should validate that the venue's geographic area is within the user's authorized areas and return 403 Forbidden if not authorized.
**Validates: Requirements 25.21, 25.29**

**Property 184: Geographic area deletion authorization**
*For any* DELETE /api/v1/geographic-areas/:id request, the API should validate that the geographic area is within the user's authorized areas and return 403 Forbidden if not authorized.
**Validates: Requirements 25.22, 25.30**

**Property 185: Nested resource access authorization**
*For any* nested resource endpoint (participants/:id/activities, activities/:id/participants, venues/:id/activities, etc.), the API should enforce geographic authorization on the parent resource before returning nested data.
**Validates: Requirements 25.31, 25.32, 25.33, 25.34, 25.35, 25.36, 25.37, 25.38, 25.39, 25.40, 25.41**

**Property 186: Unrestricted user bypass**
*For any* user with no geographic authorization rules, all individual resource access requests should be allowed without geographic authorization checks.
**Validates: Requirements 25.42**

**Property 187: Administrator authorization bypass**
*For any* user with ADMINISTRATOR role, all individual resource access requests should bypass geographic authorization checks for administrative operations.
**Validates: Requirements 25.43**

**Property 188: Authorization denial audit logging**
*For any* geographic authorization denial on individual resource access, an audit log entry should be created with user ID, resource type, resource ID, and attempted action.
**Validates: Requirements 25.45**

**Property 189: Consistent authorization across access patterns**
*For any* resource accessible through multiple endpoints (direct access, nested resources, related entities), geographic authorization should be applied consistently across all access patterns.
**Validates: Requirements 25.44**

### Fake Data Generation Properties

**Property 190: Environment safety check**
*For any* execution of the fake data generation script when NODE_ENV is not set to "development", the script should exit immediately with an error message without modifying the database.
**Validates: Requirements 26.4**

**Property 191: Deterministic naming**
*For any* entity type (geographic area, venue, participant, activity) and any given index, the generated name should always be identical across multiple script executions.
**Validates: Requirements 26.10, 26.22, 26.24**

**Property 192: MD5-based UUID determinism**
*For any* entity name, the MD5 hash formatted as a UUID should always produce the same UUID value across multiple script executions.
**Validates: Requirements 26.11**

**Property 193: Script idempotency**
*For any* configuration parameters, running the fake data generation script multiple times should produce identical database state (same records with same IDs).
**Validates: Requirements 26.12**

**Property 194: Geographic area type distribution**
*For any* total number of geographic areas to generate, the distribution should be approximately 2% COUNTRY, 5% STATE, 3% PROVINCE, 20% CLUSTER, 30% CITY, and 40% NEIGHBOURHOOD (within rounding tolerance).
**Validates: Requirements 26.13**

**Property 195: Country parent assignment**
*For any* generated geographic area, if its type is COUNTRY then its parent should be null, and if its type is not COUNTRY then its parent should not be null.
**Validates: Requirements 26.14**

**Property 196: Hierarchical parent type validation**
*For any* generated non-country geographic area, its parent's type should be logically higher in the hierarchy (e.g., cities have parents of type CLUSTER, COUNTY, PROVINCE, STATE, or COUNTRY, never NEIGHBOURHOOD).
**Validates: Requirements 26.15**

**Property 197: Country subdivision consistency**
*For any* generated country, all of its immediate children should have the same type (either all PROVINCE, all STATE, or all CLUSTER).
**Validates: Requirements 26.16**

**Property 198: Venue naming pattern**
*For any* generated venue, the name should match the pattern "{GeographicAreaName} Venue {Serial}" where Serial is a zero-padded number.
**Validates: Requirements 26.17**

**Property 199: Venue leaf-node assignment**
*For any* generated venue, its assigned geographic area should be a leaf node (an area with no children).
**Validates: Requirements 26.18**

**Property 200: Venue distribution across leaf nodes**
*For any* set of leaf-node geographic areas, the number of venues assigned to each should be roughly equal (within expected variance from modulo-based distribution).
**Validates: Requirements 26.19**

**Property 201: Venue coordinate proximity**
*For any* two venues assigned to the same geographic area, the distance between their coordinates should be less than or equal to 20km (diameter of 10km radius).
**Validates: Requirements 26.20**

**Property 202: Geographic area coordinate diversity**
*For any* two different geographic areas, their central coordinates (used for venue generation) should be different.
**Validates: Requirements 26.21**

**Property 203: Participant venue assignment**
*For any* generated participant, it should be assigned to exactly one venue as its home address, and the assignment should be deterministic based on the participant's UUID.
**Validates: Requirements 26.23**

**Property 204: Activity venue assignment**
*For any* generated activity, it should be assigned to exactly one venue, and the assignment should be deterministic based on the activity's UUID.
**Validates: Requirements 26.25**

**Property 205: Activity participant count range**
*For any* generated activity, the number of assigned participants should be between 3 and 15 inclusive, and should be deterministic based on the activity's UUID.
**Validates: Requirements 26.26**

**Property 206: Assignment role assignment**
*For any* generated participant-activity assignment, it should have exactly one role assigned, and the role assignment should be deterministic based on the assignment's composite key.
**Validates: Requirements 26.27**

### Fake Data Removal Properties

**Property 207: Removal environment safety check**
*For any* execution of the fake data removal script (--remove flag) when NODE_ENV is not set to "development", the script should exit immediately with an error message without modifying the database.
**Validates: Requirements 26.33**

**Property 208: Pattern-based identification**
*For any* record in the database, if its name matches a fake data naming pattern (COUNTRY \d{6}, Participant \d{8}, Activity \d{8}, Area [0-9a-f]{8} Venue \d{3}), it should be identified for deletion during removal.
**Validates: Requirements 26.34**

**Property 209: Manual data preservation**
*For any* record in the database whose name does not match fake data naming patterns, it should not be deleted during fake data removal.
**Validates: Requirements 26.37**

**Property 210: Predefined data preservation**
*For any* predefined record (activity categories, activity types, roles with isPredefined=true, root administrator), it should not be deleted during fake data removal.
**Validates: Requirements 26.36**

**Property 211: Foreign key constraint order**
*For any* fake data removal operation, records should be deleted in the order: assignments, activity venue history, activities, participant address history, participants, venues, geographic areas (respecting foreign key dependencies).
**Validates: Requirements 26.35**

### Map Data Temporal Filtering Properties

**Property 212: Activity temporal overlap filtering**
*For any* activity and query period (startDate, endDate), the activity should be included in map markers if and only if the activity was active at any point during the query period: `(activity.startDate <= queryEndDate) AND (activity.endDate >= queryStartDate OR activity.endDate IS NULL)`.
**Validates: Requirements 27.33, 27.37**

**Property 213: Activity started after period exclusion**
*For any* activity that started after the query period endDate, it should be excluded from activity marker results.
**Validates: Requirements 27.34**

**Property 214: Activity ended before period exclusion**
*For any* activity that ended before the query period startDate, it should be excluded from activity marker results.
**Validates: Requirements 27.35**

**Property 215: Ongoing activity inclusion**
*For any* ongoing activity (null endDate) that started before or during the query period, it should be included in activity marker results.
**Validates: Requirements 27.36**

**Property 216: Participant address temporal overlap filtering**
*For any* participant address history record and query period (startDate, endDate), the address should be included in participant home markers if the address was active at any point during the query period.
**Validates: Requirements 27.39, 27.40**

**Property 217: Multiple addresses during period inclusion**
*For any* participant who had multiple addresses during the query period, all venues where the participant lived during that period should be included in the marker results.
**Validates: Requirements 27.41, 27.44**

**Property 218: Single address spanning period inclusion**
*For any* participant whose address history spans the entire query period with a single address, that venue should be included in the marker results.
**Validates: Requirements 27.43**

**Property 219: Participant address null effectiveFrom temporal handling**
*For any* participant address with null effectiveFrom, when calculating temporal overlap, it should be treated as the earliest possible date (older than any non-null date).
**Validates: Requirements 27.42**

## Error Handling

### Error Response Format

All errors follow a consistent format:

```typescript
{
  code: string,        // Error code (e.g., "VALIDATION_ERROR", "NOT_FOUND")
  message: string,     // Human-readable error message
  details: object      // Additional error details (e.g., validation errors)
}
```

### Error Types and Status Codes

- **400 Bad Request**: Validation errors, invalid input, business rule violations
- **401 Unauthorized**: Missing or invalid JWT token, expired token
- **403 Forbidden**: Insufficient permissions for the requested operation, geographic authorization denied
- **404 Not Found**: Resource does not exist
- **500 Internal Server Error**: Unexpected errors, database failures

**Error Codes:**
- `GEOGRAPHIC_AUTHORIZATION_DENIED`: User lacks authorization to access the requested geographic area
- `CANNOT_CREATE_TOP_LEVEL_AREA`: User with geographic restrictions cannot create top-level geographic areas

### Error Handling Strategy

1. **Validation Errors**: Caught by validation middleware, return 400 with field-specific errors
2. **Authentication Errors**: Caught by auth middleware, return 401
3. **Authorization Errors**: Caught by authorization middleware, return 403
4. **Business Logic Errors**: Thrown by services, caught by error middleware, return appropriate status
5. **Database Errors**: Caught by repositories, wrapped in appropriate error types
6. **Unexpected Errors**: Caught by global error handler, logged with stack trace, return 500

### Logging

- All errors are logged with stack traces using a structured logging library
- Logs include request ID, user ID (if authenticated), timestamp, and error details
- Sensitive information (passwords, tokens) is never logged

## High-Cardinality Filtering Implementation

### Text-Based Search Support

To support efficient dropdown filtering for high-cardinality entities (venues, participants, geographic areas), all list endpoints accept an optional `search` query parameter that performs case-insensitive partial text matching.

**Query Parameter Pattern:**
```
GET /api/v1/participants?search=john&geographicAreaId=abc123&page=1&limit=50
GET /api/v1/venues?search=community&geographicAreaId=abc123&page=1&limit=50
GET /api/v1/geographic-areas?search=downtown&page=1&limit=50
```

**Implementation Pattern for Services:**

```typescript
async getEntities(
  page?: number, 
  limit?: number, 
  geographicAreaId?: string,
  search?: string
) {
  // Build geographic area filter
  let areaIds: string[] | undefined;
  if (geographicAreaId) {
    const descendantIds = await this.geographicAreaRepository.findDescendants(geographicAreaId);
    areaIds = [geographicAreaId, ...descendantIds];
  }
  
  // Build search filter
  const searchFilter = search ? this.buildSearchFilter(search) : {};
  
  // Combine filters
  const where = {
    ...this.buildGeographicFilter(areaIds),
    ...searchFilter
  };
  
  return this.repository.findMany({ where, page, limit });
}
```

**Entity-Specific Search Filters:**

**Participants:** Search by name or email
```typescript
const searchFilter = search ? {
  OR: [
    { name: { contains: search, mode: 'insensitive' } },
    { email: { contains: search, mode: 'insensitive' } }
  ]
} : {};
```

**Venues:** Search by name or address
```typescript
const searchFilter = search ? {
  OR: [
    { name: { contains: search, mode: 'insensitive' } },
    { address: { contains: search, mode: 'insensitive' } }
  ]
} : {};
```

**Geographic Areas:** Search by name
```typescript
const searchFilter = search ? {
  name: { contains: search, mode: 'insensitive' }
} : {};
```

**Database Optimization:**

To ensure efficient text-based searches at scale, the following database indexes should be created:

```sql
-- Participant indexes
CREATE INDEX idx_participants_name ON participants USING gin(name gin_trgm_ops);
CREATE INDEX idx_participants_email ON participants USING gin(email gin_trgm_ops);

-- Venue indexes
CREATE INDEX idx_venues_name ON venues USING gin(name gin_trgm_ops);
CREATE INDEX idx_venues_address ON venues USING gin(address gin_trgm_ops);

-- Geographic Area indexes
CREATE INDEX idx_geographic_areas_name ON geographic_areas USING gin(name gin_trgm_ops);
```

These GIN (Generalized Inverted Index) indexes with trigram operators enable fast case-insensitive partial text matching even with millions of records.

**Key Design Points:**
- Search parameter is optional - endpoints work without it
- Search combines with geographic area filter using AND logic
- Pagination works seamlessly with filtered results
- Uses Prisma's `contains` with `mode: 'insensitive'` for case-insensitive matching
- Database indexes ensure sub-second query performance at scale
- No breaking changes to existing API contract

## Query Parameter Array Normalization

### Problem Statement

Express.js parses query parameters inconsistently for array values:
- Single value: `?geographicAreaIds=abc123` → parsed as `string`
- Multiple values: `?geographicAreaIds=abc123&geographicAreaIds=def456` → parsed as `string[]`

This inconsistency caused a defect in the activity lifecycle endpoint where single geographic area IDs were treated as strings, causing the `.map()` operation to iterate over characters instead of treating it as a single ID.

### Solution: Zod Preprocess

The solution uses Zod's `preprocess` function to normalize query parameters before validation:

```typescript
export const ActivityLifecycleQuerySchema = z.object({
  startDate: z.string().datetime().optional(),
  endDate: z.string().datetime().optional(),
  groupBy: z.enum(['category', 'type']),
  geographicAreaIds: z.preprocess(
    (val) => {
      if (val === undefined || val === null) return undefined;
      if (Array.isArray(val)) {
        // Flatten any comma-separated values
        return val.flatMap(v => String(v).split(',').map(s => s.trim())).filter(s => s.length > 0);
      }
      // Single string - split by comma
      const values = String(val).split(',').map(s => s.trim()).filter(s => s.length > 0);
      return values.length > 0 ? values : undefined;
    },
    z.array(z.string().uuid()).optional()
  ),
  // ... same pattern for activityCategoryIds, activityTypeIds, venueIds
});
```

### Normalization Behavior

The preprocess function handles all common query parameter formats:

| Input Format | Example | Normalized Output |
|--------------|---------|-------------------|
| Single value | `?ids=abc123` | `['abc123']` |
| Multiple values | `?ids=abc123&ids=def456` | `['abc123', 'def456']` |
| Comma-separated | `?ids=abc123,def456` | `['abc123', 'def456']` |
| Mixed | `?ids=abc123&ids=def456,ghi789` | `['abc123', 'def456', 'ghi789']` |
| Empty string | `?ids=` | `undefined` |
| Whitespace only | `?ids=  ` | `undefined` |
| Undefined | (no parameter) | `undefined` |

### Empty Result Handling

A second issue was discovered: when a geographic area filter is specified but the area has no venues, the original code would skip the filter entirely and return all activities. The fix adds an early return:

```typescript
// In getActivityLifecycleEvents method
if (geographicAreaIds && geographicAreaIds.length > 0) {
    const venueIdsForAreas = await Promise.all(
        geographicAreaIds.map(areaId => this.getVenueIdsForArea(areaId))
    );
    effectiveVenueIds = venueIdsForAreas.flat();
    
    // If geographic filter is specified but no venues exist in those areas,
    // return empty result immediately
    if (effectiveVenueIds.length === 0) {
        return [];
    }
}
```

### Benefits

- **Backward Compatible**: Existing clients continue to work without changes
- **Flexible**: Supports multiple input formats (single, multiple, comma-separated)
- **Type Safe**: Zod validates UUIDs after normalization
- **Consistent**: Same pattern can be applied to other array query parameters
- **Secure**: Trims whitespace and validates UUIDs to prevent injection attacks

## Testing Strategy

### Unit Testing

Unit tests verify specific examples, edge cases, and error conditions for individual components:

- **Service Layer Tests**: Test business logic with mocked repositories
- **Repository Layer Tests**: Test database queries with test database
- **Middleware Tests**: Test authentication, authorization, validation, and error handling
- **Validation Schema Tests**: Test Zod schemas with valid and invalid inputs

Focus areas for unit tests:
- Edge cases (empty inputs, boundary values, null/undefined)
- Error conditions (database failures, validation failures)
- Integration points between layers
- Specific examples demonstrating correct behavior

### Property-Based Testing

Property-based tests verify universal properties across all inputs using a property testing library (fast-check for TypeScript):

- **Minimum 100 iterations per property test** to ensure comprehensive input coverage
- Each property test references its design document property using the tag format:
  ```typescript
  // Feature: backend-api, Property 1: Resource creation persistence
  ```
- Properties test universal behaviors that should hold for all valid inputs
- Generators create random but valid test data (activities, participants, assignments, etc.)

Property testing library: **fast-check** (TypeScript property-based testing library)

### Integration Testing

Integration tests verify end-to-end API behavior:

- Test complete request/response cycles
- Use test database with migrations
- Test authentication and authorization flows
- Test multi-step operations (create activity, assign participants, calculate analytics)

**Integration Test Best Practices:**

1. **Proper Cleanup Order**: Always delete records in order that respects foreign key constraints:
   - Delete child records before parent records
   - Example order: assignments → activityVenueHistory → activities → participantAddressHistory → participants → venues → geographic areas → users
   - Delete geographic areas from leaf to root (children before parents)

2. **Test Data Scoping**: Use filters to scope queries to test data only:
   - Add geographic area filters to prevent tests from seeing data from other tests
   - Use unique identifiers in test data names for easy cleanup
   - Example: `geographicAreaIds: [testGeographicAreaId]` to scope venue queries

3. **Cleanup in Both Hooks**: Clean up existing test data in `beforeAll` (for reruns) and `afterAll` (for cleanup):
   - `beforeAll`: Delete any leftover data from previous failed runs
   - `afterAll`: Delete all data created during the test
   - Use the same deletion order in both hooks

4. **Test Isolation**: Ensure tests don't depend on database state:
   - Each test should create its own test data
   - Don't assume specific IDs or counts from other tests
   - Use assertions like `toContain()` with scoped queries rather than exact counts

### Test Database

- Use separate PostgreSQL database for testing
- Run migrations before tests
- Seed with test data
- Clean up after each test

### Testing Balance

- Unit tests handle specific examples and edge cases
- Property tests handle comprehensive input coverage
- Integration tests handle end-to-end flows
- Together they provide comprehensive coverage without excessive redundancy

## Local Development Database Setup

### Finch-Based PostgreSQL Script

The API package includes an optional sidecar script for local development and integration testing:

**Purpose**: Automate PostgreSQL database setup using Finch for local testing without manual configuration

**Container Runtime**: Uses **Finch** (not Docker Desktop) for maximum compatibility and open-source availability. Finch is an open-source container development tool that provides a Docker-compatible CLI.

**Location**: `scripts/setup-local-db.js` (Node.js for cross-platform compatibility)

**Functionality**:
1. **Finch Detection**: Checks if Finch is installed and running
2. **Finch Installation**: Automatically installs Finch if missing using platform-specific package managers:
   - macOS: Homebrew (`brew install finch`)
   - RHEL/CentOS: yum (download and install from GitHub releases)
   - Debian/Ubuntu: apt (download and install from GitHub releases)
   - Linux: Direct binary installation from GitHub releases
3. **PostgreSQL Image**: Pulls the latest official PostgreSQL container image
4. **Container Management**: 
   - Creates and starts a PostgreSQL container using Finch
   - Exposes port 5432 for API connection
   - Configures environment variables (database name, username, password)
   - Sets up persistent volume for data
5. **Output**: Provides connection string and status information

**Configuration**:
```bash
# Default container configuration
CONTAINER_NAME=srp-postgres-local
POSTGRES_DB=srp_dev
POSTGRES_USER=srp_user
POSTGRES_PASSWORD=srp_dev_password
POSTGRES_PORT=5432
```

**Usage**:
```bash
# Run the setup script
npm run setup-local-db

# Or directly
node scripts/setup-local-db.js
```

**Connection String Output**:
```
postgresql://srp_user:srp_dev_password@localhost:5432/srp_dev
```

**Design Rationale**:
- **Open Source**: Finch is fully open-source and freely available without licensing restrictions
- **Docker Compatibility**: Finch provides a Docker-compatible CLI, making it a drop-in replacement
- **Developer Experience**: Eliminates manual database setup steps
- **Consistency**: Ensures all developers use the same database configuration
- **Isolation**: Containers prevent conflicts with other PostgreSQL installations
- **CI/CD Ready**: Can be used in continuous integration pipelines
- **Non-Production**: Clearly separated from production deployment artifacts

**Why Finch over Docker Desktop**:
- Freely available without commercial licensing concerns
- Open-source and community-driven
- Lighter weight and faster startup
- Native integration with containerd
- Better suited for development and testing workflows

**Exclusions**:
- NOT included in production Docker images
- NOT part of the API service deployment
- Located in development utilities directory
- Documented as development-only tooling


## CSV Import and Export

### Overview

The API provides CSV import and export functionality for bulk data operations on Participants, Venues, Activities, and Geographic Areas. This enables community organizers to:
- Bulk load data from external sources (spreadsheets, other systems)
- Share data with stakeholders who prefer spreadsheet formats
- Backup and restore data in a human-readable format
- Understand the required data structure through empty CSV templates

### Export Endpoints

**Endpoint Pattern:**
```
GET /api/v1/participants/export
GET /api/v1/venues/export
GET /api/v1/activities/export
GET /api/v1/geographic-areas/export
```

**Query Parameters:**
- `geographicAreaId` (optional): Filter exports to specific geographic area and descendants

**Response Headers:**
```
Content-Type: text/csv; charset=utf-8
Content-Disposition: attachment; filename="participants-2025-01-15.csv"
```

**CSV Column Definitions:**

**Participants Export:**
```csv
id,name,email,phone,notes,dateOfBirth,dateOfRegistration,nickname,createdAt,updatedAt
```

**Venues Export:**
```csv
id,name,address,geographicAreaId,geographicAreaName,latitude,longitude,venueType,createdAt,updatedAt
```

**Activities Export:**
```csv
id,name,activityTypeId,activityTypeName,activityCategoryId,activityCategoryName,startDate,endDate,status,createdAt,updatedAt
```

**Geographic Areas Export:**
```csv
id,name,areaType,parentGeographicAreaId,parentGeographicAreaName,createdAt,updatedAt
```

**Empty CSV Behavior:**
When no records exist, the API returns a CSV file with only the header row. This helps users understand the required column structure for imports.

### Import Endpoints

**Endpoint Pattern:**
```
POST /api/v1/participants/import
POST /api/v1/venues/import
POST /api/v1/activities/import
POST /api/v1/geographic-areas/import
```

**Request Format:**
- Content-Type: `multipart/form-data`
- Field name: `file`
- File type: `.csv`
- Maximum size: 10MB

**CSV Column Requirements:**

**Participants Import:**
```csv
name,email,phone,notes,dateOfBirth,dateOfRegistration,nickname
```
Optional: Include `id` column to update existing records

**Venues Import:**
```csv
name,address,geographicAreaId,latitude,longitude,venueType
```
Optional: Include `id` column to update existing records

**Activities Import:**
```csv
name,activityTypeId,startDate,endDate,status
```
Optional: Include `id` column to update existing records

**Geographic Areas Import:**
```csv
name,areaType,parentGeographicAreaId
```
Optional: Include `id` column to update existing records

**Import Behavior:**
- **With ID column**: Rows with existing IDs are treated as updates; rows without IDs are creates
- **Without ID column**: All rows are treated as creates
- **Validation**: Each row is validated using the same rules as POST/PUT endpoints
- **Error Handling**: Invalid rows are skipped; processing continues for remaining rows
- **Transaction**: All successful operations are committed together; failed rows don't affect successful ones

**Response Format:**
```typescript
{
  success: true,
  data: {
    totalRows: number,
    successCount: number,
    failureCount: number,
    errors: Array<{
      row: number,
      data: object,
      errors: string[]
    }>
  }
}
```

**Example Response:**
```json
{
  "success": true,
  "data": {
    "totalRows": 100,
    "successCount": 95,
    "failureCount": 5,
    "errors": [
      {
        "row": 12,
        "data": { "name": "", "email": "invalid" },
        "errors": ["Name is required", "Invalid email format"]
      },
      {
        "row": 45,
        "data": { "name": "John Doe", "geographicAreaId": "invalid-uuid" },
        "errors": ["Geographic area not found"]
      }
    ]
  }
}
```

### CSV Parsing

**Library**: Use `csv-parse` (Node.js CSV parsing library) for robust CSV handling

**Features:**
- Handles quoted fields with embedded commas
- Handles escaped characters
- Supports different line endings (CRLF, LF)
- Supports both comma and semicolon delimiters
- Automatic header detection
- Stream-based parsing for large files

**Configuration:**
```typescript
import { parse } from 'csv-parse';

const parser = parse({
  columns: true,              // Use first row as column names
  skip_empty_lines: true,     // Ignore empty lines
  trim: true,                 // Trim whitespace from fields
  delimiter: [',', ';'],      // Support both delimiters
  relax_column_count: true,   // Allow variable column counts
  cast: true,                 // Auto-cast types
  cast_date: true             // Parse dates
});
```

### CSV Generation

**Library**: Use `csv-stringify` (Node.js CSV generation library) for consistent formatting

**Features:**
- Proper quoting of fields containing special characters
- Consistent delimiter usage
- UTF-8 encoding
- Stream-based generation for large datasets

**Configuration:**
```typescript
import { stringify } from 'csv-stringify';

const stringifier = stringify({
  header: true,               // Include header row
  quoted: true,               // Quote all fields
  delimiter: ',',             // Use comma delimiter
  record_delimiter: '\n'      // Use LF line endings
});
```

### Service Layer Implementation

**Export Service Pattern:**
```typescript
async exportParticipants(geographicAreaId?: string): Promise<string> {
  // Apply geographic filter if provided
  const participants = await this.participantRepository.findAll({
    geographicAreaId
  });
  
  // Transform to CSV format
  const records = participants.map(p => ({
    id: p.id,
    name: p.name,
    email: p.email || '',
    phone: p.phone || '',
    notes: p.notes || '',
    dateOfBirth: p.dateOfBirth ? formatDate(p.dateOfBirth) : '',
    dateOfRegistration: p.dateOfRegistration ? formatDate(p.dateOfRegistration) : '',
    nickname: p.nickname || '',
    createdAt: formatDate(p.createdAt),
    updatedAt: formatDate(p.updatedAt)
  }));
  
  // Generate CSV
  return stringify(records, { header: true });
}
```

**Import Service Pattern:**
```typescript
async importParticipants(fileBuffer: Buffer): Promise<ImportResult> {
  const records = await this.parseCSV(fileBuffer);
  const results = {
    totalRows: records.length,
    successCount: 0,
    failureCount: 0,
    errors: []
  };
  
  for (const [index, record] of records.entries()) {
    try {
      // Validate record
      const validated = ParticipantImportSchema.parse(record);
      
      // Create or update
      if (record.id) {
        await this.participantRepository.update(record.id, validated);
      } else {
        await this.participantRepository.create(validated);
      }
      
      results.successCount++;
    } catch (error) {
      results.failureCount++;
      results.errors.push({
        row: index + 2, // +2 for header row and 0-based index
        data: record,
        errors: this.extractValidationErrors(error)
      });
    }
  }
  
  return results;
}
```

### Route Handler Implementation

**Export Route:**
```typescript
router.get('/participants/export', 
  authenticate,
  authorize(['ADMINISTRATOR', 'EDITOR', 'READ_ONLY']),
  async (req, res) => {
    const { geographicAreaId } = req.query;
    
    const csv = await participantService.exportParticipants(geographicAreaId);
    const filename = `participants-${formatDate(new Date())}.csv`;
    
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }
);
```

**Import Route:**
```typescript
router.post('/participants/import',
  authenticate,
  authorize(['ADMINISTRATOR', 'EDITOR']),
  upload.single('file'),
  async (req, res) => {
    // Validate file
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }
    
    if (!req.file.originalname.endsWith('.csv')) {
      return res.status(400).json({ error: 'File must be a CSV' });
    }
    
    if (req.file.size > 10 * 1024 * 1024) {
      return res.status(413).json({ error: 'File too large (max 10MB)' });
    }
    
    // Process import
    const result = await participantService.importParticipants(req.file.buffer);
    
    res.json({
      success: true,
      data: result
    });
  }
);
```

### File Upload Middleware

**Library**: Use `multer` for handling multipart/form-data uploads

**Configuration:**
```typescript
import multer from 'multer';

const upload = multer({
  storage: multer.memoryStorage(), // Store in memory for processing
  limits: {
    fileSize: 10 * 1024 * 1024,    // 10MB limit
    files: 1                        // Single file only
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'text/csv' || file.originalname.endsWith('.csv')) {
      cb(null, true);
    } else {
      cb(new Error('Only CSV files are allowed'));
    }
  }
});
```

### Validation Schemas

**Import Validation Schemas:**
```typescript
const ParticipantImportSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(200),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().max(20).optional().or(z.literal('')),
  notes: z.string().max(1000).optional().or(z.literal('')),
  dateOfBirth: z.coerce.date().optional().or(z.literal('')),
  dateOfRegistration: z.coerce.date().optional().or(z.literal('')),
  nickname: z.string().max(100).optional().or(z.literal(''))
});

const VenueImportSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(200),
  address: z.string().min(1).max(500),
  geographicAreaId: z.string().uuid(),
  latitude: z.coerce.number().min(-90).max(90).optional().or(z.literal('')),
  longitude: z.coerce.number().min(-180).max(180).optional().or(z.literal('')),
  venueType: z.enum(['PUBLIC_BUILDING', 'PRIVATE_RESIDENCE']).optional().or(z.literal(''))
});

const ActivityImportSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(200),
  activityTypeId: z.string().uuid(),
  startDate: z.coerce.date(),
  endDate: z.coerce.date().optional().or(z.literal('')),
  status: z.enum(['PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED']).optional()
});

const GeographicAreaImportSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(200),
  areaType: z.enum(['NEIGHBOURHOOD', 'COMMUNITY', 'CITY', 'CLUSTER', 'COUNTY', 'PROVINCE', 'STATE', 'COUNTRY', 'CONTINENT', 'HEMISPHERE', 'WORLD']),
  parentGeographicAreaId: z.string().uuid().optional().or(z.literal(''))
});
```

### Error Handling

**File Upload Errors:**
- **No file**: 400 Bad Request - "No file uploaded"
- **Wrong file type**: 400 Bad Request - "File must be a CSV"
- **File too large**: 413 Payload Too Large - "File exceeds 10MB limit"
- **Invalid CSV format**: 400 Bad Request - "Invalid CSV format"

**Import Validation Errors:**
- Collected per row and returned in response
- Processing continues for valid rows
- Detailed error messages for each failed row

**Export Errors:**
- **Database errors**: 500 Internal Server Error
- **Empty result**: Returns CSV with header row only (not an error)

### Performance Considerations

**Large File Handling:**
- Stream-based parsing prevents memory issues
- Process rows incrementally rather than loading entire file
- Use database transactions for batch inserts
- Consider chunking for very large imports (>10,000 rows)

**Export Optimization:**
- Use database cursors for large result sets
- Stream CSV generation directly to response
- Apply pagination internally if needed
- Consider background job for very large exports

**Database Optimization:**
- Use bulk insert operations where possible
- Batch validation before database operations
- Use prepared statements for repeated operations
- Index foreign key columns for validation queries

### Security Considerations

**Authorization:**
- Export: Available to all authenticated users (ADMINISTRATOR, EDITOR, READ_ONLY)
- Import: Restricted to ADMINISTRATOR and EDITOR roles only

**Input Validation:**
- Validate file type and size before processing
- Sanitize all CSV data to prevent injection attacks
- Validate all foreign key references
- Apply same validation rules as API endpoints

**Data Privacy:**
- Respect geographic area filters on exports
- Audit log all import/export operations
- Include user ID in audit logs
- Consider data sensitivity in error messages

### Correctness Properties

**Property 134: CSV export completeness**
*For any* entity type with existing records, exporting to CSV should include all records (or filtered records if geographic area filter is applied) with all specified columns.
**Validates: Requirements 22.1, 22.2, 22.3, 22.4, 22.5, 22.6, 22.7, 22.8**

**Property 135: Empty CSV header generation**
*For any* entity type with no records, exporting to CSV should return a file with only the header row containing all column names.
**Validates: Requirements 22.9**

**Property 136: CSV export headers**
*For any* CSV export response, the Content-Type header should be text/csv and Content-Disposition should be attachment with an appropriate filename.
**Validates: Requirements 22.10, 22.11**

**Property 137: CSV import validation**
*For any* CSV import row, the data should be validated using the same rules as the corresponding create endpoint, and invalid rows should be skipped with detailed error messages.
**Validates: Requirements 22.20, 22.21, 22.22**

**Property 138: CSV import create/update behavior**
*For any* CSV import with an id column, rows with existing IDs should be treated as updates and rows without IDs should be treated as creates.
**Validates: Requirements 22.23, 22.24**

**Property 139: CSV file format validation**
*For any* file upload to an import endpoint, non-CSV files should be rejected with a 400 error, and files exceeding 10MB should be rejected with a 413 error.
**Validates: Requirements 22.26, 22.27, 22.28**

**Property 140: CSV delimiter support**
*For any* valid CSV file using either comma or semicolon as field delimiter, the import should parse it correctly.
**Validates: Requirements 22.30**

**Property 141: CSV export geographic filtering**
*For any* export request with a geographicAreaId parameter, only records associated with venues in the specified geographic area or its descendants should be included.
**Validates: Requirements 22.31, 22.32**

### Optional Field Clearing Properties

**Property 142: Optional field clearing for participants**
*For any* participant update request with null or empty string values for optional fields (email, phone, notes, dateOfBirth, dateOfRegistration, nickname), the API should clear those fields and subsequent GET requests should return null for them.
**Validates: Requirements 22.1, 22.5, 22.6**

**Property 143: Optional field clearing for venues**
*For any* venue update request with null or empty string values for optional fields (latitude, longitude, venueType), the API should clear those fields and subsequent GET requests should return null for them.
**Validates: Requirements 22.2, 22.5, 22.6**

**Property 144: Optional field clearing for activities**
*For any* activity update request with null value for endDate, the API should clear the endDate field (converting the activity to ongoing) and subsequent GET requests should return null for endDate.
**Validates: Requirements 22.3, 22.5, 22.6**

**Property 145: Optional field clearing for assignments**
*For any* assignment update request with null or empty string value for notes, the API should clear the notes field and subsequent GET requests should return null for notes.
**Validates: Requirements 22.4, 22.5, 22.6**

**Property 146: Field omission preserves existing values**
*For any* update request where an optional field is omitted (not present in request body), the API should preserve the existing value of that field.
**Validates: Requirements 22.7, 22.8**

**Property 147: Explicit null vs omission distinction**
*For any* update request, the API should distinguish between omitting a field (preserve existing value) and explicitly setting it to null/empty (clear the field).
**Validates: Requirements 22.7, 22.9**

