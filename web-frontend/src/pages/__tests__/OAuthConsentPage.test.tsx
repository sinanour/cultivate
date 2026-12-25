import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import OAuthConsentPage from '../OAuthConsentPage';
import { browserNavigation } from '../../utils/browser-navigation';
import { OAuthService, READ_SCOPE, WRITE_SCOPE, type ConsentRequest } from '../../services/api/oauth.service';

const user = { id: 'u1', email: 'ed@example.com', displayName: 'Ed Itor', role: 'EDITOR' };
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user }) }));

vi.mock('../../services/api/oauth.service', async () => ({
  ...(await vi.importActual('../../services/api/oauth.service')),
  OAuthService: { getRequest: vi.fn(), decide: vi.fn() },
}));

const request = (overrides: Partial<ConsentRequest> = {}): ConsentRequest => ({
  id: 'req-1',
  client: { id: 'c1', name: 'Claude', uri: 'https://claude.ai', logoUri: null },
  redirectHost: 'claude.ai',
  requestedScopes: [READ_SCOPE, WRITE_SCOPE],
  grantableScopes: [READ_SCOPE, WRITE_SCOPE],
  expiresAt: '2099-01-01T00:00:00.000Z',
  ...overrides,
});

function renderPage(search = '?request=req-1') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/connect${search}`]}>
        <OAuthConsentPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('OAuthConsentPage', () => {
  let assign: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.mocked(OAuthService.getRequest).mockReset();
    vi.mocked(OAuthService.decide).mockReset();
    assign = vi.fn();
    browserNavigation.assign = assign;
  });

  it('shows who is asking, as whom it will act, and where it returns to', async () => {
    vi.mocked(OAuthService.getRequest).mockResolvedValue(request());
    renderPage();

    expect(await screen.findByText('Connect Claude')).toBeInTheDocument();
    expect(OAuthService.getRequest).toHaveBeenCalledWith('req-1');
    expect(screen.getByText(/Ed Itor \(ed@example.com\)/)).toBeInTheDocument();
    expect(screen.getByText('claude.ai')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Read your data/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Read your data/ })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Make changes/ })).toBeChecked();
  });

  it('allows read and write access, then returns to the app', async () => {
    vi.mocked(OAuthService.getRequest).mockResolvedValue(request());
    vi.mocked(OAuthService.decide).mockResolvedValue('https://claude.ai/callback?code=abc&state=s');
    renderPage();

    await userEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://claude.ai/callback?code=abc&state=s'));
    expect(OAuthService.decide).toHaveBeenCalledWith('req-1', true, [READ_SCOPE, WRITE_SCOPE]);
  });

  it('allows read access only when the user unticks Make changes', async () => {
    vi.mocked(OAuthService.getRequest).mockResolvedValue(request());
    vi.mocked(OAuthService.decide).mockResolvedValue('https://claude.ai/callback?code=abc');
    renderPage();

    await userEvent.click(await screen.findByRole('checkbox', { name: /Make changes/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(OAuthService.decide).toHaveBeenCalledWith('req-1', true, [READ_SCOPE]));
  });

  it('cannot give write access when the role cannot change data', async () => {
    vi.mocked(OAuthService.getRequest).mockResolvedValue(request({ grantableScopes: [READ_SCOPE] }));
    vi.mocked(OAuthService.decide).mockResolvedValue('https://claude.ai/callback?code=abc');
    renderPage();

    const write = await screen.findByRole('checkbox', { name: /Make changes/ });
    expect(write).not.toBeChecked();
    expect(write).toBeDisabled();
    expect(screen.getByText(/Your role cannot change data/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(OAuthService.decide).toHaveBeenCalledWith('req-1', true, [READ_SCOPE]));
  });

  it('does not offer write access the app did not ask for', async () => {
    vi.mocked(OAuthService.getRequest).mockResolvedValue(request({ requestedScopes: [READ_SCOPE], grantableScopes: [READ_SCOPE] }));
    renderPage();
    await screen.findByText('Connect Claude');
    expect(screen.queryByRole('checkbox', { name: /Make changes/ })).not.toBeInTheDocument();
  });

  it('denies, returning to the app', async () => {
    vi.mocked(OAuthService.getRequest).mockResolvedValue(request());
    vi.mocked(OAuthService.decide).mockResolvedValue('https://claude.ai/callback?error=access_denied');
    renderPage();

    await userEvent.click(await screen.findByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://claude.ai/callback?error=access_denied'));
    expect(OAuthService.decide).toHaveBeenCalledWith('req-1', false, undefined);
  });

  it('explains expired or answered requests', async () => {
    vi.mocked(OAuthService.getRequest).mockRejectedValue(new Error('This request to connect an app has expired or was already answered.'));
    renderPage();
    expect(await screen.findByText(/cannot be used/)).toBeInTheDocument();
    expect(screen.getByText(/has expired or was already answered/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow' })).not.toBeInTheDocument();
  });

  it('explains a link without a request', async () => {
    renderPage('');
    expect(await screen.findByText(/The link is incomplete/)).toBeInTheDocument();
    expect(OAuthService.getRequest).not.toHaveBeenCalled();
  });

  it('shows an error when the decision fails, and lets the user try again', async () => {
    vi.mocked(OAuthService.getRequest).mockResolvedValue(request());
    vi.mocked(OAuthService.decide).mockRejectedValueOnce(new Error('Network down'));
    renderPage();

    await userEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    expect(await screen.findByText('Network down')).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Allow' })).toBeEnabled();
  });
});
