import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BackupsPage from '../BackupsPage';
import { BackupService, type Backup, type BackupOperation, type BackupOverview } from '../../services/api/backup.service';
import { formatDateTime } from '../../utils/date.utils';

const showSuccess = vi.fn();
const showError = vi.fn();
const logout = vi.fn();
vi.mock('../../hooks/useNotification', () => ({ useNotification: () => ({ showSuccess, showError }) }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ logout }) }));

const backup = (values: Partial<Backup>): Backup => ({
  id: 'b1', kind: 'SCHEDULED', createdAt: '2026-12-25T00:00:10.000Z', createdBy: null, tables: 22, rows: 12345, bytes: 1536000,
  compatibility: { status: 'CURRENT' }, ...values,
});
const operation = (values: Partial<BackupOperation>): BackupOperation => ({
  id: 'op1', type: 'BACKUP', state: 'RUNNING', stage: 'BACKING_UP', backupId: null, error: null, startedAt: '2026-12-25T10:00:00.000Z', finishedAt: null, ...values,
});
const overview = (values: Partial<BackupOverview> = {}): BackupOverview => ({
  settings: { enabled: true, frequency: 'DAILY', hour: 0, timeZone: 'UTC', retentionDays: 7 },
  nextBackupAt: '2026-12-26T00:00:00.000Z', lastFailure: null, operation: null, backups: [backup({})], ...values,
});

const getOverview = vi.spyOn(BackupService, 'getOverview');
const updateSettings = vi.spyOn(BackupService, 'updateSettings');
const startBackup = vi.spyOn(BackupService, 'startBackup');
const deleteBackup = vi.spyOn(BackupService, 'deleteBackup');
const startRestore = vi.spyOn(BackupService, 'startRestore');
const getOperation = vi.spyOn(BackupService, 'getOperation');

const renderPage = (data: BackupOverview = overview()) => {
  getOverview.mockResolvedValue(data);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BackupsPage />
    </QueryClientProvider>
  );
};

beforeEach(() => vi.clearAllMocks());

describe('Backup policy', () => {
  it('shows the policy and when the next backup is due', async () => {
    renderPage();
    expect(await screen.findByText('Every day')).toBeInTheDocument();
    expect(screen.getByRole('spinbutton')).toHaveValue(7);
    expect(screen.getByText(`Next automatic backup: ${formatDateTime('2026-12-26T00:00:00.000Z')} (your local time)`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save policy' })).toBeDisabled();
  });

  it('saves changes', async () => {
    updateSettings.mockResolvedValue({ enabled: true, frequency: 'HOURLY', hour: 0, timeZone: 'UTC', retentionDays: 30 });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Every day/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Every hour' }));
    const retention = screen.getByRole('spinbutton');
    await userEvent.clear(retention);
    await userEvent.type(retention, '30');
    await userEvent.click(screen.getByRole('button', { name: 'Save policy' }));
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ enabled: true, frequency: 'HOURLY', hour: 0, timeZone: 'UTC', retentionDays: 30 }));
    await waitFor(() => expect(showSuccess).toHaveBeenCalled());
  });

  it('saves the hour and its time zone', async () => {
    const settings = { enabled: true, frequency: 'DAILY', hour: 2, timeZone: 'Asia/Tokyo', retentionDays: 7 } as const;
    updateSettings.mockResolvedValue(settings);
    renderPage();
    expect(await screen.findByText('Every day at 00:00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Hour/ }));
    await userEvent.click(await screen.findByRole('option', { name: '02:00' }));
    expect(screen.getByText('Every day at 02:00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Time zone/ }));
    await userEvent.type(await screen.findByRole('combobox', { name: 'Find a time zone' }), 'Tokyo');
    await userEvent.click(await screen.findByRole('option', { name: 'Asia/Tokyo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save policy' }));
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith(settings));
  });

  it('asks for no hour when backups are hourly', async () => {
    renderPage(overview({ settings: { enabled: true, frequency: 'HOURLY', hour: 0, timeZone: 'UTC', retentionDays: 7 } }));
    expect(await screen.findByText('Every hour')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Hour/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Time zone/ })).not.toBeInTheDocument();
  });

  it.each(['0', '3651', '1.5', ''])('does not accept %j days of retention', async (days) => {
    renderPage();
    const retention = await screen.findByRole('spinbutton');
    await userEvent.clear(retention);
    if (days) await userEvent.type(retention, days);
    expect(screen.getByText('Enter a whole number from 1 to 3650')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save policy' })).toBeDisabled();
  });

  it('turns automatic backups off', async () => {
    updateSettings.mockResolvedValue({ enabled: false, frequency: 'DAILY', hour: 0, timeZone: 'UTC', retentionDays: 7 });
    renderPage();
    await userEvent.click(await screen.findByRole('switch', { name: 'Automatic backups' }).catch(() => screen.getByRole('checkbox', { name: 'Automatic backups' })));
    await userEvent.click(screen.getByRole('button', { name: 'Save policy' }));
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ enabled: false, frequency: 'DAILY', hour: 0, timeZone: 'UTC', retentionDays: 7 }));
  });

  it('says that nothing is deleted while they are off', async () => {
    renderPage(overview({ settings: { enabled: false, frequency: 'DAILY', hour: 0, timeZone: 'UTC', retentionDays: 7 }, nextBackupAt: null }));
    expect(await screen.findByText(/Existing backups are kept until you remove them/)).toBeInTheDocument();
  });
});

