import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MapContainer, Marker, TileLayer } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import * as fc from 'fast-check';
import { Icon, type Map as LeafletMap, type Marker as LeafletMarker } from 'leaflet';
import {
  DEFAULT_CLUSTER_COLOR,
  createClusterIcon,
  getClusterColorSegments,
  getClusterRadius,
  getClusterBackground,
  getClusterDiameter,
  getClusterScale,
  getClusterSize,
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

describe('cluster sizes', () => {
  const ORDER = { small: 0, medium: 1, large: 2 };
  const sizes = (counts: number[]) => counts.map((count) => getClusterSize(count, getClusterScale(counts)!));
  const countsArb = fc.array(fc.integer({ min: 2, max: 1_000_000 }), { minLength: 1, maxLength: 30 });

  it.each([
    { counts: [3, 25, 105], expected: ['small', 'medium', 'large'] },
    { counts: [105, 3, 25], expected: ['large', 'small', 'medium'] },
    { counts: [90, 110], expected: ['small', 'small'] }, // straddles a power of ten
    { counts: [2], expected: ['small'] },
    { counts: [5000], expected: ['small'] },
    { counts: [40, 40, 40], expected: ['small', 'small', 'small'] },
    { counts: [5, 50], expected: ['small', 'medium'] },
    { counts: [2, 1000], expected: ['small', 'large'] },
    { counts: [2, 15, 200, 3000, 20000], expected: ['small', 'small', 'medium', 'large', 'large'] },
  ])('sizes $counts as $expected', ({ counts, expected }) => {
    expect(sizes(counts)).toEqual(expected);
  });

  it('changes size at the nearest order of magnitude above the smallest cluster', () => {
    expect(sizes([10, 31])).toEqual(['small', 'small']);
    expect(sizes([10, 32])).toEqual(['small', 'medium']);
    expect(sizes([10, 316])).toEqual(['small', 'medium']);
    expect(sizes([10, 317])).toEqual(['small', 'large']);
  });

  it('has no scale without clusters', () => {
    expect(getClusterScale([])).toBeUndefined();
  });

  it('sizes counts outside the scale as its nearest end', () => {
    expect(getClusterSize(2, { min: 90, max: 110 })).toBe('small');
    expect(getClusterSize(5000, { min: 90, max: 110 })).toBe('small');
    expect(getClusterSize(5000, { min: 5, max: 50 })).toBe('medium');
  });

  // Property 63d
  it('always makes the smallest cluster small, and never a larger count smaller', () => {
    fc.assert(fc.property(countsArb, (counts) => {
      const ordered = sizes([...counts].sort((a, b) => a - b)).map((size) => ORDER[size]);
      expect(ordered[0]).toBe(0);
      expect(ordered).toEqual([...ordered].sort((a, b) => a - b));
    }));
  });

  it('makes all clusters small when their counts are within a factor of three', () => {
    fc.assert(fc.property(
      fc.integer({ min: 2, max: 100_000 }),
      fc.array(fc.double({ min: 1, max: 3, noNaN: true }), { minLength: 1, maxLength: 20 }),
      (min, factors) => {
        const counts = [min, ...factors.map((factor) => Math.floor(min * factor))];
        expect(new Set(sizes(counts))).toEqual(new Set(['small']));
      }
    ));
  });

  it('uses all three sizes from a ratio of 32, with the geometric middle medium', () => {
    fc.assert(fc.property(fc.integer({ min: 2, max: 1000 }), fc.integer({ min: 32, max: 100_000 }), (min, ratio) => {
      expect(sizes([min, Math.round(min * Math.sqrt(ratio)), min * ratio])).toEqual(['small', 'medium', 'large']);
    }));
  });

  it('depends only on the ratios between counts', () => {
    fc.assert(fc.property(countsArb, (counts) => {
      // Powers of two scale without rounding, so that no count crosses a threshold
      expect(sizes(counts.map((count) => count * 8))).toEqual(sizes(counts));
    }));
  });

  // Property 63e
  it('fits the count inside the border of every size', () => {
    const fontSizes = { small: 14, medium: 16, large: 18 };
    fc.assert(fc.property(countsArb, (counts) => {
      const scale = getClusterScale(counts)!;
      for (const count of counts) {
        const size = getClusterSize(count, scale);
        // Bold digits are about 0.6em wide and 0.75em tall; their box must fit in the inner circle
        const textWidth = String(count).length * fontSizes[size] * 0.6;
        const textHeight = fontSizes[size] * 0.75;
        expect(Math.hypot(textWidth, textHeight)).toBeLessThanOrEqual(getClusterDiameter(size, scale.max) - 2 * 3);
      }
    }));
  });

  it('keeps the three diameters distinct', () => {
    for (const max of [3, 9999, 10000, 1234567]) {
      expect(getClusterDiameter('small', max)).toBeLessThan(getClusterDiameter('medium', max));
      expect(getClusterDiameter('medium', max)).toBeLessThan(getClusterDiameter('large', max));
    }
  });
});
