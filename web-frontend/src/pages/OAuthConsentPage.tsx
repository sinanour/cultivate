import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import Container from '@cloudscape-design/components/container';
import Header from '@cloudscape-design/components/header';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import Checkbox from '@cloudscape-design/components/checkbox';
import Alert from '@cloudscape-design/components/alert';
import Link from '@cloudscape-design/components/link';
import ColumnLayout from '@cloudscape-design/components/column-layout';
import Spinner from '@cloudscape-design/components/spinner';
import { useAuth } from '../hooks/useAuth';
import { OAuthService, READ_SCOPE, WRITE_SCOPE } from '../services/api/oauth.service';
import { browserNavigation } from '../utils/browser-navigation';

const ROLE_NAMES: Record<string, string> = {
  ADMINISTRATOR: 'Administrator',
  EDITOR: 'Editor',
  READ_ONLY: 'Read only',
  PII_RESTRICTED: 'Restricted (aggregate data only)',
};

/**
 * Asks the signed-in user whether an app (such as an AI agent connecting to Cultivate's MCP server) may act as them.
 * The app's OAuth authorization request ends up here (`/connect?request=<id>`); the decision sends the browser back to
 * it. See docs/MCP.md.
 */
export default function OAuthConsentPage() {
  const [searchParams] = useSearchParams();
  const requestId = searchParams.get('request') ?? '';
  const { user } = useAuth();

  const { data: request, isLoading, error } = useQuery({
    queryKey: ['oauth-request', requestId],
    queryFn: () => OAuthService.getRequest(requestId),
    enabled: !!requestId,
    retry: false,
    staleTime: Infinity,
  });

  const canWrite = !!request?.grantableScopes.includes(WRITE_SCOPE);
  const asksToWrite = !!request?.requestedScopes.includes(WRITE_SCOPE);
  // Write access is on unless the user unticks it, and only ever granted when their role allows it
  const [allowWrite, setAllowWrite] = useState(true);
  const [submitting, setSubmitting] = useState<'allow' | 'deny' | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  const decide = async (approve: boolean) => {
    setSubmitting(approve ? 'allow' : 'deny');
    setDecisionError(null);
    try {
      const scopes = approve ? [READ_SCOPE, ...(canWrite && allowWrite ? [WRITE_SCOPE] : [])] : undefined;
      browserNavigation.assign(await OAuthService.decide(requestId, approve, scopes));
    } catch (e) {
      setDecisionError(e instanceof Error ? e.message : 'The decision could not be saved');
      setSubmitting(null);
    }
  };

  const content = () => {
    if (!requestId || error) {
      return (
        <Alert type="error" header="This request to connect an app cannot be used">
          {error instanceof Error && error.message ? error.message : 'The link is incomplete.'} Start connecting again from
          the app. <Link href="/">Go to Cultivate</Link>
        </Alert>
      );
    }
    if (isLoading || !request) {
      return (
        <Box textAlign="center" padding="l">
          <Spinner size="large" />
        </Box>
      );
    }

    return (
      <SpaceBetween size="l">
        <Box variant="p">
          <strong>{request.client.name}</strong> wants to use Cultivate on your behalf. It will act as you: it can only see
          and change what you can, within the access you allow here.
        </Box>

        <ColumnLayout columns={2} variant="text-grid">
          <div>
            <Box variant="awsui-key-label">Signed in as</Box>
            <div>
              {user?.displayName ? `${user.displayName} (${user.email})` : user?.email}
              {user?.role ? ` · ${ROLE_NAMES[user.role] ?? user.role}` : ''}
            </div>
          </div>
          <div>
            <Box variant="awsui-key-label">Returns to</Box>
            <div>
              <span>{request.redirectHost}</span>
              {request.client.uri ? (
                <>
                  {' · '}
                  <Link href={request.client.uri} external>
                    About the app
                  </Link>
                </>
              ) : null}
            </div>
          </div>
        </ColumnLayout>

        <SpaceBetween size="xs">
          <Box variant="awsui-key-label">Access</Box>
          <Checkbox checked disabled description="Look up participants, activities, venues, areas and reports.">
            Read your data
          </Checkbox>
          {asksToWrite && (
            <Checkbox
              checked={canWrite && allowWrite}
              disabled={!canWrite || submitting !== null}
              onChange={({ detail }) => setAllowWrite(detail.checked)}
              description={
                canWrite
                  ? 'Create, change and remove records. You can undo its most recent change in Cultivate.'
                  : 'Your role cannot change data, so the app will only be able to read.'
              }
            >
              Make changes
            </Checkbox>
          )}
        </SpaceBetween>

        <Box variant="small" color="text-body-secondary">
          Only allow apps you trust. You can disconnect it at any time from your profile, under Connected apps.
        </Box>

        {decisionError && <Alert type="error">{decisionError}</Alert>}

        <Box float="right">
          <SpaceBetween direction="horizontal" size="xs">
            <Button onClick={() => decide(false)} loading={submitting === 'deny'} disabled={submitting !== null}>
              Deny
            </Button>
            <Button variant="primary" onClick={() => decide(true)} loading={submitting === 'allow'} disabled={submitting !== null}>
              Allow
            </Button>
          </SpaceBetween>
        </Box>
      </SpaceBetween>
    );
  };

  return (
    // The login page's backdrop. The card is centred with auto margins rather than align-items, so that a card taller
    // than the screen (on a phone) scrolls instead of being cut off at the top.
    <div
      style={{
        position: 'fixed',
        inset: 0,
        overflowY: 'auto',
        display: 'flex',
        padding: '16px',
        boxSizing: 'border-box',
        backgroundColor: '#0B1F3B',
      }}
    >
      <div style={{ margin: 'auto', width: '75%', minWidth: 'min(360px, 100%)', maxWidth: '960px' }}>
        <Container header={<Header variant="h1">{request ? `Connect ${request.client.name}` : 'Connect an app'}</Header>}>
          {content()}
        </Container>
      </div>
    </div>
  );
}
