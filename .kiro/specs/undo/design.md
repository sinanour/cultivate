# Undo — Design

## Behaviour

* Editors and administrators can undo **their own most recent change**: with *Undo* in the top navigation (beside
  *Import*) or with Command-Z / Control-Z. There is one level and no redo. *Undo* is disabled when there is nothing to
  undo or the app is offline; its tooltip names the change.
* A change is whatever the user did in one step: an inline cell edit, *Set values on N…*, *Remove N…*, a merge, or
  everything one form save sends (`asOneChange`).
* The change is remembered on the server, per user, until the next one. It survives page reloads and works from any tab.
* The shortcut is ignored while a text field has the focus (the browser's own undo applies) and while a modal is open.
  On edit pages, undoing asks first, as it reloads the form.
* Undoing is all or nothing. If any affected record was changed since, or a created record is now in use, nothing is
  undone, the user is told, and the change can no longer be undone.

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

* Requests with the same `X-Change-Group` header are combined into one change.
* Failing to record never fails the request; it leaves nothing to undo.
* Changing a user's role or areas discards what that user could undo, so undoing cannot bypass new restrictions.
* `undo_records` holds the previous content of deleted records until the user's next change.

**Adding an API route that changes data?** Add it to `ROUTES`, as undoable or as `final`. A test fails otherwise. For a
`final` route, the web app must ask for confirmation and say that it cannot be undone.

The API is described in `docs/API_CONTRACT.md`.
