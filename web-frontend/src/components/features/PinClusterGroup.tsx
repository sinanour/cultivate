import { useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { useMap } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import { createClusterIcon, createClusterSizer, getClusterRadius, type ClusterLike } from '../../utils/map-clustering.utils';

/** Groups nearby pins into clusters, sized relative to the other clusters in view. */
export function PinClusterGroup({ children }: { children: ReactNode }) {
  const map = useMap();
  const scheduleSizing = useMemo(() => createClusterSizer(map), [map]);

  useEffect(() => {
    const handlers = { layeradd: scheduleSizing, layerremove: scheduleSizing, moveend: scheduleSizing };
    map.on(handlers);
    return () => {
      map.off(handlers);
    };
  }, [map, scheduleSizing]);

  // A rendered cluster that gains or loses pins gets a new icon without any map event
  const createIcon = useCallback((cluster: ClusterLike) => {
    scheduleSizing();
    return createClusterIcon(cluster);
  }, [scheduleSizing]);

  return (
    <MarkerClusterGroup
      chunkedLoading
      iconCreateFunction={createIcon}
      maxClusterRadius={getClusterRadius}
      spiderfyOnMaxZoom={true}
      showCoverageOnHover={false}
      zoomToBoundsOnClick={true}
    >
      {children}
    </MarkerClusterGroup>
  );
}
