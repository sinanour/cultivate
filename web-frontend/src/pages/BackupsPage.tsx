import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Alert from '@cloudscape-design/components/alert';
import ContentLayout from '@cloudscape-design/components/content-layout';
import Header from '@cloudscape-design/components/header';
import SpaceBetween from '@cloudscape-design/components/space-between';
import { BackupList } from '../components/features/BackupList';
import { BackupPolicyForm } from '../components/features/BackupPolicyForm';
import { RestoreBackupDialog } from '../components/features/RestoreBackupDialog';
import { PullToRefreshWrapper } from '../components/common/PullToRefreshWrapper';
import { BackupService, type Backup } from '../services/api/backup.service';
import { BACKUPS_QUERY_KEY } from '../utils/backup.utils';
import { formatDateTime } from '../utils/date.utils';
import { invalidatePageCaches } from '../utils/cache-invalidation.utils';

const POLL_MS = 1000;

export default function BackupsPage() {
  const queryClient = useQueryClient();
  const [restoring, setRestoring] = useState<Backup | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: BACKUPS_QUERY_KEY,
    queryFn: () => BackupService.getOverview(),
    // Follow a running backup. The dialog follows a restore, during which the server refuses this request.
    refetchInterval: (query) => (query.state.data?.operation?.state === 'RUNNING' && !restoring ? POLL_MS : false),
    enabled: !restoring,
  });

  const handlePullToRefresh = useCallback(
    () => invalidatePageCaches(queryClient, { queryKeys: [BACKUPS_QUERY_KEY], clearLocalStorage: false }),
    [queryClient]
  );

  const operation = data?.operation;
  const failedBackup = operation?.type === 'BACKUP' && operation.state === 'FAILED' && !data?.lastFailure ? operation : null;

  return (
    <PullToRefreshWrapper onRefresh={handlePullToRefresh}>
      <ContentLayout
        header={
          <Header variant="h1" description="Protect the data against mistakes and loss, and return to an earlier state">
            Backups
          </Header>
        }
      >
        <SpaceBetween size="l">
          {error && (
            <Alert type="error" header="The backups could not be loaded">
              {error.message}
            </Alert>
          )}
          {data?.lastFailure && (
            <Alert type="error" header={`The automatic backup of ${formatDateTime(data.lastFailure.at)} failed`}>
              {data.lastFailure.message}. It is tried again every 15 minutes.
            </Alert>
          )}
          {failedBackup && (
            <Alert type="error" header="The backup failed">
              {failedBackup.error}
            </Alert>
          )}
          {data && (
            <BackupPolicyForm
              // Start again from the settings when they change
              key={JSON.stringify(data.settings)}
              settings={data.settings}
              nextBackupAt={data.nextBackupAt}
            />
          )}
          <BackupList
            backups={data?.backups ?? []}
            loading={isLoading}
            busy={operation?.state === 'RUNNING'}
            onRestore={setRestoring}
          />
        </SpaceBetween>
      </ContentLayout>
      {restoring && (
        <RestoreBackupDialog
          backup={restoring}
          onClose={() => {
            setRestoring(null);
            void queryClient.invalidateQueries({ queryKey: BACKUPS_QUERY_KEY });
          }}
        />
      )}
    </PullToRefreshWrapper>
  );
}
