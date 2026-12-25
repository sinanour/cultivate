import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Table from '@cloudscape-design/components/table';
import Header from '@cloudscape-design/components/header';
import Button from '@cloudscape-design/components/button';
import Box from '@cloudscape-design/components/box';
import Link from '@cloudscape-design/components/link';
import { Badge } from '../common/Badge';
import { OAuthService, WRITE_SCOPE, type ConnectedApp } from '../../services/api/oauth.service';
import { useNotification } from '../../hooks/useNotification';
import { ConfirmationDialog } from '../common/ConfirmationDialog';
import { formatDate } from '../../utils/date.utils';

const CONNECTED_APPS_QUERY_KEY = ['oauth-connected-apps'];

/**
 * The apps (such as AI agents connected through the MCP server) the user allowed to act as them, with a way to
 * disconnect each. See docs/MCP.md.
 */
export function ConnectedApps() {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useNotification();
  const [confirming, setConfirming] = useState<ConnectedApp | null>(null);

  const { data: apps = [], isLoading } = useQuery({
    queryKey: CONNECTED_APPS_QUERY_KEY,
    queryFn: () => OAuthService.getConnectedApps(),
  });

  const disconnect = useMutation({
    mutationFn: (app: ConnectedApp) => OAuthService.disconnect(app.id),
    onSuccess: (_result, app) => {
      showSuccess(`${app.clientName} can no longer use Cultivate as you.`, 'App disconnected');
      queryClient.invalidateQueries({ queryKey: CONNECTED_APPS_QUERY_KEY });
    },
    onError: (error: Error) => showError(error.message || 'The app could not be disconnected'),
    onSettled: () => setConfirming(null),
  });

  return (
    <>
      <Table
        loading={isLoading}
        loadingText="Loading connected apps"
        items={apps}
        trackBy="id"
        variant="container"
        header={
          <Header
            counter={apps.length ? `(${apps.length})` : undefined}
            description={
              <>
                Apps, such as AI agents, that you allowed to use Cultivate as you.{' '}
                <Link href="https://github.com/sinanour/cultivate/blob/main/docs/MCP.md" external>
                  Connecting an agent
                </Link>
              </>
            }
          >
            Connected apps
          </Header>
        }
        columnDefinitions={[
          {
            id: 'name',
            header: 'App',
            cell: (app) => (app.clientUri ? <Link href={app.clientUri} external>{app.clientName}</Link> : app.clientName),
          },
          {
            id: 'access',
            header: 'Access',
            cell: (app) =>
              app.scopes.includes(WRITE_SCOPE) ? <Badge color="blue">Read and change</Badge> : <Badge>Read only</Badge>,
          },
          { id: 'connected', header: 'Connected', cell: (app) => formatDate(app.createdAt) },
          { id: 'lastUsed', header: 'Last used', cell: (app) => (app.lastUsedAt ? formatDate(app.lastUsedAt) : '—') },
          {
            id: 'actions',
            header: '',
            cell: (app) => (
              <Button variant="inline-link" wrapText={false} onClick={() => setConfirming(app)} ariaLabel={`Disconnect ${app.clientName}`}>
                Disconnect
              </Button>
            ),
          },
        ]}
        empty={
          <Box textAlign="center" color="inherit" padding="s">
            No apps are connected.
          </Box>
        }
      />
      <ConfirmationDialog
        visible={confirming !== null}
        title="Disconnect app"
        message={`${confirming?.clientName ?? 'This app'} will immediately lose access to Cultivate. To use it again, connect it again from the app.`}
        confirmLabel="Disconnect"
        variant="destructive"
        onConfirm={() => confirming && disconnect.mutate(confirming)}
        onCancel={() => setConfirming(null)}
      />
    </>
  );
}
