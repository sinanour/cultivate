import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { NotificationProvider } from '../../../contexts/NotificationContext';
import { AnalyticsService } from '../../../services/api/analytics.service';
import { SavedReportService, type SavedReport } from '../../../services/api/saved-report.service';
import { GrowthDashboard } from '../../features/GrowthDashboard';

const auth = vi.hoisted(() => ({ user: { id: 'me', role: 'EDITOR' } }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
  useGlobalGeographicFilter: () => ({ selectedGeographicAreaId: null }),
}));
vi.mock('../../../services/api/analytics.service', () => ({ AnalyticsService: { getGrowthMetrics: vi.fn() } }));
vi.mock('../../../services/api/venue.service', () => ({
  VenueService: { getVenuesFlexible: vi.fn().mockResolvedValue({ data: [] }) },
}));
vi.mock('../../../services/api/saved-report.service', () => ({
  SavedReportService: {
    getSavedReports: vi.fn(),
    getSavedReport: vi.fn(),
    createSavedReport: vi.fn(),
    updateSavedReport: vi.fn(),
    deleteSavedReport: vi.fn(),
    getShareableUsers: vi.fn(),
  },
}));

const service = vi.mocked(SavedReportService);
const getGrowthMetrics = vi.mocked(AnalyticsService.getGrowthMetrics);

const report = (overrides: Partial<SavedReport> = {}): SavedReport => ({
  id: 'r1',
  name: 'Weekly hall',
  reportType: 'GROWTH',
  isPublic: false,
  filter: {
    dateRange: { type: 'absolute', startDate: '2026-01-01', endDate: '2026-03-31' },
    activityCategoryIds: [],
    activityTypeIds: [],
    venueIds: ['v1'],
    populationIds: [],
    groupBy: 'type',
    period: 'WEEK',
  },
  filterNames: { v1: 'Hall, North Wing' },
  owner: { id: 'me', name: 'Me' },
  access: 'OWNER',
  shares: [],
  version: 3,
  createdAt: '',
  updatedAt: '',
  ...overrides,
});

describe('Saved reports on a dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.user.role = 'EDITOR';
    window.history.replaceState({}, '', '/analytics/growth');
    getGrowthMetrics.mockResolvedValue({ timeSeries: [], groupedTimeSeries: {} } as never);
    service.getShareableUsers.mockResolvedValue([]);
  });

  const show = (saved: SavedReport) => {
    service.getSavedReports.mockResolvedValue([saved]);
    service.getSavedReport.mockResolvedValue(saved);
    render(
      <BrowserRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <NotificationProvider>
            <GrowthDashboard />
          </NotificationProvider>
        </QueryClientProvider>
      </BrowserRouter>
    );
  };
  const choose = async (id = 'r1') => {
    const select = createWrapper().findAllSelects()[0];
    select.openDropdown();
    await waitFor(() => expect(select.findDropdown().findOptionByValue(id)).not.toBeNull());
    select.selectOptionByValue(id);
    await waitFor(() => expect(getGrowthMetrics).toHaveBeenCalled());
  };
  const button = (name: string) => screen.queryByRole('button', { name });

  it('runs a report as soon as it is chosen, with everything it saved', async () => {
    show(report());
    expect(getGrowthMetrics).not.toHaveBeenCalled();
    await choose();
    expect(getGrowthMetrics).toHaveBeenCalledTimes(1);
    const params = getGrowthMetrics.mock.calls[0][0];
    expect(params).toMatchObject({ period: 'WEEK', groupBy: 'type', venueIds: ['v1'] });
    expect(params.startDate).toBeTruthy();
    await waitFor(() => expect(window.location.search).toBe('?report=r1'));
  });

  it('opens and runs the report in a link', async () => {
    window.history.replaceState({}, '', '/analytics/growth?report=r1');
    show(report());
    await waitFor(() => expect(getGrowthMetrics).toHaveBeenCalledTimes(1));
  });

  it('opens a link with unsaved changes without reverting them', async () => {
    window.history.replaceState({}, '', '/analytics/growth?report=r1&reportModified=true&filter_groupBy=category&period=DAY');
    show(report());
    expect(await screen.findByText('Modified')).toBeInTheDocument();
    expect(getGrowthMetrics).not.toHaveBeenCalled();
  });

  it('saves changes to the open report', async () => {
    show(report());
    await choose();
    expect(button('Save')).toBeDisabled();
    await userEvent.click(screen.getByText('Daily'));
    expect(screen.getByText('Modified')).toBeInTheDocument();

    const changed = report({ version: 4, filter: { ...report().filter, period: 'DAY' } });
    service.updateSavedReport.mockResolvedValue(changed);
    await userEvent.click(button('Save')!);
    await waitFor(() => expect(screen.queryByText('Modified')).not.toBeInTheDocument());
    expect(service.updateSavedReport).toHaveBeenCalledWith('r1', { version: 3, filter: changed.filter });
  });

  it('saves the current filters as a new report', async () => {
    show(report());
    await choose();
    await userEvent.click(screen.getByText('Daily'));
    service.createSavedReport.mockResolvedValue(report({ id: 'r2', name: 'Daily hall', version: 1, filter: { ...report().filter, period: 'DAY' } }));
    await userEvent.click(button('Save as new')!);
    const modal = createWrapper().findModal()!;
    modal.findContent().findInput()!.setInputValue('Daily hall');
    modal.findFooter()!.findButton('[class*=variant-primary]')!.click();
    await waitFor(() => expect(window.location.search).toBe('?report=r2'));
    expect(service.createSavedReport).toHaveBeenCalledWith({
      name: 'Daily hall',
      reportType: 'GROWTH',
      isPublic: false,
      shares: [],
      filter: { ...report().filter, period: 'DAY' },
    });
  });

  it('stops using the report when all filters are cleared', async () => {
    show(report());
    await choose();
    await userEvent.click(button('Clear All')!);
    await waitFor(() => expect(button('Save')).toBeNull());
    expect(window.location.search).not.toContain('report=');
  });

  it('only offers to save as new for a report that can be viewed', async () => {
    show(report({ access: 'VIEW', owner: { id: 'other', name: 'Other' }, shares: undefined }));
    await choose();
    expect(button('Save')).toBeNull();
    expect(button('Save as new')).toBeInTheDocument();
  });

  it('lets read-only users run reports but not save any', async () => {
    auth.user.role = 'READ_ONLY';
    show(report({ access: 'VIEW', isPublic: true, owner: { id: 'other', name: null }, shares: undefined }));
    await choose();
    expect(button('Save')).toBeNull();
    expect(button('Save as new')).toBeNull();
  });

  it('warns when part of the filter is not available', async () => {
    show(report({ filterNames: {} }));
    await choose();
    expect(screen.getByText(/One filter value of this report was ignored/)).toBeInTheDocument();
    expect(screen.queryByText('Modified')).not.toBeInTheDocument();
  });

  it('says so when a linked report is gone', async () => {
    window.history.replaceState({}, '', '/analytics/growth?report=gone');
    service.getSavedReport.mockRejectedValueOnce(Object.assign(new Error('Saved report not found'), { response: { status: 404 } }));
    show(report());
    expect((await screen.findAllByText('Saved report not available')).length).toBeGreaterThan(0);
    await waitFor(() => expect(window.location.search).not.toContain('report='));
  });
});
