import { divIcon, point, type DivIcon } from 'leaflet';

/** Zoom level from which nearby pins are shown individually rather than grouped. */
export const STREET_LEVEL_ZOOM = 16;

const CLUSTER_RADIUS_PX = 40;
const STREET_LEVEL_CLUSTER_RADIUS_PX = 10;

/**
 * Cluster radius, in pixels, for a given zoom level.
 *
 * At street level the radius shrinks so that only pins sitting (almost) on top of each other stay
 * grouped. Clustering must not be switched off there (e.g. with `disableClusteringAtZoom`): pins at
 * identical coordinates never separate by zooming, and only a cluster can be fanned out on click.
 */
export function getClusterRadius(zoom: number): number {
  return zoom >= STREET_LEVEL_ZOOM ? STREET_LEVEL_CLUSTER_RADIUS_PX : CLUSTER_RADIUS_PX;
}

/** Fill of a cluster whose pins have no known color. */
export const DEFAULT_CLUSTER_COLOR = '#00802f';

const pinColors = new WeakMap<object, string>();

/**
 * Records the color a pin icon is drawn in, so that clusters containing the pin can be colored to
 * match. Pin icons are shared per color, so this is called once per icon.
 */
export function setPinIconColor(icon: object, color: string): void {
  pinColors.set(icon, color);
}

export interface ClusterColorSegment {
  color: string;
  count: number;
}

/**
 * Counts how many of a cluster's pins are drawn in each color. Segments are ordered largest first,
 * and by color when counts tie, so that a cluster always looks the same whatever order its pins
 * were added in. Pins with no recorded color count towards DEFAULT_CLUSTER_COLOR.
 */
export function getClusterColorSegments(icons: ReadonlyArray<object | undefined>): ClusterColorSegment[] {
  const counts = new Map<string, number>();
  for (const icon of icons) {
    const color = (icon && pinColors.get(icon)) || DEFAULT_CLUSTER_COLOR;
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  return [...counts]
    .map(([color, count]) => ({ color, count }))
    .sort((a, b) => b.count - a.count || (a.color < b.color ? -1 : a.color > b.color ? 1 : 0));
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Opacity of a cluster's fill, so that the map stays visible underneath. */
const CLUSTER_FILL_ALPHA_HEX = 'a0';

/** A pin color made translucent for use as (part of) a cluster's fill. */
export function toClusterFillColor(color: string): string {
  return /^#[0-9a-f]{6}$/i.test(color)
    ? `${color}${CLUSTER_FILL_ALPHA_HEX}`
    : `color-mix(in srgb, ${color} ${round((parseInt(CLUSTER_FILL_ALPHA_HEX, 16) / 255) * 100)}%, transparent)`;
}

/**
 * CSS background for a cluster circle: a translucent fill in the pins' color, or, when the pins
 * differ in color, a pie chart (a conic gradient) with one slice per color, sized by its share of
 * the pins and running clockwise from 12 o'clock.
 *
 * A CSS background is used rather than an SVG because Leaflet's stylesheet raises every SVG on the
 * map (`.leaflet-map-pane svg { z-index: 200 }`), which would cover the cluster's border and count.
 */
export function getClusterBackground(segments: ReadonlyArray<ClusterColorSegment>): string {
  const total = segments.reduce((sum, s) => sum + s.count, 0);
  if (segments.length <= 1 || total === 0) {
    return toClusterFillColor(segments[0]?.color ?? DEFAULT_CLUSTER_COLOR);
  }

  let start = 0;
  const stops = segments.map(({ color, count }, i) => {
    const end = i === segments.length - 1 ? 100 : start + (count / total) * 100;
    const stop = `${toClusterFillColor(color)} ${round(start)}% ${round(end)}%`;
    start = end;
    return stop;
  });
  return `conic-gradient(${stops.join(', ')})`;
}

/** Diameter, in pixels, of a cluster holding the given number of pins. */
export function getClusterSize(count: number): number {
  if (count >= 100) return 60;
  if (count >= 50) return 50;
  if (count >= 10) return 45;
  return 40;
}

/** The parts of a marker cluster (from leaflet.markercluster) that the cluster icon needs. */
export interface ClusterLike {
  getChildCount(): number;
  getAllChildMarkers(): Array<{ options: { icon?: object } }>;
}

/**
 * Icon for a cluster of pins: a white-bordered circle showing the pin count, with a translucent
 * fill in the color of its pins, or a pie chart of their colors when they differ.
 */
export function createClusterIcon(cluster: ClusterLike): DivIcon {
  const count = cluster.getChildCount();
  const size = getClusterSize(count);
  const segments = getClusterColorSegments(cluster.getAllChildMarkers().map((m) => m.options.icon));

  return divIcon({
    html: `
      <div style="
        background: ${getClusterBackground(segments)};
        border: 3px solid white;
        border-radius: 50%;
        width: ${size}px;
        height: ${size}px;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 2px 8px rgba(0,0,0,0.3);
        cursor: pointer;
      ">
        <span style="
          color: white;
          font-weight: bold;
          font-size: ${size >= 50 ? '18px' : '14px'};
          text-shadow: 0 1px 2px rgba(0,0,0,0.3);
        ">${count}</span>
      </div>
    `,
    className: 'pin-cluster',
    iconSize: point(size, size, true),
  });
}
