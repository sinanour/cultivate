import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Container from '@cloudscape-design/components/container';
import Header from '@cloudscape-design/components/header';
import SpaceBetween from '@cloudscape-design/components/space-between';
import ColumnLayout from '@cloudscape-design/components/column-layout';
import Box from '@cloudscape-design/components/box';
import SegmentedControl from '@cloudscape-design/components/segmented-control';
import type { PropertyFilterProps } from '@cloudscape-design/components/property-filter';
import Popover from '@cloudscape-design/components/popover';
import Icon from '@cloudscape-design/components/icon';
import Spinner from '@cloudscape-design/components/spinner';
import { AnalyticsService, type GrowthMetricsParams } from '../../services/api/analytics.service';
import { useGlobalGeographicFilter } from '../../hooks/useGlobalGeographicFilter';
import { useAuth } from '../../hooks/useAuth';
import { InteractiveLegend, type LegendItem } from '../common/InteractiveLegend';
import { useInteractiveLegend } from '../../hooks/useInteractiveLegend';
import { TimeSeriesAreaChart } from '../common/TimeSeriesAreaChart';
import { TimeSeriesLineChart } from '../common/TimeSeriesLineChart';
import { 
  FilterGroupingPanel, 
  type FilterGroupingState, 
  type FilterGroupingControls,
  type GroupingDimension as FilterGroupingDimension 
} from '../common/FilterGroupingPanel';
import type { TimePeriod } from '../../utils/constants';
import { SavedReportsBar } from '../saved-reports/SavedReportsBar';
import { useReportFilterProperties } from '../../hooks/useReportFilterProperties';
import { useSavedReports } from '../../hooks/useSavedReports';
import type { ReportState } from '../../utils/saved-report.utils';
import { PullToRefreshWrapper } from '../common/PullToRefreshWrapper';
import { invalidatePageCaches, getDashboardQueryKeys } from '../../utils/cache-invalidation.utils';
import { readDateRangeParams, resolveDateTimeRange, type DateRange } from '../../utils/date-range.utils';
import { buildGrowthChartData, calculateGrowthDeltas, groupDataKey } from '../../utils/growth-chart.utils';

// A trend needs a stretch of time, so the dashboard opens on the last year rather than on today alone
const DEFAULT_DATE_RANGE: DateRange = { type: 'relative', amount: 1, unit: 'year' };

// Consistent color palette for activity types/categories
const COLOR_PALETTE = [
  '#0088FE', // Blue
  '#00C49F', // Green
  '#FFBB28', // Yellow
  '#FF8042', // Orange
  '#8884D8', // Purple
  '#82CA9D', // Light Green
  '#FFC658', // Light Orange
  '#8DD1E1', // Light Blue
  '#D084D0', // Pink
  '#A4DE6C', // Lime
];

// Colors of the single line per chart in the "All" view
const UNIQUE_ACTIVITIES_COLOR = '#00C49F';
const UNIQUE_PARTICIPANTS_COLOR = '#0088FE';
// The total line drawn alongside a breakdown; neutral so it doesn't read as one of the groups
const TOTAL_COLOR = '#5F6B7A';

export const TOTAL_UNIQUE_ACTIVITIES = 'Total Unique Activities';
export const TOTAL_UNIQUE_PARTICIPANTS = 'Total Unique Participants';

// Get consistent color for a group name
function getColorForGroup(groupName: string, allGroups: string[]): string {
  const index = allGroups.indexOf(groupName);
  return COLOR_PALETTE[index % COLOR_PALETTE.length];
}

type ViewMode = 'all' | 'type' | 'category' | 'ageCohort';

interface GrowthDashboardProps {
  runReportTrigger?: number; // Increment this to trigger report execution
  onLoadingChange?: (isLoading: boolean) => void; // Callback to notify parent of loading state
}

