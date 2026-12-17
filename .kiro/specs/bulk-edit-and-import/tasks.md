# Inline editing of associated records — Tasks

Design: `design.md`, *Associated records on view and edit pages*. Requirements: web-frontend Requirement 33.

- [x] 1. Backend: change an assignment's participant
  - Accept `participantId` in `AssignmentUpdateSchema` and `UpdateAssignmentInput`
  - `AssignmentService.applyUpdate`: check the new participant exists; check overlap for the new participant
  - Unit tests in `assignment.service.test.ts`

- [x] 2. Frontend: shared mechanics
  - `useAssociatedEdits` (`components/bulk-edit/useAssociatedEdits.ts`): a Table `submitEdit` built from per-column
    save functions; waits for the table to reload; marks related caches stale without refetching; on failure notifies
    "Not saved" and keeps the cell open
  - `saveRecord`: a bulk update of one record with its version and no global geographic filter
  - `recordColumns.tsx`: edit configurations and changes for the participant (name, age cohort, email, phone) and
    activity (name, type, status) fields, shared with the list pages
  - `ParticipantPicker`; `RolePicker` that can open in a table cell

- [x] 3. Frontend: tables
  - `VenueHistoryTable`, used for activity venue history and participant address history
  - `AssignmentTable` (an activity's participants)
  - `ParticipantActivitiesTable` (a participant's activities)
  - `VenueActivitiesTable`, `VenueParticipantsTable`

- [x] 4. Frontend: pages
  - ActivityDetail and ActivityForm use `ActivityVenueHistoryTable` and `AssignmentTable`
  - ParticipantDetail and ParticipantForm use `AddressHistoryTable`; ParticipantDetail uses `ParticipantActivitiesTable`
  - VenueDetail uses `VenueActivitiesTable` and `VenueParticipantsTable`
  - Forms: link-record edits save at once when editing and change pending records when creating

- [x] 5. Tests
  - `useAssociatedEdits` and `saveRecord`
  - Each table: what each column saves, validation, read-only users
  - Forms: inline edits of pending records; an inline edit does not submit the page form
