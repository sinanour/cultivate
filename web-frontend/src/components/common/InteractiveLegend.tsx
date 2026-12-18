import React, { useState, useEffect, useCallback } from 'react';
import * as awsui from '@cloudscape-design/design-tokens';

export interface LegendItem {
  name: string;
  color: string;
  dataKey?: string;
  /** Always shown and cannot be toggled off, e.g. a total that the other series break down. */
  locked?: boolean;
}

export interface InteractiveLegendProps {
  chartId: string;
  series: LegendItem[];
  onVisibilityChange?: (visibilityState: Record<string, boolean>) => void;
}

export interface LegendItemProps {
  item: LegendItem;
  isVisible: boolean;
  onClick: () => void;
}

const LegendSwatch: React.FC<{ color: string }> = ({ color }) => (
  <div
    style={{
      width: '12px',
      height: '12px',
      backgroundColor: color,
      marginRight: '8px',
      borderRadius: '2px',
    }}
  />
);

const LockedLegendItem: React.FC<{ item: LegendItem }> = ({ item }) => (
  <div
    data-testid="locked-legend-item"
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      marginRight: '16px',
      marginBottom: '8px',
      padding: '4px 8px',
    }}
  >
    <LegendSwatch color={item.color} />
    <span style={{ fontSize: '14px', fontWeight: 'bold', userSelect: 'none' }}>{item.name}</span>
  </div>
);

const LegendItemComponent: React.FC<LegendItemProps> = ({ item, isVisible, onClick }) => {
  const [isHovered, setIsHovered] = useState(false);

  if (item.locked) {
    return <LockedLegendItem item={item} />;
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={isVisible}
      aria-label={`Toggle ${item.name} series ${isVisible ? 'off' : 'on'}`}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        marginRight: '16px',
        marginBottom: '8px',
        cursor: 'pointer',
        opacity: isVisible ? 1 : 0.5,
        textDecoration: isVisible ? 'none' : 'line-through',
        transition: 'opacity 0.2s ease, background-color 0.2s ease',
        padding: '4px 8px',
        borderRadius: '4px',
        backgroundColor: isHovered ? awsui.colorBackgroundDropdownItemHover : 'transparent',
        outline: 'none',
      }}
      onFocus={(e) => {
        e.currentTarget.style.boxShadow = `0 0 0 2px ${awsui.colorBorderItemFocused}`;
      }}
      onBlur={(e) => {
        e.currentTarget.style.boxShadow = 'none';
      }}
    >
      <LegendSwatch color={item.color} />
      <span style={{ fontSize: '14px', userSelect: 'none' }}>{item.name}</span>
    </div>
  );
};

export const InteractiveLegend: React.FC<InteractiveLegendProps> = ({
  series,
  onVisibilityChange,
}) => {
  // Initialize visibility state - default to all visible
  const [visibilityState, setVisibilityState] = useState<Record<string, boolean>>(() => {
    // Default: all series visible
    return series.reduce((acc, item) => {
      acc[item.name] = true;
      return acc;
    }, {} as Record<string, boolean>);
  });

  // Notify parent component of visibility changes
  useEffect(() => {
    if (onVisibilityChange) {
      onVisibilityChange(visibilityState);
    }
  }, [visibilityState, onVisibilityChange]);

  const toggleSeries = useCallback((seriesName: string) => {
    if (series.some((item) => item.name === seriesName && item.locked)) {
      return;
    }
    setVisibilityState((prev) => {
      // A series added after the legend mounted has no entry yet, and is visible
      const newState = { ...prev, [seriesName]: prev[seriesName] === false };
      
      // Ensure at least one series remains visible
      const visibleCount = Object.values(newState).filter((v) => v === true).length;
      if (visibleCount === 0) {
        // Don't allow hiding the last visible series
        return prev;
      }
      
      return newState;
    });
  }, [series]);

  return (
    <div
      role="group"
      aria-label="Chart legend"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        padding: '8px 0',
      }}
    >
      {series.map((item) => (
        <LegendItemComponent
          key={item.name}
          item={item}
          isVisible={visibilityState[item.name] !== false}
          onClick={() => toggleSeries(item.name)}
        />
      ))}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        style={{
          position: 'absolute',
          left: '-10000px',
          width: '1px',
          height: '1px',
          overflow: 'hidden',
        }}
      >
        {Object.entries(visibilityState)
          .filter(([, visible]) => !visible)
          .map(([name]) => `${name} series hidden`)
          .join(', ')}
      </div>
    </div>
  );
};