export function GrowthDashboard({ runReportTrigger = 0, onLoadingChange }: GrowthDashboardProps = {}) {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const { selectedGeographicAreaId } = useGlobalGeographicFilter();
  const { user } = useAuth();

  // Initialize state from URL parameters
  const [period, setPeriod] = useState<TimePeriod>(() => {
    const urlPeriod = searchParams.get('period');
    return (urlPeriod as TimePeriod) || 'MONTH';
  });

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    // First check URL parameter (new name)
    const urlGroupBy = searchParams.get('growthGroupBy');
    if (urlGroupBy === 'all' || urlGroupBy === 'type' || urlGroupBy === 'category' || urlGroupBy === 'ageCohort') {
      return urlGroupBy;
    }
    
    // Backward compatibility: check old param name
    const oldGroupBy = searchParams.get('groupBy');
    if (oldGroupBy === 'all' || oldGroupBy === 'type' || oldGroupBy === 'category' || oldGroupBy === 'ageCohort') {
      return oldGroupBy;
    }
    
    // Then check localStorage
    const stored = localStorage.getItem('growthChartViewMode');
    if (stored === 'all' || stored === 'type' || stored === 'category' || stored === 'ageCohort') {
      return stored;
    }
    
    // Default to 'all'
    return 'all';
  });

  const [dateRange, setDateRange] = useState<FilterGroupingState['dateRange']>(
    () => readDateRangeParams(searchParams, 'filter_') ?? readDateRangeParams(searchParams) ?? DEFAULT_DATE_RANGE
  );

  // Run Report pattern: track whether report has been executed
  const [hasRunReport, setHasRunReport] = useState(false);
  // Set when Run Report asks the panel to apply its filters, so the run starts in the same update as the filters
  // apply. Enabling the query any earlier would fetch once with the old filters and again with the new ones.
  const runRequested = useRef(false);

  // Ref to trigger FilterGroupingPanel's internal update
  const triggerFilterUpdate = useRef<(() => void) | null>(null);
  
  // Ref to capture current period value for handleFilterUpdate
  const periodRef = useRef(period);
  
  // Keep periodRef in sync with period state
  useEffect(() => {
    periodRef.current = period;
  }, [period]);

  // Track applied state (only updated when Run Report is clicked)
  const [appliedDateRange, setAppliedDateRange] = useState<FilterGroupingState['dateRange']>(null);
  const [appliedFilterQuery, setAppliedFilterQuery] = useState<PropertyFilterProps.Query>({ tokens: [], operation: 'and' });
  const [appliedViewMode, setAppliedViewMode] = useState<ViewMode>('all');
  const [appliedPeriod, setAppliedPeriod] = useState<TimePeriod>('MONTH');

  const [propertyFilterQuery, setPropertyFilterQuery] = useState<PropertyFilterProps.Query>({
    tokens: [],
    operation: 'and',
  });
  
  const { filterProperties, getIds, resolveId, rememberId } = useReportFilterProperties();

  const groupingDimensionsConfig: FilterGroupingDimension[] = [
    { value: 'all', label: 'All' },
    { value: 'type', label: 'Activity Type' },
    { value: 'category', label: 'Activity Category' },
    { value: 'ageCohort', label: 'Age Cohort' },
  ];

  // Handler for FilterGroupingPanel updates
  // This is called when Run Report button triggers it via the ref
  const handleFilterUpdate = useCallback((state: FilterGroupingState) => {
    if (runRequested.current) {
      runRequested.current = false;
      setHasRunReport(true);
    }

    // Always update pending state (for display in FilterGroupingPanel)
    setDateRange(state.dateRange);
    setPropertyFilterQuery(state.filterTokens);
    if (typeof state.grouping === 'string') {
      setViewMode(state.grouping as ViewMode);
    }
    
    // Update applied state (used in queryKey)
    setAppliedDateRange(state.dateRange);
    setAppliedFilterQuery(state.filterTokens);
    if (typeof state.grouping === 'string') {
      setAppliedViewMode(state.grouping as ViewMode);
    }
    // Use the current period value from ref (not from closure)
    setAppliedPeriod(periodRef.current);
  }, []); // No dependencies - stable callback

  // Saved reports: the panel registers how to show and run one
  const filterControls = useRef<FilterGroupingControls | null>(null);
  const [panelState, setPanelState] = useState<FilterGroupingState | null>(null);
  const currentReport = useMemo(() => panelState && { ...panelState, period }, [panelState, period]);
  const runSavedReport = useCallback(({ period: savedPeriod, ...state }: ReportState) => {
    if (savedPeriod) {
      periodRef.current = savedPeriod; // handleFilterUpdate reads it right away
      setPeriod(savedPeriod);
    }
    setHasRunReport(true);
    filterControls.current?.apply(state);
  }, []);
  const syncUrl = useCallback((state?: ReportState) => filterControls.current?.syncUrl(state), []);
  const savedReports = useSavedReports({
    reportType: 'GROWTH',
    current: currentReport,
    resolveId,
    rememberId,
    run: runSavedReport,
    syncUrl,
  });

  // Store view mode in localStorage
  useEffect(() => {
    try {
      localStorage.setItem('growthChartViewMode', viewMode);
    } catch (error) {
      console.error('Failed to save view mode to localStorage:', error);
    }
  }, [viewMode]);

  const { data: metrics, isFetching: isLoading } = useQuery({
    queryKey: ['growthMetrics', appliedDateRange, appliedPeriod, selectedGeographicAreaId, appliedFilterQuery, appliedViewMode],
    queryFn: () => {
      // Convert date range to ISO datetime format for API
      const { startDate, endDate } = resolveDateTimeRange(appliedDateRange);
      
      // Convert the names in the filter tokens to IDs
      const activityCategoryIds = getIds(appliedFilterQuery, 'activityCategory');
      const activityTypeIds = getIds(appliedFilterQuery, 'activityType');
      const venueIds = getIds(appliedFilterQuery, 'venue');
      const populationIds = getIds(appliedFilterQuery, 'population');
      
      const params: GrowthMetricsParams = {
        startDate,
        endDate,
        period: appliedPeriod,
        activityCategoryIds,
        activityTypeIds,
        geographicAreaIds: selectedGeographicAreaId ? [selectedGeographicAreaId] : undefined,
        venueIds,
        populationIds,
        groupBy: appliedViewMode === 'all' ? undefined : appliedViewMode,
      };
      
      return AnalyticsService.getGrowthMetrics(params);
    },
    enabled: hasRunReport, // Only fetch when report has been run
    placeholderData: (previousData) => previousData, // Prevent flicker by keeping stale data visible while fetching
  });

  // Handler for Run Report button (triggered by parent via runReportTrigger prop)
  useEffect(() => {
    if (runReportTrigger > 0) {
      // Have FilterGroupingPanel call handleFilterUpdate with its current state, which starts the run
      if (triggerFilterUpdate.current) {
        runRequested.current = true;
        triggerFilterUpdate.current();
      }
    }
  }, [runReportTrigger]);

  // Notify parent of loading state changes
  useEffect(() => {
    if (onLoadingChange) {
      onLoadingChange(isLoading);
    }
  }, [isLoading, onLoadingChange]);

  // Update the renderWithLoadingState helper to use actual isLoading state
  const renderWithLoadingState = (content: React.ReactNode, emptyMessage: string = 'Click "Run Report" to view data') => {
    if (!hasRunReport) {
      return (
        <Box textAlign="center" padding="xxl" color="text-body-secondary">
          {emptyMessage}
        </Box>
      );
    }
    
    // When loading after first run, show content (don't replace with spinner)
    // The spinner will be shown in the header
    return content;
  };

  // Helper to render header with loading indicator
  const renderHeaderWithLoading = (title: string) => {
    return (
      <SpaceBetween size="xs" direction="horizontal">
        <span>{title}</span>
        {hasRunReport && isLoading && (
          <Spinner size="normal" />
        )}
      </SpaceBetween>
    );
  };

  // Prepare data for grouped view (before hooks)
  const groupNames = useMemo(
    () => (metrics?.groupedTimeSeries ? Object.keys(metrics.groupedTimeSeries).sort() : []),
    [metrics]
  );
  const groupColors = groupNames.reduce((acc, name) => {
    acc[name] = getColorForGroup(name, groupNames);
    return acc;
  }, {} as Record<string, string>);

  // Prepare legend items for interactive legends (before hooks)
  const isGrouped = appliedViewMode !== 'all';
  const groupLegendItems = (metric: 'uniqueParticipants' | 'uniqueActivities' | 'totalParticipation'): LegendItem[] =>
    groupNames.map((name) => ({ name, color: groupColors[name], dataKey: groupDataKey(metric, name) }));

  // Unique counts are not additive across groups, so they are drawn as independent lines next to an always-visible total
  const activityTotalItem: LegendItem = {
    name: TOTAL_UNIQUE_ACTIVITIES,
    color: isGrouped ? TOTAL_COLOR : UNIQUE_ACTIVITIES_COLOR,
    dataKey: 'uniqueActivities',
    locked: true,
  };
  const participantTotalItem: LegendItem = {
    name: TOTAL_UNIQUE_PARTICIPANTS,
    color: isGrouped ? TOTAL_COLOR : UNIQUE_PARTICIPANTS_COLOR,
    dataKey: 'uniqueParticipants',
    locked: true,
  };

  const participantLegendItems: LegendItem[] = isGrouped
    ? [participantTotalItem, ...groupLegendItems('uniqueParticipants')]
    : [participantTotalItem];

  const activityLegendItems: LegendItem[] = isGrouped
    ? [activityTotalItem, ...groupLegendItems('uniqueActivities')]
    : [activityTotalItem];

  // Participation is additive, so its groups stack up to the total
  const participationLegendItems: LegendItem[] = isGrouped ? groupLegendItems('totalParticipation') : [];

  // Use interactive legend hooks (MUST be called before any conditional returns)
  const participantLegend = useInteractiveLegend('growth-participants', participantLegendItems);
  const activityLegend = useInteractiveLegend('growth-activities', activityLegendItems);
  const participationLegend = useInteractiveLegend('growth-participation', participationLegendItems);

  // No longer show full-page loading spinner - we'll show spinners in headers
  // if (isLoading) {
  //   return <LoadingSpinner text="Loading growth metrics..." />;
  // }

  // The totals are always returned; the grouped series accompany them when a breakdown is applied
  const hasData = !!metrics && (
    (metrics.timeSeries?.length ?? 0) > 0 ||
    (isGrouped && Object.keys(metrics.groupedTimeSeries ?? {}).length > 0)
  );

  // Growth from the first period to the last, from the totals
  const {
    uniqueActivities: activityGrowth,
    uniqueParticipants: participantGrowth,
    totalParticipation: participationGrowth,
  } = calculateGrowthDeltas(metrics?.timeSeries);

  // One row per period holding the totals and every group's values
  const chartData = useMemo(
    () => buildGrowthChartData(metrics, isGrouped ? groupNames : []),
    [metrics, isGrouped, groupNames]
  );

  // Pull-to-refresh handler
  const handlePullToRefresh = useCallback(async () => {
    // Invalidate caches
    await invalidatePageCaches(queryClient, {
      queryKeys: getDashboardQueryKeys('growth'),
      clearLocalStorage: false // Preserve filter selections
    });

    // Re-run the report with current filters
    if (triggerFilterUpdate.current) {
      triggerFilterUpdate.current();
    }
  }, [queryClient]);

  return (
    <PullToRefreshWrapper onRefresh={handlePullToRefresh}>
      <SpaceBetween size="l">
      {/* Filters Section */}
      <Container
        header={
          <Header variant="h3">Filters and Grouping</Header>
        }
      >
        <SpaceBetween size="m">
          <SavedReportsBar savedReports={savedReports} />

          {/* Time Period Selector */}
          <div>
            <Box variant="awsui-key-label" margin={{ bottom: 'xs' }}>Time Period</Box>
            <SegmentedControl
              selectedId={period}
              onChange={({ detail }) => setPeriod(detail.selectedId as TimePeriod)}
              label="Time period aggregation"
              options={[
                { id: 'DAY', text: 'Daily' },
                { id: 'WEEK', text: 'Weekly' },
                { id: 'MONTH', text: 'Monthly' },
                { id: 'YEAR', text: 'Yearly' },
              ]}
            />
          </div>

          {/* FilterGroupingPanel */}
          <FilterGroupingPanel
            filterProperties={filterProperties}
            groupingMode="exclusive"
            groupingDimensions={groupingDimensionsConfig}
            initialDateRange={dateRange}
            initialFilterTokens={propertyFilterQuery}
            initialGrouping={viewMode}
            onApply={handleFilterUpdate}
            onRegisterTrigger={(trigger) => { triggerFilterUpdate.current = trigger; }}
            onRegisterControls={(controls) => { filterControls.current = controls; }}
            onChange={setPanelState}
            extendUrl={(params, state) => savedReports.extendUrl(params, { period: periodRef.current, ...state })}
            applyMode="manual"
            isLoading={isLoading}
            suppressVenueOptions={user?.role === 'PII_RESTRICTED'}
          />
        </SpaceBetween>
      </Container>

      {/* Growth numbers come from the totals, which are returned in every view mode */}
      {hasRunReport && hasData && (
        <ColumnLayout columns={3} variant="text-grid">
          <Container>
            <Box variant="awsui-key-label">Activity Growth</Box>
            <Box fontSize="display-l" fontWeight="bold" color={activityGrowth >= 0 ? 'text-status-success' : 'text-status-error'}>
              {activityGrowth >= 0 ? '+' : ''}{activityGrowth}
            </Box>
          </Container>
          <Container>
            <SpaceBetween size="xs" direction="horizontal">
              <Box variant="awsui-key-label">Participant Growth</Box>
              <Popover
                dismissButton={false}
                position="top"
                size="small"
                triggerType="custom"
                content={
                  <Box variant="p">
                    <strong>Unique Participants:</strong> The count of distinct individuals involved in activities. 
                    The same person involved in multiple activities is counted only once.
                  </Box>
                }
              >
                <Icon name="status-info" variant="link" />
              </Popover>
            </SpaceBetween>
            <Box fontSize="display-l" fontWeight="bold" color={participantGrowth >= 0 ? 'text-status-success' : 'text-status-error'}>
              {participantGrowth >= 0 ? '+' : ''}{participantGrowth}
            </Box>
          </Container>
          <Container>
            <SpaceBetween size="xs" direction="horizontal">
              <Box variant="awsui-key-label">Participation Growth</Box>
              <Popover
                dismissButton={false}
                position="top"
                size="small"
                triggerType="custom"
                content={
                  <Box variant="p">
                    <strong>Total Participation:</strong> The sum of all participant-activity associations. 
                    The same person involved in 3 activities contributes 3 to this count.
                  </Box>
                }
              >
                <Icon name="status-info" variant="link" />
              </Popover>
            </SpaceBetween>
            <Box fontSize="display-l" fontWeight="bold" color={participationGrowth >= 0 ? 'text-status-success' : 'text-status-error'}>
              {participationGrowth >= 0 ? '+' : ''}{participationGrowth}
            </Box>
          </Container>
        </ColumnLayout>
      )}

      {/* Unique Activities Over Time Chart */}
        <Container header={
          <Header variant="h3">
            {renderHeaderWithLoading('Unique Activities Over Time')}
          </Header>
        }>
        {renderWithLoadingState(
          <>
            {isGrouped && (
              <InteractiveLegend
                chartId="growth-activities"
                series={activityLegendItems}
                onVisibilityChange={activityLegend.handleVisibilityChange}
              />
            )}
            {hasData ? (
              <TimeSeriesLineChart
                data={chartData}
                series={activityLegend.getVisibleSeries()}
                yTitle="Unique Activities"
                ariaLabel="Unique Activities Over Time"
              />
        ) : (
          <Box textAlign="center" padding="l">
            <b>No data available</b>
          </Box>
        )}
          </>,
          'Click "Run Report" to view activities over time'
        )}
      </Container>

      {/* Unique Participants Over Time Chart */}
        <Container header={
          <Header variant="h3">
            {renderHeaderWithLoading('Unique Participants Over Time')}
          </Header>
        }>
        {renderWithLoadingState(
          <>
            {isGrouped && (
              <InteractiveLegend
                chartId="growth-participants"
                series={participantLegendItems}
                onVisibilityChange={participantLegend.handleVisibilityChange}
              />
            )}
            {hasData ? (
              <TimeSeriesLineChart
                data={chartData}
                series={participantLegend.getVisibleSeries()}
                yTitle="Unique Participants"
                ariaLabel="Unique Participants Over Time"
              />
        ) : (
          <Box textAlign="center" padding="l">
            <b>No data available</b>
          </Box>
        )}
          </>,
          'Click "Run Report" to view participants over time'
        )}
      </Container>

      {/* Total Participation Over Time Chart */}
        <Container header={
          <Header variant="h3">
            {renderHeaderWithLoading('Total Participation Over Time')}
          </Header>
        }>
        {renderWithLoadingState(
          <>
            {isGrouped && participationLegendItems.length > 0 && (
              <InteractiveLegend
                chartId="growth-participation"
                series={participationLegendItems}
                onVisibilityChange={participationLegend.handleVisibilityChange}
              />
            )}
            {hasData ? (
              <TimeSeriesAreaChart
                data={chartData}
                series={!isGrouped
                  ? [{ name: 'Total Participation', color: '#FFBB28', dataKey: 'totalParticipation' }]
                  : participationLegend.getVisibleSeries()}
                yTitle="Total Participation"
                ariaLabel="Total Participation Over Time"
              />
        ) : (
          <Box textAlign="center" padding="l">
            <b>No data available</b>
          </Box>
        )}
          </>,
          'Click "Run Report" to view participation over time'
        )}
      </Container>
    </SpaceBetween>
    </PullToRefreshWrapper>
  );
}
