import { useEffect, useState } from 'react';
import Alert from '@cloudscape-design/components/alert';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import FormField from '@cloudscape-design/components/form-field';
import Input from '@cloudscape-design/components/input';
import Modal from '@cloudscape-design/components/modal';
import SpaceBetween from '@cloudscape-design/components/space-between';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import { BackupService, type Backup, type BackupOperation } from '../../services/api/backup.service';
import { useAuth } from '../../hooks/useAuth';
import { formatDateTime } from '../../utils/date.utils';

const CONFIRMATION = 'restore';
const POLL_MS = 1000;

interface RestoreBackupDialogProps {
  backup: Backup;
  onClose: () => void;
}

/**
 * Confirms a restore, then follows it to its end. While it runs the server refuses everything else, and when it is done
 * nobody is signed in any more, so the dialog can only be left by signing in again, or after a failure.
 */
export function RestoreBackupDialog({ backup, onClose }: RestoreBackupDialogProps) {
  const { logout } = useAuth();
  const [confirmation, setConfirmation] = useState('');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [operation, setOperation] = useState<BackupOperation | null>(null);
  /** The server restarted meanwhile, so nobody knows how the restore ended */
  const [lost, setLost] = useState(false);

  const taken = formatDateTime(backup.createdAt);
  const confirmed = confirmation.trim().toLowerCase() === CONFIRMATION;
  const succeeded = operation?.state === 'SUCCEEDED';
  const running = operation?.state === 'RUNNING' && !lost;
  const over = succeeded || lost;
  const failure = error ?? (operation?.state === 'FAILED' ? operation.error : null);

  const runningId = running ? operation.id : null;
  useEffect(() => {
    if (!runningId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const latest = await BackupService.getOperation(runningId);
        if (stopped) return;
        if (latest) setOperation(latest);
        else setLost(true);
      } catch {
        // The server cannot be reached for now: keep asking
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [runningId]);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      setOperation(await BackupService.startRestore(backup.id));
    } catch (reason) {
      setError((reason as Error).message || 'The restore could not be started');
    } finally {
      setStarting(false);
    }
  };

  const dismiss = () => {
    if (!running && !starting && !over) onClose();
  };

  return (
    <Modal
      visible
      onDismiss={dismiss}
      header={`Restore the backup of ${taken}`}
      footer={
        <Box float="right">
          <SpaceBetween direction="horizontal" size="xs">
            {over && (
              <Button variant="primary" onClick={logout}>
                Sign in again
              </Button>
            )}
            {!over && !running && (
              <Button variant="link" disabled={starting} onClick={onClose}>
                {operation ? 'Close' : 'Cancel'}
              </Button>
            )}
            {!operation && (
              <Button variant="primary" disabled={!confirmed} loading={starting} onClick={start}>
                Restore
              </Button>
            )}
          </SpaceBetween>
        </Box>
      }
    >
      <SpaceBetween size="m">
        {failure && (
          <Alert type="error" header="The backup was not restored">
            {failure} Your data is unchanged.
          </Alert>
        )}
        {!operation && (
          <>
            <Alert type="warning">
              {backup.imported
                ? 'All data of this system is replaced with the data of the imported backup, including users and their passwords.'
                : `Everything entered or changed since ${taken} is replaced, including users and their passwords.`}
            </Alert>
            <ul>
              {backup.imported && (
                <li>
                  This backup was imported. If it is from another system, signing in afterwards takes an account of that
                  system.
                </li>
              )}
              <li>The current data is backed up first, so that you can return to it.</li>
              <li>Nobody can use Cultivate until the restore is finished.</li>
              <li>Everyone, including you, then has to sign in again, with the password they had at that time. Connected apps have to be connected again.</li>
              {backup.compatibility.status === 'UPGRADE' && (
                <li>
                  The backup is from an earlier version of Cultivate. Its data is updated to this version (
                  {backup.compatibility.pendingMigrations} database{' '}
                  {backup.compatibility.pendingMigrations === 1 ? 'change' : 'changes'}).
                </li>
              )}
            </ul>
            <FormField label={`To confirm, type “${CONFIRMATION}”`}>
              <Input
                value={confirmation}
                disabled={starting}
                onChange={({ detail }) => setConfirmation(detail.value)}
                onKeyDown={({ detail }) => {
                  if (detail.key === 'Enter' && confirmed && !starting) void start();
                }}
              />
            </FormField>
          </>
        )}
        {running && (
          <>
            <StatusIndicator type="loading">
              {operation.stage === 'BACKING_UP' ? 'Backing up the current data' : 'Restoring the backup'}
            </StatusIndicator>
            <Box color="text-body-secondary">Leaving this page does not stop the restore.</Box>
          </>
        )}
        {succeeded && (
          <Alert type="success" header="The backup is restored">
            All data is as it was on {taken}. Sign in again to continue.
          </Alert>
        )}
        {lost && (
          <Alert type="warning" header="The server restarted during the restore">
            Either all of the data was restored or none of it. Sign in to see which.
          </Alert>
        )}
      </SpaceBetween>
    </Modal>
  );
}
