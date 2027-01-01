import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MapContainer, Marker } from 'react-leaflet';
import type { Map as LeafletMap } from 'leaflet';
import { PinClusterGroup } from '../PinClusterGroup';

type Position = [number, number];
type Group = { at: Position; count: number };

const CENTER: Position = [0, 0];
const ZOOM = 10;
// At zoom 10, a degree is about 728 px. The map is 800 x 600 px.
const WEST: Position = [0, -0.3];
const EAST: Position = [0, 0.3];
// Outside the map, but within the extra screen that the clustering library renders
const OFF_SCREEN: Position = [0, 0.8];

const DIAMETERS: Record<string, string> = { '44px': 'small', '56px': 'medium', '68px': 'large' };

const mapUi = (groups: Group[], onMap?: (map: LeafletMap) => void) => (
  <MapContainer
    ref={(map) => { if (map) onMap?.(map); }}
    center={CENTER}
    zoom={ZOOM}
    maxZoom={18}
    zoomAnimation={false}
    fadeAnimation={false}
    markerZoomAnimation={false}
  >
    <PinClusterGroup>
      {groups.flatMap(({ at, count }) =>
        Array.from({ length: count }, (_, i) => <Marker key={`${at}-${i}`} position={at} />)
      )}
    </PinClusterGroup>
  </MapContainer>
);

// Uses the real clustering library, since what matters is when it creates, caches and moves icons
async function renderGroups(groups: Group[]) {
  let map!: LeafletMap;
  const { container, rerender, unmount } = render(mapUi(groups, (m) => { map = m; }));
  await act(async () => {});
  const elements = () => [...container.querySelectorAll<HTMLElement>('.pin-cluster')];
  return {
    map,
    elements,
    unmount,
    update: async (next: Group[]) => {
      rerender(mapUi(next));
      await act(async () => {});
    },
    /** Size of each rendered cluster, by pin count */
    sizes: () => Object.fromEntries(
      elements().map((el) => [el.textContent!.trim(), DIAMETERS[el.style.width] ?? el.style.width])
    ),
  };
}

describe('PinClusterGroup', () => {
  beforeEach(() => {
    // jsdom has no layout; without a size, Leaflet considers every pin to be off-screen
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('sizes clusters relative to each other when first rendered', async () => {
    const { sizes } = await renderGroups([
      { at: WEST, count: 3 },
      { at: CENTER, count: 25 },
      { at: EAST, count: 105 },
    ]);
    expect(sizes()).toEqual({ 3: 'small', 25: 'medium', 105: 'large' });
  });

  it('draws clusters of a similar magnitude small', async () => {
    const { sizes } = await renderGroups([{ at: WEST, count: 90 }, { at: EAST, count: 110 }]);
    expect(sizes()).toEqual({ 90: 'small', 110: 'small' });
  });

  it('keeps circles square and centered on their position, with text to match', async () => {
    const { elements } = await renderGroups([{ at: WEST, count: 3 }, { at: EAST, count: 105 }]);
    const large = elements().find((el) => el.textContent!.trim() === '105')!;
    expect(large.style).toMatchObject({ width: '68px', height: '68px', marginLeft: '-34px', marginTop: '-34px' });
    expect((large.firstElementChild as HTMLElement).style.fontSize).toBe('18px');
  });

  it('resizes existing clusters when another is added or removed', async () => {
    const { sizes, update } = await renderGroups([{ at: EAST, count: 50 }]);
    expect(sizes()).toEqual({ 50: 'small' });

    await update([{ at: EAST, count: 50 }, { at: WEST, count: 2 }]);
    expect(sizes()).toEqual({ 2: 'small', 50: 'medium' });

    await update([{ at: EAST, count: 50 }]);
    expect(sizes()).toEqual({ 50: 'small' });
  });

  it('resizes clusters when one of them gains pins', async () => {
    const { sizes, update } = await renderGroups([{ at: WEST, count: 4 }, { at: EAST, count: 5 }]);
    expect(sizes()).toEqual({ 4: 'small', 5: 'small' });

    await update([{ at: WEST, count: 4 }, { at: EAST, count: 40 }]);
    expect(sizes()).toEqual({ 4: 'small', 40: 'medium' });
  });

  it('ignores off-screen clusters until they are panned into view', async () => {
    const { map, elements, sizes } = await renderGroups([
      { at: EAST, count: 50 },
      { at: OFF_SCREEN, count: 2 },
    ]);
    expect(sizes()).toEqual({ 2: 'small', 50: 'small' });
    const before = elements();

    await act(async () => { map.setView([0, 0.5], ZOOM, { animate: false }); });
    expect(sizes()).toEqual({ 2: 'small', 50: 'medium' });
    // Resized in place: replacing elements would interrupt the library's animations
    expect(elements()).toEqual(before);
    elements().forEach((el, i) => expect(el).toBe(before[i]));

    await act(async () => { map.setView(CENTER, ZOOM, { animate: false }); });
    expect(sizes()).toEqual({ 2: 'small', 50: 'small' });
  });

  it('resizes clusters that merge and split when zooming', async () => {
    const near: Position = [0, 0.02]; // about 15 px from the center at zoom 10, 58 px at zoom 12
    const { map, sizes } = await renderGroups([
      { at: CENTER, count: 6 },
      { at: near, count: 30 },
      { at: WEST, count: 5 },
    ]);
    expect(sizes()).toEqual({ 5: 'small', 36: 'medium' });

    await act(async () => { map.setView(CENTER, 12, { animate: false }); });
    // The western cluster is now off-screen, but still rendered
    await vi.waitFor(() => expect(sizes()).toEqual({ 5: 'small', 6: 'small', 30: 'medium' }));

    await act(async () => { map.setView(CENTER, ZOOM, { animate: false }); });
    await vi.waitFor(() => expect(sizes()).toEqual({ 5: 'small', 36: 'medium' }));
  });

  it('can be unmounted while a sizing pass is pending', async () => {
    const { map, unmount } = await renderGroups([{ at: WEST, count: 3 }, { at: EAST, count: 30 }]);
    await act(async () => {
      map.setView([0, 0.1], ZOOM, { animate: false });
      unmount();
    });
  });
});
