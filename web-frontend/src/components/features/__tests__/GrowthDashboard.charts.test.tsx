import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import { GrowthDashboard, TOTAL_UNIQUE_ACTIVITIES, TOTAL_UNIQUE_PARTICIPANTS } from '../GrowthDashboard';
import { AnalyticsService } from '../../../services/api/analytics.service';
import { AuthProvider } from '../../../contexts/AuthContext';
import { NotificationProvider } from '../../../contexts/NotificationContext';
import type { GrowthMetrics } from '../../../types';

vi.mock('../../../services/api/analytics.service', () => ({
  AnalyticsService: { getGrowthMetrics: vi.fn() },
}));
vi.mock('../../../services/api/saved-report.service', () => ({
  SavedReportService: { getSavedReports: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../../../services/api/population.service', () => ({
  PopulationService: { getPopulations: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../../../services/api/activity-category.service', () => ({
  activityCategoryService: { getActivityCategories: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../../../services/api/activity-type.service', () => ({
  ActivityTypeService: { getActivityTypes: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../../../services/api/venue.service', () => ({
  VenueService: { getVenuesFlexible: vi.fn().mockResolvedValue({ data: [], pagination: {} }) },
}));
vi.mock('../../../hooks/useGlobalGeographicFilter', () => ({
  useGlobalGeographicFilter: () => ({ selectedGeographicAreaId: null, setSelectedGeographicAreaId: vi.fn() }),
}));

const point = (date: string, uniqueActivities: number, uniqueParticipants: number, totalParticipation: number) => ({
  date,
  uniqueActivities,
  uniqueParticipants,
  totalParticipation,
});

const COHORTS = ['Adult', 'Child', 'Junior Youth', 'Unknown', 'Young Adult', 'Youth'];

function renderDashboard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <AuthProvider
          value={{
            user: { id: 'u1', email: 'test@example.com', role: 'ADMINISTRATOR', displayName: 'Test User' },
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            refreshToken: vi.fn(),
          }}
        >
          <NotificationProvider>
            <GrowthDashboard runReportTrigger={1} />
          </NotificationProvider>
        </AuthProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

function chartsOf(container: HTMLElement) {
  const wrapper = createWrapper(container);
  const lineChart = (label: string) =>
    wrapper.findAllLineCharts().find((chart) => chart.getElement().querySelector(`[aria-label="${label}"]`));
  return {
    activities: () => lineChart('Unique Activities Over Time'),
    participants: () => lineChart('Unique Participants Over Time'),
    areaCharts: () => wrapper.findAllAreaCharts(),
  };
}

describe('GrowthDashboard charts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  describe('"All" view', () => {
    const metrics: GrowthMetrics = {
      timeSeries: [point('2025-01', 4, 10, 12), point('2025-02', 6, 9, 15)],
    };

    beforeEach(() => {
      vi.mocked(AnalyticsService.getGrowthMetrics).mockResolvedValue(metrics);
    });

    it('draws unique activities and participants as single total lines, and participation as an area', async () => {
      const { container } = renderDashboard();
      const charts = chartsOf(container);

      await waitFor(() => expect(charts.activities()).toBeDefined());

      expect(charts.activities()!.findSeries().length).toBe(1);
      expect(charts.participants()!.findSeries().length).toBe(1);
      expect(charts.areaCharts()).toHaveLength(1);
      expect(charts.areaCharts()[0].findSeries().length).toBe(1);
      // No legend is needed for a single line
      expect(screen.queryByTestId('locked-legend-item')).toBeNull();
    });

    it('shows growth from the totals', async () => {
      renderDashboard();

      await waitFor(() => expect(screen.getByText('Activity Growth')).toBeInTheDocument());
      expect(screen.getByText('+2')).toBeInTheDocument();
      expect(screen.getByText('-1')).toBeInTheDocument();
      expect(screen.getByText('+3')).toBeInTheDocument();
    });
  });

  describe('"Age Cohort" view', () => {
    // One activity serves Youth and Junior Youth, so each cohort counts it once and the cohorts add up to more than the total
    const metrics: GrowthMetrics = {
      timeSeries: [point('2025-01', 1, 4, 4), point('2025-02', 2, 5, 6)],
      groupedTimeSeries: Object.fromEntries(
        COHORTS.map((cohort) => {
          if (cohort === 'Youth') return [cohort, [point('2025-01', 1, 1, 1), point('2025-02', 1, 1, 1)]];
          if (cohort === 'Junior Youth') return [cohort, [point('2025-01', 1, 3, 3), point('2025-02', 2, 4, 5)]];
          return [cohort, [point('2025-01', 0, 0, 0), point('2025-02', 0, 0, 0)]];
        })
      ),
    };

    beforeEach(() => {
      localStorage.setItem('growthChartViewMode', 'ageCohort');
      vi.mocked(AnalyticsService.getGrowthMetrics).mockResolvedValue(metrics);
    });

    it('requests the age cohort breakdown', async () => {
      renderDashboard();

      await waitFor(() => expect(AnalyticsService.getGrowthMetrics).toHaveBeenCalled());
      expect(vi.mocked(AnalyticsService.getGrowthMetrics).mock.calls.at(-1)![0]!.groupBy).toBe('ageCohort');
    });

    it('draws a total line plus one independent line per cohort for unique activities and participants', async () => {
      const { container } = renderDashboard();
      const charts = chartsOf(container);

      await waitFor(() => expect(charts.activities()?.findSeries().length).toBe(1 + COHORTS.length));
      expect(charts.participants()!.findSeries().length).toBe(1 + COHORTS.length);
    });

    it('keeps total participation as a stacked area of the cohorts, without a total line', async () => {
      const { container } = renderDashboard();
      const charts = chartsOf(container);

      await waitFor(() => expect(charts.areaCharts()[0]?.findSeries().length).toBe(COHORTS.length));
      expect(charts.areaCharts()).toHaveLength(1);
    });

    it('shows the totals in the legends as items that cannot be hidden', async () => {
      renderDashboard();

      await waitFor(() => expect(screen.getAllByTestId('locked-legend-item')).toHaveLength(2));
      const locked = screen.getAllByTestId('locked-legend-item').map((el) => el.textContent);
      expect(locked).toEqual([TOTAL_UNIQUE_ACTIVITIES, TOTAL_UNIQUE_PARTICIPANTS]);
      expect(screen.queryByRole('button', { name: new RegExp(`Toggle ${TOTAL_UNIQUE_ACTIVITIES}`) })).toBeNull();
    });

    it('keeps the total line when every cohort is hidden', async () => {
      const { container } = renderDashboard();
      const charts = chartsOf(container);

      await waitFor(() => expect(charts.activities()?.findSeries().length).toBe(1 + COHORTS.length));

      // The first legend on the page belongs to the Unique Activities chart
      const activityLegend = screen.getAllByRole('group', { name: 'Chart legend' })[0];
      COHORTS.forEach((cohort) => {
        const toggle = activityLegend.querySelector(`[aria-label="Toggle ${cohort} series off"]`)!;
        fireEvent.click(toggle);
      });

      await waitFor(() => expect(charts.activities()!.findSeries().length).toBe(1));
      // The other charts are unaffected
      expect(charts.participants()!.findSeries().length).toBe(1 + COHORTS.length);
    });

    it('no longer explains or formats fractional activity counts', async () => {
      const { container } = renderDashboard();
      const charts = chartsOf(container);

      await waitFor(() => expect(charts.activities()).toBeDefined());
      expect(container.textContent).not.toMatch(/fraction/i);
      // Y ticks are whole numbers, not two-decimal values
      const ticks = charts.activities()!.findYTicks().map((tick) => tick.getElement().textContent ?? '');
      ticks.forEach((tick) => expect(tick).not.toMatch(/\.\d\d$/));
    });

    it('shows growth numbers from the totals, not from the sum of the cohorts', async () => {
      renderDashboard();

      // Totals go 1 -> 2 activities, 4 -> 5 participants, 4 -> 6 participation; the cohorts alone would give +1, +1, +2
      await waitFor(() => expect(screen.getByText('Activity Growth')).toBeInTheDocument());
      expect(screen.getAllByText('+1')).toHaveLength(2);
      expect(screen.getByText('+2')).toBeInTheDocument();
    });
  });

  describe('"Activity Type" view', () => {
    beforeEach(() => {
      localStorage.setItem('growthChartViewMode', 'type');
      vi.mocked(AnalyticsService.getGrowthMetrics).mockResolvedValue({
        timeSeries: [point('2025-01', 2, 2, 3), point('2025-02', 2, 2, 3)],
        groupedTimeSeries: {
          'Study Circle': [point('2025-01', 1, 2, 2), point('2025-02', 1, 2, 2)],
          Devotional: [point('2025-01', 1, 1, 1), point('2025-02', 1, 1, 1)],
        },
      });
    });

    it('draws the total next to each type', async () => {
      const { container } = renderDashboard();
      const charts = chartsOf(container);

      await waitFor(() => expect(charts.participants()?.findSeries().length).toBe(3));
      expect(charts.activities()!.findSeries().length).toBe(3);
      expect(charts.areaCharts()[0].findSeries().length).toBe(2);
    });
  });
});
