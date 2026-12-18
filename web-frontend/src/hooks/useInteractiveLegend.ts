import { useState, useCallback } from 'react';
import type { LegendItem } from '../components/common/InteractiveLegend';

// Hook to use the interactive legend with visibility state
export const useInteractiveLegend = (_chartId: string, series: LegendItem[]) => {
  const [visibilityState, setVisibilityState] = useState<Record<string, boolean>>(() => {
    // Initialize with all series visible (matching InteractiveLegend component's initial state)
    return series.reduce((acc, item) => {
      acc[item.name] = true;
      return acc;
    }, {} as Record<string, boolean>);
  });

  const handleVisibilityChange = useCallback((newState: Record<string, boolean>) => {
    setVisibilityState(newState);
  }, []);

  const getVisibleSeries = useCallback(() => {
    return series.filter((item) => item.locked || visibilityState[item.name] !== false);
  }, [series, visibilityState]);

  const isSeriesVisible = useCallback(
    (seriesName: string) => {
      if (series.some((item) => item.name === seriesName && item.locked)) {
        return true;
      }
      return visibilityState[seriesName] !== false;
    },
    [series, visibilityState]
  );

  return {
    visibilityState,
    handleVisibilityChange,
    getVisibleSeries,
    isSeriesVisible,
  };
};
