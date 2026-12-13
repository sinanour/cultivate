import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MapContainer, Marker, TileLayer } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import type { Map as LeafletMap, Marker as LeafletMarker } from 'leaflet';
import { getClusterRadius } from '../map-clustering.utils';

const CENTER: [number, number] = [49.28, -123.12];

// Uses the real clustering library, since the behaviour under test is how it treats our radius.
function renderMap(zoom: number, positions: [number, number][]) {
  let map: LeafletMap | null = null;
  const pins: LeafletMarker[] = [];
  const { container } = render(
    <MapContainer
      ref={(m) => { map = m ?? map; }}
      center={CENTER}
      zoom={zoom}
      zoomAnimation={false}
      fadeAnimation={false}
      markerZoomAnimation={false}
    >
      <TileLayer url="data:," />
      <MarkerClusterGroup maxClusterRadius={getClusterRadius} animate={false}>
        {positions.map((position, i) => (
          <Marker key={i} position={position} ref={(m) => { if (m) pins[i] = m; }} />
        ))}
      </MarkerClusterGroup>
    </MapContainer>
  );
  return {
    map: map as unknown as LeafletMap,
    pins,
    clusters: () => container.querySelectorAll<HTMLElement>('.marker-cluster'),
  };
}

describe('map clustering', () => {
  beforeEach(() => {
    // jsdom has no layout; without a size, Leaflet considers every pin to be off-screen
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it.each([10, 15, 16, 17, 18])('fans out pins with identical coordinates when clicked at zoom %i', (zoom) => {
    const { map, pins, clusters } = renderMap(zoom, [CENTER, CENTER, CENTER]);
    expect(map.getMaxZoom()).toBe(18);
    expect(clusters()).toHaveLength(1);

    clusters()[0].click();

    expect(map.getZoom()).toBe(zoom);
    expect(pins.every((pin) => map.hasLayer(pin))).toBe(true);
    const locations = pins.map((pin) => map.latLngToLayerPoint(pin.getLatLng()).toString());
    expect(new Set(locations).size).toBe(3);
  });

  it('still shows neighbouring pins individually at street level', () => {
    // Roughly 22 m apart: about 14 px at zoom 16
    const neighbour: [number, number] = [CENTER[0] + 0.0002, CENTER[1]];
    const { map, pins, clusters } = renderMap(16, [CENTER, neighbour]);
    expect(clusters()).toHaveLength(0);
    expect(pins.every((pin) => map.hasLayer(pin))).toBe(true);
  });
});
