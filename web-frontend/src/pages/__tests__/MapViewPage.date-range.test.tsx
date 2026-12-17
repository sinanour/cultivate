import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MapViewPage from '../MapViewPage';

const mapView = vi.hoisted(() => vi.fn((_props: { startDate?: string; endDate?: string }) => null));

vi.mock('../../components/features/MapView.optimized', () => ({ MapView: mapView }));
vi.mock('../../components/common/FilterGroupingPanel', () => ({ FilterGroupingPanel: () => null }));
vi.mock('../../services/api/population.service', () => ({
  PopulationService: { getPopulations: vi.fn().mockResolvedValue([]) },
}));

function datesFor(search: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/map${search}`]}>
        <MapViewPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { startDate, endDate } = mapView.mock.lastCall![0];
  return { startDate, endDate };
}

describe('MapViewPage date range', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2025-06-15T12:00:00Z') });
    mapView.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['today when none is selected', '', '2025-06-15', '2025-06-15'],
    ['the selected absolute range', '?startDate=2024-01-01&endDate=2024-12-31', '2024-01-01', '2024-12-31'],
    ['an open-ended range', '?startDate=2024-01-01', '2024-01-01', undefined],
    ['the selected relative range', '?relativePeriod=-30d', '2025-05-16', '2025-06-15'],
    ['no dates for all time', '?dateRange=all', undefined, undefined],
  ])('uses %s', (_name, search, startDate, endDate) => {
    expect(datesFor(search)).toEqual({ startDate, endDate });
  });
});
