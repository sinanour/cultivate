# Backup and Restore — Tasks

Design: `design.md`. Requirements: `requirements.md`.

- [x] 1. Format and storage
  - `parquet-table.ts`, `backup-store.ts`, `backup-schedule.ts`, `migrations.ts`
  - Unit tests: every type round-trips, batches, checksums, interrupted backups, retention, policy, due times, compatibility
  - _Requirements: 1, 2, 5.3_

- [x] 2. Database
  - `column-codecs.ts`, `postgres-database.ts`: snapshot, staging, replay, load, upgrade, replace
  - Tests on databases of their own: exact round trip, old schema with a data migration, future migrations, failure leaves
    live data alone, no pending migrations or drift afterwards
  - _Requirements: 1, 4, 5_

- [x] 3. Service and API
  - `backup.service.ts`, scheduler, `MaintenanceMiddleware`, `BackupRoutes`; MCP exclusions
  - Tests: full cycle over HTTP, sessions ended, roles, OAuth tokens refused, one operation at a time, 503 during restore
  - _Requirements: 2, 3, 4_

- [x] 4. Web app
  - `BackupService` (api), `BackupsPage`, policy form, list, restore dialog; navigation and home page
  - Tests for each
  - _Requirements: 2, 3, 4, 5.2_

- [x] 5. Deployment and documentation
  - `db_backups` in the Compose files, the deploy and rollback workflows; backend image start-up; tests
  - `docs/BACKUPS.md`, `docs/API_CONTRACT.md`, READMEs, configuration guide, spec index
  - _Requirements: 6_

- [x] 6. Hour and time zone of automatic backups
  - `hour` and `timeZone` in the policy, its validation, `backup-schedule.ts` and the policy form
  - Tests: each frequency, zones either side of UTC, both clock changes, catching up, policies stored without them
  - _Requirements: 2.1, 2.8, 2.9, 2.10, 2.11_

- [x] 7. Export and import
  - `backup-archive.ts`, `BackupStore.import`, `import.json`; retention and scheduling of imported backups
  - `GET /backups/:id/archive`, `POST /backups/import`, limits, audit log, MCP exclusions
  - Web app: *Download*, *Import* dialog, imported backups in the list and the restore dialog
  - nginx: upload size and buffering for the import path
  - Tests: round trip between two installations up to the restore; every way an archive can be invalid leaves the volume as it
    was; interrupted uploads; limits; retention; scheduling; roles; the web app's states
  - `docs/BACKUPS.md`, `docs/API_CONTRACT.md`, configuration
  - _Requirements: 3.5, 6.5, 7_
