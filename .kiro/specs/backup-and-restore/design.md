# Backup and Restore — Design

Requirements: `requirements.md`. Administrator guide: `docs/BACKUPS.md`.

## Overview

```
 BackupsPage ──/api/v1/backups──▶ BackupRoutes ──▶ BackupService ──┬──▶ BackupStore ───────▶ Backup_Volume
                                                      ▲            │     manifests, policy, retention
                              BackupScheduler ────────┘            └──▶ PostgresDatabase ──▶ PostgreSQL
                               every minute                              snapshot, staging, replace
```

| Module (`backend-api/src/services/backup/`) | Responsibility | Knows PostgreSQL |
|---|---|---|
| `backup.types.ts` | Manifest, policy, operation | no |
| `parquet-table.ts` | One table to and from a Parquet file | no |
| `backup-store.ts` | The volume: list, publish, verify, prune, policy | no |
| `backup-schedule.ts` | When the next backup is due | no |
| `migrations.ts` | The app's migrations; whether a backup can be restored | no |
| `column-codecs.ts` | SQL to read and write each engine-neutral type | yes |
| `postgres-database.ts` | Snapshot and restore | yes |
| `backup.service.ts` | One operation at a time, safety backup, maintenance, audit | no |

## Decisions

### Everything about backups lives on the volume, nothing in the database

The database is what a restore replaces. A table of backups would lose every backup taken after the one being restored,
and a policy table would bring back an old retention period, which could then delete newer backups. The manifests are
the list, and `settings.json` is the policy. It also means that a new server needs only the volume. The feature adds no
tables.

### Restore by replaying migrations

Matching old columns to new ones by name cannot repeat what a migration did to the data. For example,
`20261217000000_saved_report_all_time` rewrites JSON inside `saved_reports`. So a restore rebuilds the schema *as it was*,
loads the rows, and lets the later migrations do to them what they did to the live data:

1. Check every file's SHA-256 against the manifest.
2. Create a Staging_Database and run the backup's own migrations in it, in the order they were applied.
3. Empty its tables (migrations may insert rows) and load the Parquet files, including `_prisma_migrations`.
4. Run the app's remaining migrations, recording each in `_prisma_migrations` as Prisma does.
5. In **one transaction** on the live database: truncate the application's tables, copy the rows from staging, invalidate
   sessions, commit.
6. Drop the Staging_Database.

Until step 5 the live database is not touched, and step 5 is atomic. Every restore takes this path, whether or not the
schema changed, so there is no rarely-used branch.

**Why a staging database?** Replaying in one transaction on the live schema was tried first and does not work:
PostgreSQL 16 refuses to use an enum value in the transaction that added it (`20260128…` creates `UserRole`,
`20260208…` extends it). A staging *schema* does not work either: `pg_trgm` lives in `public`, and putting `public` on
the search path would let a migration reach live tables. The database role therefore needs `CREATEDB`; the deployment's
`apiuser` and the local development user have it.

**Why copy rows instead of renaming the databases?** A rename needs every connection closed and loses database-level
settings and grants. Copying keeps the live schema, and with it Prisma's connection pool, valid.

The live `_prisma_migrations` is not replaced: it describes the live schema, which a restore does not change. By step 5
the staging history names the same migrations. A restore refuses to start if the live schema lacks any of the app's.

### Constraints while loading

Tables no migration creates are backed up too, but a restore leaves the live ones alone and logs that it did.

Foreign keys are dropped before loading and added back after, in the same transaction. This handles tables that refer to
themselves (`geographic_areas`) without superuser rights, and adding them back checks every row.

## Backup format (version 1)

```
<BACKUP_DIR>/
  settings.json                          the policy; absent until changed
  20261225T000000Z-scheduled-3f2a/       <UTC time>-<kind>-<random>
    manifest.json
    tables/users.parquet …
  .tmp-…/                                a backup being written; renamed when complete, removed at start-up
```

```json
{
  "formatVersion": 1,
  "id": "20261225T000000Z-scheduled-3f2a",
  "kind": "SCHEDULED",
  "createdAt": "2026-12-25T00:00:00.000Z",
  "createdBy": null,
  "engine": { "name": "postgresql", "version": "15.10" },
  "migrations": ["20260128020732_init", "…"],
  "tables": [{
    "name": "users", "file": "tables/users.parquet", "rows": 12, "bytes": 2048, "sha256": "…",
    "columns": [{ "name": "id", "type": "string", "nullable": false, "nativeType": "text" }]
  }]
}
```

`kind` is `SCHEDULED`, `MANUAL` or `PRE_RESTORE`. `createdBy` is the administrator's email.

