import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MapContainer, Marker, TileLayer } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import { Icon, type Map as LeafletMap, type Marker as LeafletMarker } from 'leaflet';
import {
  DEFAULT_CLUSTER_COLOR,
  createClusterIcon,
  getClusterColorSegments,
  getClusterRadius,
  getClusterBackground,
  setPinIconColor,
} from '../map-clustering.utils';

const CENTER: [number, number] = [49.28, -123.12];

// Uses the real clustering library, since the behaviour under test is how it treats our radius.
function renderMap(zoom: number, positions: [number, number][], icons?: Icon[]) {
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
      <MarkerClusterGroup
        maxClusterRadius={getClusterRadius}
        animate={false}
        {...(icons ? { iconCreateFunction: createClusterIcon } : {})}
      >
        {positions.map((position, i) => (
          <Marker
            key={i}
            position={position}
            {...(icons ? { icon: icons[i] } : {})}
            ref={(m) => { if (m) pins[i] = m; }}
          />
        ))}
      </MarkerClusterGroup>
    </MapContainer>
  );
  return {
    map: map as unknown as LeafletMap,
    pins,
    clusters: () => container.querySelectorAll<HTMLElement>('.marker-cluster, .pin-cluster'),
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

function pinIcon(color: string): Icon {
  const icon = new Icon({ iconUrl: 'data:,' });
  setPinIconColor(icon, color);
  return icon;
}

const RED = '#ef4444';
const BLUE = '#3b82f6';
const AMBER = '#f59e0b';

describe('cluster colors', () => {
  it('counts pins per color, largest first and by color when counts tie', () => {
    const red = pinIcon(RED);
    const blue = pinIcon(BLUE);
    const amber = pinIcon(AMBER);
    expect(getClusterColorSegments([blue, red, amber, red, amber, red])).toEqual([
      { color: RED, count: 3 },
      { color: AMBER, count: 2 },
      { color: BLUE, count: 1 },
    ]);
    // A tie is broken by color, not by the order the pins come in
    expect(getClusterColorSegments([amber, red]).map((s) => s.color)).toEqual([RED, AMBER]);
    expect(getClusterColorSegments([red, amber]).map((s) => s.color)).toEqual([RED, AMBER]);
  });

  it('merges distinct icons that share a color', () => {
    expect(getClusterColorSegments([pinIcon(BLUE), pinIcon(BLUE)])).toEqual([{ color: BLUE, count: 2 }]);
  });

  it('gives pins without a known color the default color', () => {
    expect(getClusterColorSegments([undefined, new Icon({ iconUrl: 'data:,' })])).toEqual([
      { color: DEFAULT_CLUSTER_COLOR, count: 2 },
    ]);
  });

  it('fills a single-color cluster with that color, translucent', () => {
    expect(getClusterBackground([{ color: RED, count: 5 }])).toBe(`${RED}a0`);
  });

  it('draws one translucent slice per color, clockwise from 12 o\'clock', () => {
    expect(getClusterBackground([{ color: RED, count: 3 }, { color: BLUE, count: 1 }])).toBe(
      `conic-gradient(${RED}a0 0% 75%, ${BLUE}a0 75% 100%)`
    );
  });

  it('closes the pie exactly, whatever the rounding', () => {
    const background = getClusterBackground([
      { color: RED, count: 1 },
      { color: BLUE, count: 1 },
      { color: AMBER, count: 1 },
    ]);
    expect(background).toBe(`conic-gradient(${RED}a0 0% 33.333%, ${BLUE}a0 33.333% 66.667%, ${AMBER}a0 66.667% 100%)`);
  });
});

describe('cluster icons on the map', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const circle = (cluster: HTMLElement) => cluster.firstElementChild as HTMLElement;
  const style = (cluster: HTMLElement) => circle(cluster).getAttribute('style') ?? '';

  it('keeps the white border, the count, and no SVG that Leaflet would raise above them', () => {
    const { clusters } = renderMap(10, [CENTER, CENTER], [pinIcon(RED), pinIcon(BLUE)]);
    expect(clusters()).toHaveLength(1);
    expect(style(clusters()[0])).toContain('border: 3px solid white');
    expect(circle(clusters()[0]).querySelector('span')?.textContent).toBe('2');
    expect(clusters()[0].querySelector('svg')).toBeNull();
  });

  it('colors a cluster with the color of its pins', () => {
    const { clusters } = renderMap(10, [CENTER, CENTER, CENTER], [pinIcon(RED), pinIcon(RED), pinIcon(RED)]);
    expect(clusters()).toHaveLength(1);
    expect(clusters()[0].textContent).toContain('3');
    expect(style(clusters()[0])).toContain(`background: ${RED}a0;`);
  });

  it('shows a pie chart of the pin colors when they differ', () => {
    const { clusters } = renderMap(
      10,
      [CENTER, CENTER, CENTER, CENTER],
      [pinIcon(BLUE), pinIcon(RED), pinIcon(BLUE), pinIcon(AMBER)]
    );
    expect(clusters()).toHaveLength(1);
    expect(clusters()[0].textContent).toContain('4');
    expect(style(clusters()[0])).toContain(
      `background: conic-gradient(${BLUE}a0 0% 50%, ${RED}a0 50% 75%, ${AMBER}a0 75% 100%);`
    );
  });
});
