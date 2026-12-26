import { useEffect, useRef, useState } from 'react';
import Alert from '@cloudscape-design/components/alert';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import FileUpload from '@cloudscape-design/components/file-upload';
import FormField from '@cloudscape-design/components/form-field';
import Modal from '@cloudscape-design/components/modal';
import SpaceBetween from '@cloudscape-design/components/space-between';
import StatusIndicator from '@cloudscape-design/components/status-indicator';
import { BackupService } from '../../services/api/backup.service';
import { useNotification } from '../../hooks/useNotification';
import { formatDateTime } from '../../utils/date.utils';

interface ImportBackupDialogProps {
  onClose: () => void;
}

/** Uploads a downloaded backup. The server checks it before it is listed; leaving the dialog cancels the upload. */
export function ImportBackupDialog({ onClose }: ImportBackupDialogProps) {
  const { showSuccess, showWarning } = useNotification();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const upload = useRef<AbortController | null>(null);

  useEffect(() => () => upload.current?.abort(), []);

  const start = async () => {
    if (!file) return;
    const controller = new AbortController();
    upload.current = controller;
    setUploading(true);
    setError(null);
    try {
      const backup = await BackupService.importBackup(file, controller.signal);
      const added = `The backup of ${formatDateTime(backup.createdAt)} was added to the list.`;
      if (backup.compatibility.status === 'INCOMPATIBLE') {
        showWarning(`${added} It cannot be restored for now. ${backup.compatibility.reason}`);
      } else {
        showSuccess(`${added} Restore it to use its data.`);
      }
      onClose();
    } catch (reason) {
      if (controller.signal.aborted) return;
      // Without a response, the browser's own message does not help
      const answered = (reason as { response?: unknown }).response !== undefined;
      setError(answered ? (reason as Error).message : 'The connection to the server was lost before the file was imported. Try again.');
      setUploading(false);
    }
  };

  return (
    <Modal
      visible
      onDismiss={onClose}
      header="Import a backup"
      footer={
        <Box float="right">
          <SpaceBetween direction="horizontal" size="xs">
            <Button variant="link" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!file} loading={uploading} onClick={start}>
              Import
            </Button>
          </SpaceBetween>
        </Box>
      }
    >
      <SpaceBetween size="m">
        {error && (
          <Alert type="error" header="The backup was not imported">
            {error}
          </Alert>
        )}
        <Box>
          Add a backup that was downloaded from this or another Cultivate system. It is checked and added to the list; your data
          does not change until you restore it. Only import files from a system you trust.
        </Box>
        {uploading ? (
          <StatusIndicator type="loading">Uploading and checking {file?.name}</StatusIndicator>
        ) : (
          <FormField label="Backup file" constraintText="A .tar.gz file from Download in a backup's menu">
            <FileUpload
              value={file ? [file] : []}
              onChange={({ detail }) => {
                setFile(detail.value[0] ?? null);
                setError(null);
              }}
              accept=".gz,.tgz,application/gzip,application/x-gzip"
              showFileSize
              i18nStrings={{
                uploadButtonText: () => 'Choose file',
                dropzoneText: () => 'Drop a file to import',
                removeFileAriaLabel: () => 'Remove file',
                limitShowFewer: 'Show fewer files',
                limitShowMore: 'Show more files',
                errorIconAriaLabel: 'Error',
              }}
            />
          </FormField>
        )}
      </SpaceBetween>
    </Modal>
  );
}
