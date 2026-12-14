# Saved Reports — Design

Saved filters for the Engagement and Growth analytics reports.

## Behaviour

* The **saved report bar** at the top of *Filters and Grouping* lists the user's own reports, those shared with them and
  public ones. Choosing one shows its filters and runs it.
* A report holds the time range (absolute, relative or none), the filters and the grouping; for Growth also the time
  period. Relative ranges are calculated each time the report runs.
* The **region filter** is not part of a report. It applies to the whole app and stays as the user set it, so one report
  can be run for any region.
* When the filters differ from the open report, it is marked *Modified*. *Save* stores the change, *Save as new* creates
  another report, *Discard changes* goes back to the saved one and runs it. Filters can be saved without running them.
* *Clear All* also closes the report. *None* in the list closes it and keeps the filters.
* Creating, changing and removing reports can be undone (see `.kiro/specs/undo/design.md`).

## Ownership and access

Ownership (`ownerId`) never changes and is separate from access, which the owner grants: `isPublic` lets everyone view,
and shares let named users view or edit. The two are independent, so a public report can have named editors.

| | Run | Change name and filters | Share, make public, remove |
|---|---|---|---|
| Owner | ✓ | ✓ | ✓ |
| Shared, can edit | ✓ | ✓ | |
| Shared, can view; public | ✓ | | |

* Creating and changing takes the EDITOR or ADMINISTRATOR role. READ_ONLY and PII_RESTRICTED users can only run reports,
  even if one was shared with them for editing or they owned it before their role changed.
* Administrators have no special access: private reports are private.
* Reports a user has no access to are reported as not found.
* Removing a user's account removes their reports, including shared and public ones.

## Data

`saved_reports` (unique on owner, type and name) and `saved_report_shares`. The filter is JSON, validated per type of
report in `backend-api/src/utils/saved-report.schemas.ts`. It refers to records by **ID**, so renaming a record does not
break a report.

* The API returns the names for those IDs in `filterNames`, **resolved for the viewer**: venues outside the user's areas,
  and all venues for PII_RESTRICTED, are left out. So are records that were removed or merged away. The web app ignores
  such values and warns that the results may include more than intended.
* Running a report uses the normal analytics endpoints, so everyone only sees the data they are authorized for.
* `version` rises with every change, including changes to the shares only. This detects conflicting edits, and stops a
  former editor from undoing a change after losing access.

## Web app

* `useSavedReports` holds the open report and its actions; `SavedReportsBar` and `SavedReportModal` show them.
* `useReportFilterProperties` defines the filters of both dashboards and maps the names in filter tokens to IDs.
* URL: `?report=<id>` opens and runs the report as it is now. After running it with unsaved changes, the URL also has the
  usual `filter_*` parameters and `reportModified=true`, so that reloading keeps them.

The API is described in `docs/API_CONTRACT.md`.
