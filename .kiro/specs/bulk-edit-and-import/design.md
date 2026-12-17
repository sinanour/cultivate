# Bulk Editing and Mapped Import — Design

## Goals

1. Editors can change many Venues, Participants and Activities at once, from the list pages they already use, and
   edit associated records (venue and address history, assignments, a venue's activities and residents) in place
   on the view and edit pages.
2. Users can import arbitrary flat files (CSV) whose rows may describe several related records at once
   (for example: an activity, a participant, the participant's home venue, and the participant's role in the
   activity), without ever typing a UUID.
3. Neither feature lets a user see, create, change or delete a record outside their geographic scope.

## Geographic scope (applies to both features)

A request's **scope** is the set of geographic area IDs the user may act on:

```
scope = getEffectiveGeographicAreaIds(globalFilterAreaId, token.authorizedAreaIds, token.hasGeographicRestrictions)
```

`undefined` means unrestricted (no area restrictions and no global filter). Otherwise it is the global filter
area and its descendants, intersected with the areas the user has FULL access to. Read-only ancestor areas are
never in scope, so bulk paths cannot write to them (the single-record PUT/DELETE paths only reject `NONE`).

A record's area is:

| Entity      | Area                                                                                  |
|-------------|---------------------------------------------------------------------------------------|
| Venue       | `venue.geographicAreaId`                                                              |
| Participant | area of the venue of the *current* address-history record                            |
| Activity    | area of the venue of the *current* venue-history record                               |

"Current" is the record with the latest non-null `effectiveFrom`, else the record with a null one (the
same rule as `getCurrentAddress` / `getCurrentVenue`). When a scope is in force, a participant or activity
without a current venue is outside it, matching what the list pages show.

`GeographicScope` (`backend-api/src/services/geographic-scope.service.ts`) resolves the scope once per request
and answers "is this area / venue / participant / activity in scope?" in batches, inside a transaction.

## Part 1 — Bulk editing

Modelled on Parsimony's expenses page, using CloudScape's Table features:

* **Multi-select** (`selectionType="multi"`) on the Venues, Participants and Activities tables for editors.
  The selection is cleared whenever the page, filters or global geographic area change, so an action can only
  target rows the user is currently looking at.
* **Inline cell editing** (`submitEdit` + `editConfig`) on every stored field the tables show. Each cell edit
  is saved immediately through the bulk endpoint with a single ID and the row's version, so inline and bulk edits
  share one authorization path. The calculated Age Cohort column edits the date of birth it is calculated from, or
  the date of death of deceased participants (clearing it makes them living again), and names the date below the picker.
  The Populations column saves the populations added and removed.
* **Current venue columns.** The Participants and Activities tables also show the name, address, location, geographic
  area and type of the current home or venue (`currentVenue` in the list responses). The Participants table titles the
  name and address *Home* and *Home Address*. The name is a venue lookup: it
  replaces the venue of the current history record, keeping its date, or adds a first, undated record. The other
  columns edit the venue itself, through the venue endpoints, so every row sharing the venue changes; they are
  disabled while a row has no venue. Moves are recorded with *Set values on N…* or on the record's own pages, where
  the history is edited.
* **Links keep working.** CloudScape starts editing when a click reaches an editable cell, so links inside such
  cells (names, geographic area, email, phone) are wrapped in `CellLink`, which stops the click at the link: the
  link navigates, and a click elsewhere in the cell or on its pencil button edits.
* **Actions ▾** in the table header:
  * *Edit* opens the selected record's edit page, exactly like each row's Edit button (one row selected).
  * *Merge* opens the dialog for merging the selected record with another (one row selected), or the two
    selected records with each other, both pre-populated (two rows selected).
  * *Set values on N…* opens a modal of opt-in "Set <field>" checkboxes; only ticked fields change, on every
    selected record.
  * *Remove N…* asks for confirmation.

### API

```
PATCH /api/v1/{venues|participants|activities}/bulk
  { ids: uuid[1..500], changes: {...}, versions?: { [id]: number }, geographicAreaId?: uuid }
  → 200 { updated: number, items: Entity[] }

POST  /api/v1/{venues|participants|activities}/bulk-delete
  { ids: uuid[1..500], geographicAreaId?: uuid }
  → 200 { deleted: number }
```

Each call runs in one transaction and is all-or-nothing:

* 404 `NOT_FOUND` lists IDs that do not exist **or are outside the scope** (the two are indistinguishable,
  so out-of-scope records are not revealed).
* 409 `VERSION_CONFLICT` lists IDs whose version changed since the user loaded them.
* 403 `GEOGRAPHIC_AUTHORIZATION_DENIED` when a change would move a record to an area outside the scope
  (venue area, participant home venue, activity venue).
* 422 `REFERENCED_ENTITY` when deleting venues still referenced by participants or activities.

Changeable fields:

| Entity      | Inline                                                  | Set values on N…                                                |
|-------------|---------------------------------------------------------|-----------------------------------------------------------------|
| Venue       | name, address, geographic area, venue type              | geographic area, venue type                                     |
| Participant | name, email, phone, date of birth or death (through the Age Cohort column), populations | home venue (+ since date), add/remove populations, registration |
| Activity    | name, type, start date, end date, status                | status, activity type, end date, venue (+ since date)           |

Email cannot be set on more than one participant at once (it is unique). Moving a participant or activity
appends a history record (as the single-record forms do) rather than rewriting history. The inline venue lookup is the
exception: it corrects the current record.

### Associated records on view and edit pages

The tables of associated records on the view and edit pages of activities, participants and venues are
inline-editable too, for editors, with the same editors, validation, pencil buttons and `CellLink`-wrapped links
as the list pages. A view page and the matching edit page use the same table component, so a table edits alike on
both. The tables keep their row actions (*Edit* in a modal or embedded form, *Remove*); they have no selection,
bulk actions or context menu.

A row of these tables is either a **link record** (a venue-history record, an address-history record or an
assignment) or a record in its own right (an activity or participant, possibly nested in a link record). Each column
edits one of them:

| Page        | Table                        | Column → what it edits                                                                                     |
|-------------|------------------------------|------------------------------------------------------------------------------------------------------------|
| Activity    | Venue History                | Venue → the record's venue (lookup) · Address → the venue's address · Effective From → the record's date  |
| Activity    | Assigned Participants        | Participant → the assignment's participant (lookup) · Age Cohort, Populations, Email, Phone → the participant · Role, Joined, Left, Notes → the assignment |
| Participant | Address History              | Venue → the record's venue (lookup) · Address → the venue's address · Effective From → the record's date  |
| Participant | Activities                   | Activity (name), Type, Status → the activity · Role, Joined, Left, Notes → the assignment · Dates is read-only |
| Venue       | Associated Activities        | Activity Name, Type, Status → the activity                                                                 |
| Venue       | Participants with Home Here  | Name, Age Cohort, Populations, Email, Phone → the participant                                              |

The edit pages of activities and participants show the same Venue History / Address History and assignment tables
(the venue page has no tables of associated records on its edit page). As on the participant list, a participant's
populations have a column of their own instead of badges beside the name.

**Saving.**

* A record's own fields are saved through the bulk endpoint with a single ID and the record's version, exactly as
  on the list pages, so authorization and conflict detection are shared. The global geographic filter is **not**
  sent: it filters lists, and the record on a view page may well be outside it. The user's geographic
  authorization still applies.
* Link records are saved through their own endpoints (`PUT /activities/:id/venues/:historyId`,
  `PUT /participants/:id/address-history/:historyId`, `PUT /activities/:id/participants/assignments/:assignmentId`).
  An empty Effective From means *since the activity started* / *initial address*; an empty Joined or Left means the
  activity's start or end. Validation mirrors the server and the embedded forms: dates of a history must be unique
  (only one may be empty), and an assignment's period must lie within the activity and must not overlap another
  period of the same participant in the same role.
* After a save the cell stays busy until the table has reloaded, so it closes on the saved value. Other cached data
  showing the changed records is marked stale without being refetched, so the unsaved fields of an edit page are
  never reset. A failed save keeps the cell open with its value and shows the server's reason ("Not saved").
* On an edit page, link records are saved at once, like the embedded *Edit* form does. While **creating** a record,
  its link records are pending: inline edits change them in the form and are saved with it. Columns of other
  records (a participant's email, a venue's address) always save at once, as those records already exist.

**Changing an assignment's participant.** `PUT /activities/:id/participants/assignments/:assignmentId` also accepts
`participantId`. The participant must exist (404), and the period must not overlap another period of the new
participant in the assignment's role (400 `DUPLICATE_ASSIGNMENT`). The rest of the assignment (role, period, notes)
is kept. Undo restores the previous participant like any other change.

## Part 2 — Mapped import

Replaces the per-entity *Import CSV* buttons and their `POST /{entity}/import` endpoints (which required
UUIDs, could not express relationships, and did not apply geographic authorization) with an **Import** page
(`/import`), following Parsimony's parse → preview → commit flow.

### Wizard

1. **Upload** — pick what each row describes (Venues, Participants, Activities, or Activity participation)
   and a CSV file. The server parses it and returns the headers, sample values, a suggested mapping, and a
   guessed date order.
2. **Map columns** — one select per CSV column, offering the target fields for the chosen row type, grouped by
   record (e.g. *Participant*, *Home venue*, *Activity*, *Activity venue*, *Participation*), pre-filled from the
   suggestion (or from the last mapping used for the same headers). Options: date order, whether to update
   matched records, whether to create missing ones.
3. **Review** — a dry run of the whole import: totals per record type (created / updated / unchanged) and a
   per-row table of actions and errors. Nothing is written.
4. **Import** — the same run, committed in one transaction. Rows with errors can be skipped explicitly;
   otherwise any error rolls back everything. Imports cannot be undone, so the wizard asks for confirmation first.

### Row model

Target fields belong to **slots**. A row type offers a fixed set of slots:

| Row type              | Slots                                                                   |
|-----------------------|-------------------------------------------------------------------------|
| Venues                | venue                                                                   |
| Participants          | participant, homeVenue                                                  |
| Activities            | activity, activityVenue                                                 |
| Activity participation| participation, participant, homeVenue, activity, activityVenue          |

For each row, every slot with at least one non-empty mapped cell is resolved to a record:

1. If an ID column is mapped and filled, match by ID (this keeps exports round-trippable).
2. Otherwise match by natural key, only among records in scope and records created earlier in this import:
   * venue: name and/or address (case- and whitespace-insensitive)
   * participant: email; else name (+ date of birth when given)
   * activity: name (+ start date and activity type when given)

   More than one match is a row error ("ambiguous"), never a guess.
3. Matched primary records (venue/participant/activity) are updated with the row's non-empty values when
   *update matched records* is on. Blank cells never clear data. Referenced venues (home/activity venue) are
   matched but never modified.
4. Unmatched records are created when *create missing records* is on and their required fields are present.

Then the slots are linked: participant → home venue (new address-history record when it changed; the
*since* column sets `effectiveFrom`), activity → venue (same, for venue history), and participant + activity +
role (default *Participant*) → a participation period (`Assignment`) with optional joined/left dates.
Periods are validated against the activity's dates and must not overlap the same participant's periods in the
same role (the rules in `AssignmentService`). Populations are given by name and must already exist.

Lookups by name for configuration records (activity types, roles, populations) are global; geographic areas
by name are looked up only within scope and must be unambiguous. An area name that matches nothing becomes a
new **top-level** area (type from the optional *Geographic area type* column, default Neighbourhood) when missing
records may be created and the scope is unrestricted (no geographic restrictions and no global filter: the same
rule as creating a top-level area by hand). The area is created only when a venue in the row uses it, once per
name; later rows naming it match it.

### Values for all rows

The mapping step also takes **fixed values** (`fixed` in the request): one value for a field the file lacks or
leaves empty, such as an activity's start date or a venue's geographic area. They are added and removed one field
at a time (CloudScape `AttributeEditor`), each with an input suited to the field: area, activity type and role
pickers, a population multiselect, date pickers and lists for venue type and status. Only fields marked `fixable`
in the catalog are offered (`FIXABLE_FIELDS` in `import-fields.ts`).

A fixed value fills a field only where the row has no value, and only for records the row creates. Matching and
updates use the file's own values, so a fixed area never moves an existing venue and a fixed start date never
changes an existing activity. Role and Joined also identify the participation period, as a column would. Fixed
values are parsed and looked up once per run; any that cannot be used stop the import with a 400.

### Scope rules for import

* Only in-scope records can be matched, updated or linked to.
* New venues must be in an in-scope area, or in a new top-level area (unrestricted scope only).
* When a scope is in force, new participants need a home venue and new activities need a venue (otherwise
  the new record would be outside every area the user can see).
* An email that already belongs to a participant outside the scope is a row error.

### Two-phase rows and dry runs

Each row is first *planned* (all reads and validation, no writes), then *applied*. A row that fails planning
writes nothing, so the dry run predicts the commit faithfully. The dry run executes the real code inside a
transaction and rolls it back, so preview and commit cannot drift apart.

### API

```
GET  /api/v1/imports/fields                → field catalog (slots, labels, required, row types)
POST /api/v1/imports/parse    (multipart)  → { headers, rows: string[][], suggestedMapping, dateOrder }
POST /api/v1/imports/preview               → ImportReport  (dry run)
POST /api/v1/imports/commit                → ImportReport  (committed: true|false)
     body: { rowType, headers, rows, mapping: { [columnIndex]: fieldKey }, options, skipRows?, geographicAreaId? }
```

Limits: 10 MB file, 5,000 data rows. The import routes accept JSON bodies up to 25 MB.

### Export

Exports stay on the list pages, one per import row type: venues, participants, activities and, in the Activities
export button's dropdown, activity participation. Each has exactly the columns of the matching import template, in
the same order and with the same headers, plus the ID columns, so export → edit in a spreadsheet → import works
without manual mapping and updates the same records. `ExportService` takes the columns from the field catalog
(`fieldsFor`), so a field added there appears in both. Importing an unchanged export changes nothing.

Enums are written in words ("Public building"), dates as YYYY-MM-DD, and geographic areas by name, or by ID where
the name is not unique. In the participation export, participants living outside the caller's scope are given by ID,
name and email only. Headers of older exports are still recognised. The participant export now applies geographic restrictions (it previously ignored them).
