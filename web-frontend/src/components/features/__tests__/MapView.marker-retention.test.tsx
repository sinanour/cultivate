import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { MapView } from '../MapView.optimized';
import { MapDataService, type ActivityMarker, type PaginatedResponse } from '../../../services/api/map-data.service';
import { ActivityTypeService } from '../../../services/api/activity-type.service';
import { GlobalGeographicFilterProvider } from '../../../contexts/GlobalGeographicFilterContext';

const { mockMap, mapState, markerProps } = vi.hoisted(() => {
  const mapState = { west: 0, onMoveEnd: () => {} };
  return {
    mapState,
    markerProps: [] as Array<{ position: [number, number]; icon: unknown }>,
    mockMap: {
      getBounds: () => ({
        getSouthWest: () => ({ lat: -10, lng: mapState.west }),
        getNorthEast: () => ({ lat: 10, lng: mapState.west + 20 }),
      }),
      fitBounds: () => {},
      on: (event: string, handler: () => void) => {
        if (event === 'moveend') mapState.onMoveEnd = handler;
      },
      off: () => {},
    },
  };
});

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: any) => <div>{children}</div>,
  TileLayer: () => null,
  Marker: ({ position, icon }: any) => {
    markerProps.push({ position, icon });
    return <div data-testid={`pin-${position[1]}`} />;
  },
  Popup: () => null,
  useMap: () => mockMap,
}));
vi.mock('react-leaflet-cluster', () => ({ default: ({ children }: any) => <div>{children}</div> }));
vi.mock('leaflet', () => ({ Icon: class MockIcon {}, divIcon: () => ({}), point: () => ({}) }));
vi.mock('../../../services/api/map-data.service');
vi.mock('../../../services/api/activity-type.service');
// Used by GlobalGeographicFilterProvider, which would call the real API
vi.mock('../../../services/api/geographic-area.service', () => ({
  GeographicAreaService: { getGeographicAreasFlexible: async () => [] },
}));
vi.mock('../../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: 'ADMINISTRATOR' }, isAuthenticated: true }),
}));

const marker = (longitude: number): ActivityMarker => ({
  id: `activity-${longitude}`,
  latitude: 1,
  longitude,
  activityTypeId: 'type-1',
  activityCategoryId: 'category-1',
});

const response = (longitudes: number[], page = 1, totalPages = 1): PaginatedResponse<ActivityMarker> => ({
  data: longitudes.map(marker),
  pagination: { page, limit: 100, total: longitudes.length * totalPages, totalPages },
});

describe('MapView - Marker Retention', () => {
  let resolvers: Array<(value: PaginatedResponse<ActivityMarker>) => void>;
  const pins = () => screen.queryAllByTestId(/^pin-/).map(pin => pin.dataset.testid).sort();
  const resolveNext = async (value: PaginatedResponse<ActivityMarker>) => {
    await waitFor(() => expect(resolvers.length).toBeGreaterThan(0));
    await act(async () => resolvers.shift()!(value));
  };
  const panTo = (west: number) => {
    mapState.west = west;
    mapState.onMoveEnd();
  };

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (status?: string) => (
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <GlobalGeographicFilterProvider>
          <MapView mode="activitiesByType" status={status} />
        </GlobalGeographicFilterProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );

  // Render and load pins 1 and 2 for the initial viewport
  const renderLoaded = async () => {
    const result = render(ui());
    // Discard the fetch made before the viewport was known
    await waitFor(() => {
      expect(vi.mocked(MapDataService.getActivityMarkers).mock.lastCall?.[1]).toBeDefined();
    });
    resolvers = resolvers.slice(-1);
    await resolveNext(response([1, 2]));
    expect(pins()).toEqual(['pin-1', 'pin-2']);
    return result;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mapState.west = 0;
    markerProps.length = 0;
    resolvers = [];
    vi.mocked(ActivityTypeService.getActivityTypes).mockResolvedValue([]);
    vi.mocked(MapDataService.getActivityMarkers).mockImplementation(
      () => new Promise(resolve => { resolvers.push(resolve); })
    );
  });

  it('should keep pins mounted while a new viewport loads, then drop only the absent ones', async () => {
    await renderLoaded();
    const pin2 = screen.getByTestId('pin-2');

    panTo(1);
    await waitFor(() => expect(resolvers).toHaveLength(1));
    expect(pins()).toEqual(['pin-1', 'pin-2']);

    // First of two batches: pin 1 may still be in the second batch
    await resolveNext(response([3], 1, 2));
    expect(pins()).toEqual(['pin-1', 'pin-2', 'pin-3']);

    await resolveNext(response([2], 2, 2));
    expect(pins()).toEqual(['pin-2', 'pin-3']);
    expect(screen.getByTestId('pin-2')).toBe(pin2);

    // A new position reference would make the cluster group remove and re-add the pin
    const pin2Props = markerProps.filter(props => props.position[1] === 2);
    expect(new Set(pin2Props.map(props => props.position)).size).toBe(1);
    expect(new Set(pin2Props.map(props => props.icon)).size).toBe(1);
  });

  it('should remove all pins when the new viewport is empty', async () => {
    await renderLoaded();
    panTo(50);
    await resolveNext({ data: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 0 } });
    expect(pins()).toEqual([]);
    expect(screen.getByText('No markers in current viewport')).toBeInTheDocument();
  });

  it('should clear pins immediately when filters change', async () => {
    const { rerender } = await renderLoaded();
    rerender(ui('ACTIVE'));
    expect(pins()).toEqual([]);
  });
});