describe('Backup list', () => {
  it('describes each backup', async () => {
    renderPage(overview({
      backups: [
        backup({}),
        backup({ id: 'b2', kind: 'MANUAL', createdBy: 'admin@example.com', compatibility: { status: 'UPGRADE', pendingMigrations: 2 } }),
        backup({ id: 'b3', kind: 'PRE_RESTORE', compatibility: { status: 'INCOMPATIBLE', reason: 'It is too new.' } }),
      ],
    }));
    expect(await screen.findByText('Automatic')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('12,345')).toBeInTheDocument();
    expect(within(rows[0]).getByText('1.5 MB')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Yes')).toBeInTheDocument();
    expect(within(rows[1]).getByText('admin@example.com')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Yes, with an update')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Before a restore')).toBeInTheDocument();
    expect(within(rows[2]).getByRole('button', { name: 'Restore' })).toBeDisabled();

    await userEvent.click(within(rows[2]).getByText('No'));
    expect(await screen.findByText('It is too new.')).toBeInTheDocument();
  });

  it('starts a backup, and follows it until it is listed', async () => {
    startBackup.mockResolvedValue(operation({}));
    renderPage(overview({ backups: [] }));
    expect(await screen.findByText('There are no backups yet.')).toBeInTheDocument();
    getOverview.mockResolvedValueOnce(overview({ backups: [], operation: operation({}) }));
    getOverview.mockResolvedValue(overview({ operation: operation({ state: 'SUCCEEDED' }) }));
    await userEvent.click(screen.getByRole('button', { name: 'Back up now' }));
    expect(await screen.findByText('12,345', undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(startBackup).toHaveBeenCalledTimes(1);
  });

  it('removes a backup after confirmation', async () => {
    deleteBackup.mockResolvedValue(undefined);
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /More actions for the backup of/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    const dialog = screen.getAllByRole('dialog').find((d) => within(d).queryByText(/This cannot be undone/))!;
    expect(deleteBackup).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(deleteBackup).toHaveBeenCalledWith('b1'));
  });

  it('reports failures', async () => {
    renderPage(overview({ lastFailure: { at: '2026-12-25T00:00:10.000Z', message: 'No space left on device' } }));
    expect(await screen.findByText(/No space left on device/)).toBeInTheDocument();
  });

  it('reports a failed manual backup', async () => {
    renderPage(overview({ operation: operation({ state: 'FAILED', error: 'Permission denied' }) }));
    expect(await screen.findByText('Permission denied')).toBeInTheDocument();
  });
});

describe('Restoring', () => {
  async function openDialog(data = overview()) {
    renderPage(data);
    await userEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    return screen.findByRole('dialog', { name: /Restore the backup of/ });
  }
  async function confirm(dialog: HTMLElement) {
    await userEvent.type(within(dialog).getByRole('textbox'), 'restore');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
  }

  it('explains the consequences and needs the word typed', async () => {
    const dialog = await openDialog(overview({ backups: [backup({ compatibility: { status: 'UPGRADE', pendingMigrations: 1 } })] }));
    expect(within(dialog).getByText(/is replaced, including users and their passwords/)).toBeInTheDocument();
    expect(within(dialog).getByText(/updated to this version/)).toHaveTextContent('1 database change)');
    const button = within(dialog).getByRole('button', { name: 'Restore' });
    expect(button).toBeDisabled();
    await userEvent.type(within(dialog).getByRole('textbox'), 'restor');
    expect(button).toBeDisabled();
    await userEvent.type(within(dialog).getByRole('textbox'), 'e');
    expect(button).toBeEnabled();
    expect(startRestore).not.toHaveBeenCalled();
  });

  it('follows the restore, through lost connections, and ends at sign-in', async () => {
    startRestore.mockResolvedValue(operation({ type: 'RESTORE' }));
    getOperation
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(operation({ type: 'RESTORE', stage: 'RESTORING' }))
      .mockResolvedValue(operation({ type: 'RESTORE', stage: 'RESTORING', state: 'SUCCEEDED' }));
    const dialog = await openDialog();
    await confirm(dialog);
    expect(startRestore).toHaveBeenCalledWith('b1');
    expect(await within(dialog).findByText('Backing up the current data')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(await within(dialog).findByText('Restoring the backup', undefined, { timeout: 3000 })).toBeInTheDocument();
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Sign in again' }, { timeout: 3000 }));
    expect(logout).toHaveBeenCalled();
  });

  it('says that nothing changed when the restore fails, and can be closed', async () => {
    startRestore.mockResolvedValue(operation({ type: 'RESTORE' }));
    getOperation.mockResolvedValue(operation({ type: 'RESTORE', state: 'FAILED', error: 'The backup is damaged.' }));
    const dialog = await openDialog();
    await confirm(dialog);
    expect(await within(dialog).findByText(/The backup is damaged\. Your data is unchanged/, undefined, { timeout: 3000 })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: /Restore the backup of/ })).not.toBeInTheDocument();
    expect(logout).not.toHaveBeenCalled();
  });

  it('shows why a restore was refused', async () => {
    startRestore.mockRejectedValue(new Error('A backup is running.'));
    const dialog = await openDialog();
    await confirm(dialog);
    expect(await within(dialog).findByText(/A backup is running/)).toBeInTheDocument();
    expect(getOperation).not.toHaveBeenCalled();
  });

  it('does not claim to know the outcome when the server forgot the operation', async () => {
    startRestore.mockResolvedValue(operation({ type: 'RESTORE' }));
    getOperation.mockResolvedValue(null);
    const dialog = await openDialog();
    await confirm(dialog);
    expect(await within(dialog).findByText('The server restarted during the restore', undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
  });
});
