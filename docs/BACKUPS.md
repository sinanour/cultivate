# Backups

Cultivate backs itself up every day and keeps backups for 7 days, without any set-up. Administrators manage this in the
web app under **Administration → Backups**.

## In the web app

**Policy.** Turn automatic backups on or off, and choose how often they run (hourly to weekly), at what hour, and for how many
days backups are kept. The default is every day at 00:00 UTC.

- The hour is in the time zone you choose, and stays the same when clocks change there. Weekly backups run on Mondays. For
  every 6 or 12 hours, the hour is one of the times: the form shows them all.
- A backup that was missed, such as while the server was off, is taken as soon as it runs again. For the same reason, one may
  be taken right after you change the hour, if the new time has already passed since the last backup.
- After each automatic backup, all backups older than the limit are deleted, including manual ones; the newest is always
  kept. While automatic backups are off, nothing is deleted.

**Back up now** takes a backup at once, for example before a large import.

**Restore** returns *all* data to what it was when the backup was taken:

1. The current data is backed up first (listed as *Before a restore*), so you can return to it.
2. Nobody can use Cultivate until the restore is finished.
3. Everyone then signs in again, with the password they had at that time. Connected apps have to be connected again.

If anything goes wrong, the data stays as it was before the restore.

Backups from an earlier version of Cultivate are updated to the current version as they are restored. Backups from a *newer*
version cannot be restored: update Cultivate first.

The backup policy itself is not part of a backup, so a restore does not change it.

## Where backups are kept

| Installation | Directory on the host |
|---|---|
| Deployed to Linux | `/opt/cultivate/volumes/db_backups` |
| Deployed to macOS | `/Users/<user>/cultivate/volumes/db_backups` |
| Compose file run directly | `BACKUP_VOLUME_PATH`, by default `deployment/volumes/db_backups` |
| Development | `BACKUP_DIR`, by default `backend-api/backups` |

This directory is separate from the database's, but usually on the same disk. **Copy it to another machine regularly**: it is
the only protection against losing the disk. Copy whole directories, not those starting with `.tmp-`, which are still being
written. For example:

```bash
rsync -a --exclude '.tmp-*' /opt/cultivate/volumes/db_backups/ backup-host:/srv/cultivate-backups/
```

Backups contain all personal data and password hashes, and are not encrypted. Protect the copies as you would the database.

## Moving to a new server, or recovering from a lost one

1. Install Cultivate, the same version as before or a newer one.
2. Copy the backup directories into the new server's `db_backups` directory.
3. Sign in as the root administrator (`SRP_ROOT_ADMIN_EMAIL`), open **Backups** and restore one.
4. Sign in again with an account from the backup. If you cannot, restart the backend: it sets the root administrator's
   password from the configuration each time it starts.

This also works between PostgreSQL major versions: take a backup, start with an empty data directory on the new version, and
restore.

## What is in a backup

A directory with `manifest.json` and one Parquet file per table, compressed with GZIP. Any Parquet tool can read them,
without Cultivate or PostgreSQL:

```sql
-- DuckDB
SELECT name, "createdAt" FROM 'db_backups/20261225T000000Z-scheduled-1f2e3d4c/tables/participants.parquet';
```

The format, and what restoring into another database engine would take, are described in
`.kiro/specs/backup-and-restore/design.md`.

## When something fails

| Message | Cause |
|---|---|
| `EACCES` / `permission denied` | The backend cannot write to the directory. It must belong to UID 1001 in the container |
| `ENOSPC` / `no space left` | The disk is full. Remove backups, or shorten retention |
| *…may not create (CREATEDB)* | Restoring uses a temporary database. Run `ALTER ROLE <user> CREATEDB` |
| *The backup is damaged* | A file is missing or changed. Copy the backup again, or use another |
| *…database changes this version does not have* | The backup is from another version of Cultivate |

A failed automatic backup is shown on the page and tried again every 15 minutes. Details are in the backend's log.
