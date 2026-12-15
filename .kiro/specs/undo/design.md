# Undo — Design

## Behaviour

* Editors and administrators can undo **their own most recent change**: with *Undo* in the top navigation (beside
  *Import*) or with Command-Z / Control-Z. Once undone, the same item becomes *Redo* (with the icon mirrored), and
  Command-Shift-Z / Control-Shift-Z redoes the change; after a redo it is *Undo* again. There is one level of each, and
  the next change discards the redo. The item is disabled when there is nothing to undo or redo or the app is offline;
  its tooltip names the change.
* A change is whatever the user did in one step: an inline cell edit, *Set values on N…*, *Remove N…*, a merge, or
  everything one form save sends (`asOneChange`).
* The change is remembered on the server, per user, until the next one. It survives page reloads and works from any tab.
* The shortcuts are ignored while a text field has the focus (the browser's own undo and redo apply) and while a modal
  is open. On edit pages, undoing and redoing ask first, as they reload the form.
* Undoing and redoing are all or nothing. If any affected record was changed since, or a created record is now in use,
  nothing is changed, the user is told, and the change can no longer be undone or redone.

| Can be undone | Cannot be undone (asks for confirmation, then leaves nothing to undo) |
|---|---|
| Create, update, remove: venues, participants, activities, geographic areas, populations, participant roles, activity types and categories | CSV imports (Import page and geographic areas): any number of records of every kind |
| Participation, venue history, home address history, population memberships | User accounts, their authorization rules, and the user's own profile: passwords, permissions and sessions |
| Bulk edits and bulk removes; all merges | |
| Saved reports, including who they are shared with | |

## How it works

`UndoRecorderMiddleware` is mounted on `/api/v1` and wraps the routes in its `ROUTES` table. It snapshots the rows that
make up the affected records before the handler runs and again before the response is sent, and stores the difference in
`undo_records` (one row per user: `{ table, id, before, after }[]` with whole rows as JSON). Because it works on rows,
cascading deletes and merges need no code of their own.

`UndoService.undo` runs in one transaction: lock the rows, check that each still equals `after`, and put `before` back.
Record versions keep rising rather than going back, so a page showing the undone state cannot save over the restored one.

Undoing then stores, in the same transaction, the rows the undo itself touched (`before` = as the change left them,
`after` = as restored) with `undone` set, under a new ID. Redoing is undoing that record, with the same checks, and stores
its inverse again with `undone` cleared. The user's next change replaces the record, which discards the redo.

* Requests with the same `X-Change-Group` header are combined into one change.
* Failing to record never fails the request; it leaves nothing to undo.
* Changing a user's role or areas discards what that user could undo, so undoing cannot bypass new restrictions.
* `undo_records` holds the previous content of deleted records until the user's next change.

**Adding an API route that changes data?** Add it to `ROUTES`, as undoable or as `final`. A test fails otherwise. For a
`final` route, the web app must ask for confirmation and say that it cannot be undone.

The API is described in `docs/API_CONTRACT.md`.
