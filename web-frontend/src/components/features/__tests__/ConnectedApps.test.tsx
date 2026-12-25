import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConnectedApps } from '../ConnectedApps';
import { OAuthService, READ_SCOPE, WRITE_SCOPE } from '../../../services/api/oauth.service';

const showSuccess = vi.fn();
const showError = vi.fn();
vi.mock('../../../hooks/useNotification', () => ({ useNotification: () => ({ showSuccess, showError }) }));

vi.mock('../../../services/api/oauth.service', async () => ({
  ...(await vi.importActual('../../../services/api/oauth.service')),
  OAuthService: { getConnectedApps: vi.fn(), disconnect: vi.fn() },
}));

const apps = [
  { id: 'g1', clientName: 'Claude', clientUri: 'https://claude.ai', scopes: [READ_SCOPE, WRITE_SCOPE], createdAt: '2026-12-01T10:00:00.000Z', lastUsedAt: '2026-12-20T10:00:00.000Z' },
  { id: 'g2', clientName: 'Report bot', clientUri: null, scopes: [READ_SCOPE], createdAt: '2026-12-02T10:00:00.000Z', lastUsedAt: null },
];

const renderApps = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ConnectedApps />
    </QueryClientProvider>
  );

describe('ConnectedApps', () => {
  beforeEach(() => {
    vi.mocked(OAuthService.getConnectedApps).mockReset().mockResolvedValue(apps);
    vi.mocked(OAuthService.disconnect).mockReset().mockResolvedValue(undefined);
    showSuccess.mockReset();
    showError.mockReset();
  });

  it('lists connected apps with their access', async () => {
    renderApps();
    expect(await screen.findByText('Claude')).toBeInTheDocument();
    expect(screen.getByText('Report bot')).toBeInTheDocument();
    expect(screen.getByText('Read and change')).toBeInTheDocument();
    expect(screen.getByText('Read only')).toBeInTheDocument();
    expect(screen.getByText('(2)')).toBeInTheDocument();
  });

  it('says when none are connected', async () => {
    vi.mocked(OAuthService.getConnectedApps).mockResolvedValue([]);
    renderApps();
    expect(await screen.findByText('No apps are connected.')).toBeInTheDocument();
  });

  it('disconnects an app after confirmation', async () => {
    renderApps();
    await userEvent.click(await screen.findByRole('button', { name: 'Disconnect Claude' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Claude will immediately lose access/)).toBeInTheDocument();
    expect(OAuthService.disconnect).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(OAuthService.disconnect).toHaveBeenCalledWith('g1'));
    await waitFor(() => expect(showSuccess).toHaveBeenCalled());
    expect(OAuthService.getConnectedApps).toHaveBeenCalledTimes(2);
  });

  it('keeps the app when the user cancels', async () => {
    renderApps();
    await userEvent.click(await screen.findByRole('button', { name: 'Disconnect Report bot' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(OAuthService.disconnect).not.toHaveBeenCalled();
  });
});
