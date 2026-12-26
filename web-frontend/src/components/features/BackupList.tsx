import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Box from '@cloudscape-design/components/box';
import ButtonDropdown from '@cloudscape-design/components/button-dropdown';
import Header from '@cloudscape-design/components/header';
import Popover from '@cloudscape-design/components/popover';
import SpaceBetween from '@cloudscape-design/components/space-between';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import Table from '@cloudscape-design/components/table';
import { BackupService, type Backup } from '../../services/api/backup.service';
import { useNotification } from '../../hooks/useNotification';
import { backupFileName, BACKUP_KINDS, BACKUPS_QUERY_KEY, formatBytes } from '../../utils/backup.utils';
import { downloadBlob } from '../../utils/csv.utils';
import { formatDateTime } from '../../utils/date.utils';
import { ConfirmationDialog } from '../common/ConfirmationDialog';
import { ResponsiveButton } from '../common/ResponsiveButton';
import { ImportBackupDialog } from './ImportBackupDialog';

interface BackupListProps {
  backups: Backup[];
  loading: boolean;
  /** Whether the server is taking or restoring a backup, which allows no other changes */
  busy: boolean;
  onRestore: (backup: Backup) => void;
}

/** The backups, with ways to take, restore, download, import and remove them. */
export function BackupList({ backups, loading, busy, onRestore }: BackupListProps) {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useNotification();
  const [removing, setRemoving] = useState<Backup | null>(null);
  const [importing, setImporting] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: BACKUPS_QUERY_KEY });

  const start = useMutation({
    mutationFn: () => BackupService.startBackup(),
    onError: (error: Error) => showError(error.message || 'The backup could not be started'),
    onSettled: refresh,
  });

  const remove = useMutation({
    mutationFn: (backup: Backup) => BackupService.deleteBackup(backup.id),
    onSuccess: () => showSuccess('Backup removed'),
    onError: (error: Error) => showError(error.message || 'The backup could not be removed'),
    onSettled: refresh,
  });

  const download = useMutation({
    mutationFn: async (backup: Backup) => downloadBlob(await BackupService.downloadBackup(backup.id), backupFileName(backup.id)),
    onError: (error: Error) => showError(error.message || 'The backup could not be downloaded'),
  });

  return (
    <>
      <Table
        items={backups}
        trackBy="id"
        loading={loading}
        loadingText="Loading backups"
        wrapLines={false}
        header={
          <Header
            counter={`(${backups.length})`}
            description="Restoring a backup returns all data to what it was then."
            actions={
              <SpaceBetween direction="horizontal" size="xs">
                <ResponsiveButton mobileIcon="upload" onClick={() => setImporting(true)}>
                  Import
                </ResponsiveButton>
                <ResponsiveButton
                  mobileIcon="add-plus"
                  variant="primary"
                  loading={busy || start.isPending}
                  onClick={() => start.mutate()}
                >
                  Back up now
                </ResponsiveButton>
              </SpaceBetween>
            }
          >
            Backups
          </Header>
        }
        columnDefinitions={[
          { id: 'createdAt', header: 'Taken', cell: (backup) => formatDateTime(backup.createdAt), isRowHeader: true },
          { id: 'kind', header: 'Kind', cell: (backup) => <Kind backup={backup} /> },
          { id: 'createdBy', header: 'By', cell: (backup) => backup.createdBy ?? '—' },
          { id: 'rows', header: 'Records', cell: (backup) => backup.rows.toLocaleString() },
          { id: 'bytes', header: 'Size', cell: (backup) => formatBytes(backup.bytes) },
          { id: 'compatibility', header: 'Restorable', cell: (backup) => <Restorable backup={backup} /> },
          {
            id: 'actions',
            header: 'Actions',
            minWidth: 200,
            cell: (backup) => (
              <ButtonDropdown
                expandToViewport
                ariaLabel={`More actions for the backup of ${formatDateTime(backup.createdAt)}`}
                mainAction={{
                  text: 'Restore',
                  disabled: busy || backup.compatibility.status === 'INCOMPATIBLE',
                  onClick: () => onRestore(backup),
                }}
                items={[
                  {
                    id: 'download',
                    text: download.isPending ? 'Downloading…' : 'Download',
                    iconName: 'download',
                    disabled: download.isPending,
                  },
                  { id: 'remove', text: 'Remove', iconName: 'remove', disabled: busy },
                ]}
                onItemClick={({ detail }) => (detail.id === 'download' ? download.mutate(backup) : setRemoving(backup))}
              />
            ),
          },
        ]}
        empty={
          <Box textAlign="center" color="inherit" padding="s">
            There are no backups yet.
          </Box>
        }
      />
      <ConfirmationDialog
        visible={removing !== null}
        title="Remove backup"
        message={removing ? `Remove the backup of ${formatDateTime(removing.createdAt)}? This cannot be undone.` : ''}
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={() => {
          if (removing) remove.mutate(removing);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
      {importing && (
        <ImportBackupDialog
          onClose={() => {
            setImporting(false);
            void refresh();
          }}
        />
      )}
    </>
  );
}

function Kind({ backup: { kind, imported } }: { backup: Backup }) {
  if (!imported) return BACKUP_KINDS[kind];
  return (
    <Popover
      triggerType="text"
      dismissButton={false}
      renderWithPortal
      content={`Imported by ${imported.by} on ${formatDateTime(imported.at)}`}
    >
      {BACKUP_KINDS[kind]}, imported
    </Popover>
  );
}

function Restorable({ backup: { compatibility } }: { backup: Backup }) {
  if (compatibility.status === 'CURRENT') return <StatusIndicator>Yes</StatusIndicator>;
  const upgrade = compatibility.status === 'UPGRADE';
  return (
    <Popover
      triggerType="text"
      dismissButton={false}
      renderWithPortal
      content={
        upgrade
          ? 'It is from an earlier version of Cultivate. Restoring it also updates its data to this version.'
          : compatibility.reason
      }
    >
      <StatusIndicator type={upgrade ? 'info' : 'error'}>{upgrade ? 'Yes, with an update' : 'No'}</StatusIndicator>
    </Popover>
  );
}
