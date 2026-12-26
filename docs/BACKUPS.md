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

**Download**, in the menu beside *Restore*, saves a backup as one file (`cultivate-backup-….tar.gz`). **Import** adds such a file
to the list, on this or another installation. See [Moving data to another installation](#moving-data-to-another-installation).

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

## Moving data to another installation

1. On the first system, take a backup with **Back up now**, then choose **Download** in its menu.
2. On the other system, which must run the same version of Cultivate or a newer one, choose **Import** and select the file.
3. The backup is now in the list, marked as imported. Nothing else has changed yet.
4. **Restore** it. This *replaces* all data on the other system, including users and passwords; it does not merge the two.
5. Sign in with an account of the first system. If you have none, restart the backend: it sets the root administrator's
   password from the configuration each time it starts.

The file is checked while it is uploaded, and is only added if it is whole: all tables present and unchanged since the backup
was taken. Anything else is refused with the reason, and deleted. The checks do not tell who made a file, and restoring one
gives its accounts access, so only import files from a system you trust.

- **The file holds all personal data and password hashes, unencrypted.** Send it safely, and delete it when you are done.
  Downloads and imports are recorded in the audit log.
- Imported backups are kept for as long as others, counted from the day of the import.
- A backup of a newer version is listed, but can only be restored after Cultivate is updated.
- Files up to 1 GB are accepted. `BACKUP_IMPORT_MAX_MB` changes that. For larger ones, copy the directory as below.
- `tar -czf backup.tar.gz -C db_backups 20261225T000000Z-manual-1f2e3d4c` makes the same file on a server.

## Moving to a new server, or recovering from a lost one

If the old server still runs, moving a downloaded backup as above is simpler. Otherwise, with access to the servers' disks:

1. Install Cultivate, the same version as before or a newer one.
2. Copy the backup directories into the new server's `db_backups` directory. They must belong to UID 1001.
3. Sign in as the root administrator (`SRP_ROOT_ADMIN_EMAIL`), open **Backups** and restore one.
4. Sign in again with an account from the backup. If you cannot, restart the backend: it sets the root administrator's
   password from the configuration each time it starts.

This also works between PostgreSQL major versions: take a backup, start with an empty data directory on the new version, and
restore.

## What is in a backup

A directory with `manifest.json` and one Parquet file per table, compressed with GZIP. Imported ones also have `import.json`,
which says when and by whom. Any Parquet tool can read them,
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
| *This is not a valid backup. …* | The imported file is not a backup, or was damaged on the way. Download it again |
| *This backup is in the list already* | Remove the one in the list first, if you want to import it again |
| *The backup is larger than … MB* | Raise `BACKUP_IMPORT_MAX_MB`, or copy the directory instead |
| An import fails with *413* or a lost connection | A reverse proxy in front of Cultivate limits uploads |

A failed automatic backup is shown on the page and tried again every 15 minutes. Details are in the backend's log.
