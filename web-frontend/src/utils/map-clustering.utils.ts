import { divIcon, point, type DivIcon, type Layer, type Map as LeafletMap, type Marker } from 'leaflet';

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

export type ClusterSize = 'small' | 'medium' | 'large';

const CLUSTER_SIZES: readonly ClusterSize[] = ['small', 'medium', 'large'];

/** The range of pin counts that cluster sizes are relative to. */
export interface ClusterScale {
  min: number;
  max: number;
}

/** Scale for clusters with the given pin counts, or undefined when there are none. */
export function getClusterScale(counts: readonly number[]): ClusterScale | undefined {
  if (counts.length === 0) return undefined;
  let min = Infinity;
  let max = -Infinity;
  for (const count of counts) {
    min = Math.min(min, count);
    max = Math.max(max, count);
  }
  return { min, max };
}

/**
 * Size of a cluster relative to the others on the scale.
 *
 * Each size stands for one order of magnitude (to the nearest whole one) above the smallest
 * cluster, so counts of a similar magnitude are all small. When the scale covers more than two
 * orders of magnitude, the sizes are spread evenly over it instead. Counts are compared by ratio
 * rather than by number of digits, so that e.g. 90 and 110 are the same size.
 */
export function getClusterSize(count: number, { min, max }: ClusterScale): ClusterSize {
  const span = Math.log10(max / min);
  const clamped = Math.min(Math.max(count, min), max);
  const magnitudesPerSize = Math.max(1, span / (CLUSTER_SIZES.length - 1));
  return CLUSTER_SIZES[Math.round(Math.log10(clamped / min) / magnitudesPerSize)];
}

const CLUSTER_BORDER_PX = 3;
const CLUSTER_DIAMETER_PX: Record<ClusterSize, number> = { small: 44, medium: 56, large: 68 };
const CLUSTER_FONT_PX: Record<ClusterSize, number> = { small: 14, medium: 16, large: 18 };
/** Digits that fit in the small circle; for longer counts, all circles grow. */
const CLUSTER_DIGITS = 4;
const CLUSTER_EXTRA_DIGIT_PX = 9;

/** Diameter in pixels, border included, of a cluster on a scale with the given largest count. */
export function getClusterDiameter(size: ClusterSize, maxCount: number): number {
  const extraDigits = Math.max(0, String(maxCount).length - CLUSTER_DIGITS);
  return CLUSTER_DIAMETER_PX[size] + extraDigits * CLUSTER_EXTRA_DIGIT_PX;
}

/** The parts of a marker cluster (from leaflet.markercluster) that the cluster icon needs. */
export interface ClusterLike {
  getChildCount(): number;
  getAllChildMarkers(): Array<{ options: { icon?: object } }>;
}

/**
 * Icon for a cluster of pins: a white-bordered circle showing the pin count, with a translucent
 * fill in the color of its pins, or a pie chart of their colors when they differ.
 *
 * The icon is small: a cluster's size depends on the other clusters in view, which are not known
 * while the clustering library is still creating icons. `sizeClusters` sizes them afterwards.
 */
export function createClusterIcon(cluster: ClusterLike): DivIcon {
  const count = cluster.getChildCount();
  const diameter = getClusterDiameter('small', count);
  const segments = getClusterColorSegments(cluster.getAllChildMarkers().map((m) => m.options.icon));

  return divIcon({
    html: `
      <div style="
        background: ${getClusterBackground(segments)};
        border: ${CLUSTER_BORDER_PX}px solid white;
        border-radius: 50%;
        box-sizing: border-box;
        width: 100%;
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 2px 8px rgba(0,0,0,0.3);
        cursor: pointer;
        font-size: ${CLUSTER_FONT_PX.small}px;
      ">
        <span style="
          color: white;
          font-weight: bold;
          text-shadow: 0 1px 2px rgba(0,0,0,0.3);
        ">${count}</span>
      </div>
    `,
    className: 'pin-cluster',
    iconSize: point(diameter, diameter, true),
  });
}

/** Resizes a cluster's existing element, keeping it centered on the cluster's position. */
function resizeClusterElement(element: HTMLElement, diameter: number, fontSize: number): void {
  element.style.width = element.style.height = `${diameter}px`;
  element.style.marginLeft = element.style.marginTop = `${-diameter / 2}px`;
  const circle = element.firstElementChild as HTMLElement | null;
  if (circle) circle.style.fontSize = `${fontSize}px`;
}

/** A marker cluster as rendered on the map. `_zoom` is the zoom level it groups pins for. */
type RenderedCluster = Marker & ClusterLike & { _zoom: number };

const isCluster = (layer: Layer): layer is RenderedCluster => 'getChildCount' in layer;

/**
 * Sizes the clusters on the map relative to those in view.
 *
 * Clusters just outside the view are rendered too. They are sized on the same scale, but do not
 * affect it, as nothing visible would explain the resulting sizes.
 */
export function sizeClusters(map: LeafletMap): void {
  // While a zoom is animated, clusters of the previous zoom level are still on the map
  const zoom = Math.round(map.getZoom());
  const clusters: RenderedCluster[] = [];
  map.eachLayer((layer) => {
    if (isCluster(layer) && layer._zoom === zoom) clusters.push(layer);
  });

  const { x: width, y: height } = map.getSize();
  const margin = CLUSTER_DIAMETER_PX.small / 2;
  const inView = clusters.filter((cluster) => {
    const { x, y } = map.latLngToContainerPoint(cluster.getLatLng());
    return x > -margin && y > -margin && x < width + margin && y < height + margin;
  });
  const scale = getClusterScale(inView.map((cluster) => cluster.getChildCount()));
  if (!scale) return;

  for (const cluster of clusters) {
    const element = cluster.getElement();
    if (!element) continue;
    const size = getClusterSize(cluster.getChildCount(), scale);
    resizeClusterElement(element, getClusterDiameter(size, scale.max), CLUSTER_FONT_PX[size]);
  }
}

/**
 * Returns a function that schedules `sizeClusters`. One change to the map triggers many events; a
 * microtask handles them all at once, after the clustering library is done and before the browser
 * paints.
 */
export function createClusterSizer(map: LeafletMap): () => void {
  let scheduled = false;
  return () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      sizeClusters(map);
    });
  };
}
