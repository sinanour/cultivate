import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
    Container,
    Header,
    SpaceBetween,
    Table,
    Box,
} from '@cloudscape-design/components';
import { AnalyticsService } from '../services/api/analytics.service';
import { useGlobalGeographicFilter } from '../hooks/useGlobalGeographicFilter';
import type { GeographicAnalytics } from '../types';
import { DateRangeFilter } from '../components/common/DateRangeFilter';
import { resolveEngagementDateTimeRange, type DateRange } from '../utils/date-range.utils';

export default function GeographicAnalyticsDashboardPage() {
    const [dateRange, setDateRange] = useState<DateRange | null>(null);
    const { selectedGeographicAreaId } = useGlobalGeographicFilter();

    const { data: geographicResponse, isLoading } = useQuery({
        queryKey: ['geographic-analytics', dateRange, selectedGeographicAreaId],
        queryFn: () => {
            // Without a date range, the engagement in each area today
            const { startDate, endDate } = resolveEngagementDateTimeRange(dateRange);

            return AnalyticsService.getGeographicAnalytics(
                selectedGeographicAreaId || undefined, // parentGeographicAreaId
                startDate,
                endDate
            );
        },
    });
    
    const geographicData = geographicResponse?.data || [];

    return (
        <SpaceBetween size="l">
            <Header variant="h1">Geographic Analytics</Header>

            <Container
                header={
                    <Header
                        variant="h2"
                        actions={
                            <DateRangeFilter value={dateRange} onChange={setDateRange} allowAllTime={false} />
                        }
                    >
                        Engagement by Geographic Area
                    </Header>
                }
            >
                <Table
                    columnDefinitions={[
                        {
                            id: 'name',
                            header: 'Geographic Area',
                            cell: (item: GeographicAnalytics) => item.geographicAreaName,
                            sortingField: 'geographicAreaName',
                        },
                        {
                            id: 'areaType',
                            header: 'Area Type',
                            cell: (item: GeographicAnalytics) => item.areaType,
                            sortingField: 'areaType',
                        },
                        {
                            id: 'activityCount',
                            header: 'Activities',
                            cell: (item: GeographicAnalytics) => item.activityCount,
                            sortingField: 'activityCount',
                        },
                        {
                            id: 'participantCount',
                            header: 'Participants',
                            cell: (item: GeographicAnalytics) => item.participantCount,
                            sortingField: 'participantCount',
                        },
                        {
                            id: 'participationCount',
                            header: 'Participation',
                            cell: (item: GeographicAnalytics) => item.participationCount,
                            sortingField: 'participationCount',
                        },
                    ]}
                    items={geographicData || []}
                    loading={isLoading}
                    loadingText="Loading geographic analytics..."
                    sortingDisabled={false}
                    empty={
                        <Box textAlign="center" color="inherit">
                            <b>No geographic data</b>
                            <Box padding={{ bottom: 's' }} variant="p" color="inherit">
                                No geographic analytics data available for the selected period.
                            </Box>
                        </Box>
                    }
                />
            </Container>
        </SpaceBetween>
    );
}