| Type | PostgreSQL | Parquet |
|---|---|---|
| `string` | text, enums, UUIDs and any type not listed | BYTE_ARRAY, UTF8 |
| `boolean` | boolean | BOOLEAN |
| `int32` / `int64` | smallint, integer / bigint | INT32 / INT64 |
| `double` | real, double precision | DOUBLE |
| `decimal` | numeric | UTF8, as decimal text: binary floating point would round it |
| `timestamp` / `timestamptz` | the same | INT64, TIMESTAMP(MICROS), UTC-adjusted only for `timestamptz` |
| `date` | date | INT32, DATE |
| `json` | json, jsonb | UTF8, the database's own text: few tools read Parquet's JSON type |
| `list` | arrays | UTF8, as a JSON array |
| `binary` | bytea | BYTE_ARRAY |

`nativeType` is informative. Row groups hold 10,000 rows. The snapshot is a `REPEATABLE READ, READ ONLY` transaction read
through cursors. The library is `hyparquet` / `hyparquet-writer`: plain JavaScript, so the Alpine image needs no native
module. GZIP is Node's zlib.

### Moving to another database engine

The files do not depend on PostgreSQL; its migrations do. To restore into another engine, implement `BackupDatabase`
(`snapshot`, `restore`) for it: rebuild at the point where the two migration histories meet, load by table and column
name, then migrate forward. Until that exists, a backup from another engine is refused, not guessed at.

## Compatibility

Compared by migration name, against `prisma/migrations`:

| Backup | Status | Result |
|---|---|---|
| Same migrations as the app | `CURRENT` | restorable |
| A subset | `UPGRADE` (+ pending count) | restorable, then migrated |
| Has a migration the app lacks | `INCOMPATIBLE` | refused: made by another version of Cultivate |
| Newer `formatVersion`, or another engine | `INCOMPATIBLE` | refused |

If the migration history is ever squashed, backups from before need the last release that has the old history: restore
there, then upgrade.

## Schedule and retention

The policy has an `hour` (0 to 23) and an IANA `timeZone`, by default 0 and `UTC`. Backups are due at fixed times on the
clocks there: daily at the hour, weekly on Monday at the hour, every 6 or 12 hours counted from it. Hourly backups run on
each UTC hour. A UTC hour alone would move by an hour, for those who chose it, whenever their clocks change. Where clocks
skip the hour the backup runs when it would have been (02:00 becomes 03:00); where they repeat it, the first time.
`backup-schedule.ts` does this with `Intl`, which has the time zone data. A backup is due
when no scheduled backup exists since the last such time. This needs no stored state, does not drift, and catches up after
downtime. A failure is retried after 15 minutes. Retention runs after each scheduled backup and never removes the newest
backup. With automatic backups off, nothing is deleted.

## Operations and maintenance

One operation runs at a time, in memory: `{ id, type, state, stage, backupId, error, startedAt, finishedAt }`. Starting one
returns 202; clients poll.

A restore turns on Maintenance_Mode (`MaintenanceMiddleware`, before authentication, since authentication reads the
database): new requests get 503 `MAINTENANCE`, and the restore waits up to 10 seconds for running ones. Only `/health`
and the operation endpoint stay open. That endpoint takes no token, because a restore invalidates all of them; its random
UUID is the authorization, and it says nothing about the data.

After the rows are copied, in the same transaction, every user's `lastInvalidationTimestamp` becomes the current time. The
existing checks then refuse earlier session tokens, refresh tokens and OAuth grants. Pending OAuth requests are deleted.

A server that stops during a restore rolls back; the leftover Staging_Database is dropped at the next start.

## API (administrators, session tokens only)

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/backups` | `{ settings, nextBackupAt, lastFailure, operation, backups }` |
| `PUT /api/v1/backups/settings` | `{ enabled, frequency, hour, timeZone, retentionDays }` |
| `POST /api/v1/backups` | Take a backup: 202 with the operation |
| `DELETE /api/v1/backups/:id` | Delete: 204 |
| `POST /api/v1/backups/:id/restore` | Restore: 202 with the operation |
| `GET /api/v1/backups/operations/:id` | The operation's state; no token |

Errors: 409 `BACKUP_BUSY`, 409 `BACKUP_INCOMPATIBLE`, 404 `NOT_FOUND`, 503 `MAINTENANCE`. The routes are excluded from
MCP. They are not in the undo recorder: they do not change individual records, and a restore brings back the undo
records that belong to its data.

## Web app

`/backups`, under *Administration*: the policy, then the list with *Back up now*, *Restore* and *Remove*. The restore dialog
explains the consequences, asks for the word `restore`, then follows the operation and ends at sign-in.

## Deployment

`db_backups` is a host directory beside `db_data` (`BACKUP_VOLUME_PATH` when running the Compose file directly), mounted at
`/var/lib/cultivate/backups`. A new host directory belongs to whoever created it, so the backend image starts as root, gives
the directory to `apiuser` if needed, and drops to `apiuser` before running anything else, as the PostgreSQL image does.

The AWS stack is unchanged: Aurora has its own backups. Backups there would need a shared file system and a single
scheduler, as the operation lock is per process.

## Security

Backups contain everything, including password hashes and personal data. Files are created readable by the owner only.
Backup IDs are matched against a strict pattern before they become paths. Backups are not encrypted; encrypt the host's
disk, and any copies.
