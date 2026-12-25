# Backup and Restore — Requirements

## Introduction

Cultivate backs up its own database on a schedule administrators control, and lets them restore any of those backups
from the web app. Backups are *logical*: they hold rows, not database files, in compressed Apache Parquet. A backup can
therefore outlive the schema it was taken from, the PostgreSQL version it ran on and, with a loader for the new engine,
PostgreSQL itself.

## Glossary

- **Backup**: one directory on the Backup_Volume: a manifest and one Parquet file per table
- **Backup_Volume**: the storage backups are written to, separate from the database's data and socket volumes
- **Policy**: whether automatic backups are on, how often and at what hour they run, and how long backups are kept
- **Migration_History**: the `_prisma_migrations` table, which says which schema version the data belongs to
- **Safety_Backup**: the backup taken automatically just before a restore
- **Staging_Database**: a temporary database in which a restore rebuilds and upgrades a backup
- **Maintenance_Mode**: the state in which the API refuses requests because a restore is replacing the data

## Requirements

### Requirement 1: Logical, portable backups

**User Story:** As an administrator, I want backups that do not depend on the database's internals, so that they stay useful across upgrades.

1. EACH Backup SHALL contain every table of the application's schema, including the Migration_History
2. EACH table SHALL be written as a Parquet file with GZIP compression, readable by any Parquet tool
3. A Backup SHALL be a consistent snapshot: all tables as they were at one moment, while users keep working
4. EVERY value SHALL survive backup and restore exactly, including microsecond timestamps, decimals, JSON nulls, arrays and binary data
5. EACH Backup SHALL carry a manifest naming its format version, source engine and version, applied migrations and, per table, the columns with engine-neutral types, the row count and a SHA-256 checksum
6. Views, indexes and constraints SHALL NOT be stored: the migrations recreate them
7. A Backup SHALL appear in the list only once complete; an interrupted one SHALL leave nothing behind that could be mistaken for a Backup
8. Tables SHALL be read and written in batches, so memory use does not grow with the size of a table

### Requirement 2: Backup policy

**User Story:** As an administrator, I want to choose how often and at what hour backups run, and how long they are kept, so that I can balance safety and storage and avoid busy hours.

1. THE default Policy SHALL be automatic, daily at 00:00 UTC, with 7 days of retention, without any set-up
2. Administrators SHALL be able to turn automatic backups off, choose hourly, 6-hourly, 12-hourly, daily or weekly backups, and set retention from 1 to 3650 days
3. WHEN a scheduled backup was missed, such as while the server was off, THE System SHALL take one as soon as it runs again
4. WHEN a scheduled backup fails, THE System SHALL show administrators the failure and retry within 15 minutes
5. AFTER each successful scheduled backup, THE System SHALL delete Backups of every kind older than the retention period
6. THE System SHALL never delete the newest Backup because of its age
7. THE Policy SHALL be stored on the Backup_Volume, so that restoring an old Backup does not bring back an old Policy
8. Administrators SHALL be able to choose the hour (00:00 to 23:00) and the time zone of automatic backups. Daily backups SHALL run at that hour, weekly ones on Mondays at that hour, and 6- and 12-hourly ones at that hour and at every 6 or 12 hours from it. Hourly backups SHALL run on every hour, whatever the hour chosen
9. THE hour SHALL stay the same on the clocks of that time zone when they change for daylight saving time, with exactly one backup for each scheduled time, also on days that skip or repeat the hour
10. THE web app SHALL show at which times of day the chosen Policy runs
11. A stored Policy without an hour or time zone SHALL be read as 00:00 UTC

### Requirement 3: Managing backups

**User Story:** As an administrator, I want to see and manage backups, so that I know what I could go back to.

1. THE web app SHALL list Backups with when, why and by whom each was taken, its size and row count, and whether it can be restored
2. Administrators SHALL be able to take a Backup at any time and delete a Backup, after confirming
3. THE web app SHALL show when the next automatic backup is due
4. ONLY administrators signed in to the web app SHALL use backups; connected apps (MCP) SHALL NOT, whatever their scopes
5. Policy changes, manual backups, deletions and restores SHALL be recorded in the audit log
6. ONLY one backup or restore SHALL run at a time; a second request SHALL be refused with 409

### Requirement 4: Restore

**User Story:** As an administrator, I want to return the system to a particular backup, so that I can recover from mistakes or loss.

1. BEFORE a restore starts, THE web app SHALL say what will happen and require the administrator to type a confirmation
2. A restore SHALL first take a Safety_Backup, and SHALL stop if that fails
3. A restore SHALL replace all application data with the Backup's, or change nothing: any failure SHALL leave the live data as it was
4. A restore SHALL refuse a Backup whose files do not match their checksums or row counts
5. DURING a restore the API SHALL answer other requests with 503 and `Retry-After`
6. THE administrator SHALL be able to follow the restore to its end, although it signs them out
7. AFTER a restore every user SHALL have to sign in again and every connected app to reconnect, so that access withdrawn after the Backup was taken does not come back
8. A new installation with an existing Backup_Volume SHALL be able to restore from it, with no other information

### Requirement 5: Schema changes

**User Story:** As an administrator, I want to restore backups taken before an upgrade, so that upgrading does not make my backups worthless.

1. WHEN a Backup comes from an older schema, THE restore SHALL apply the migrations made since, including those that transform data, to the Backup's data
2. THE web app SHALL say before a restore that the Backup will be upgraded, and by how many migrations
3. WHEN a Backup contains migrations this version of Cultivate does not have, THE System SHALL refuse to restore it and say why
4. WHEN a Backup has columns that its own migrations do not produce, THE restore SHALL fail rather than drop data silently
5. A Backup taken on one PostgreSQL major version SHALL be restorable on another

### Requirement 6: Deployment

**User Story:** As an operator, I want backups on their own volume, so that losing the database does not lose the backups.

1. THE container deployment SHALL have a `db_backups` volume, distinct from `db_data` and `db_socket`, mounted in the backend container only
2. THE volume SHALL be a directory on the host, so that it can be copied elsewhere
3. THE backend container SHALL be able to write to the volume without manual set-up, and SHALL still run the application as `apiuser`
4. `BACKUP_DIR` SHALL set the directory outside containers
