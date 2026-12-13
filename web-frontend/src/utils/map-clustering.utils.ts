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
