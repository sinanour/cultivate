import { useEffect, useMemo, useRef } from "react";
import Select, { type SelectProps } from "@cloudscape-design/components/select";
import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import { getAreaTypeBadgeColor } from "../../utils/geographic-area.utils";
import type { AreaType, GeographicAreaWithHierarchy } from "../../types";

interface HierarchicalOption extends SelectProps.Option {
  hierarchyPath?: string;
  areaType?: AreaType;
}

const OptionLabel = ({
  name,
  areaType,
}: {
  name: string;
  areaType?: AreaType;
}) => (
  <Box display="block" variant="div">
    {/* Left: area name */}
    <Box>{name}</Box>
    {/* Right: area type badge */}
    {areaType && (
      <Box>
        <Badge color={getAreaTypeBadgeColor(areaType)}>{areaType}</Badge>
      </Box>
    )}
  </Box>
);

export interface GeographicAreaSelectorProps {
  value: string | null;
  /** Name of the selected area, shown until `options` contains it. */
  valueLabel?: string;
  onChange: (areaId: string | null) => void;
  options: GeographicAreaWithHierarchy[];
  loading?: boolean;
  /** Keep the selector usable while options load; the dropdown shows the loading status. */
  enabledWhileLoading?: boolean;
  disabled?: boolean;
  error?: string;
  placeholder?: string;
  inlineLabelText?: string;
  ariaLabel?: string;
  onLoadItems?: (filteringText: string) => void;
  filteringType?: "auto" | "manual";
  /** Focus the selector and open its dropdown when it appears. */
  openOnMount?: boolean;
}

export function GeographicAreaSelector({
  value,
  valueLabel,
  onChange,
  options: areas,
  loading = false,
  enabledWhileLoading = false,
  disabled = false,
  error,
  placeholder = "Select a geographic area",
  inlineLabelText,
  ariaLabel = "Geographic area",
  onLoadItems,
  filteringType = "auto",
  openOnMount = false,
}: GeographicAreaSelectorProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openOnMount) return;
    // Select cannot be opened through its API, so press its trigger. Focusing the trigger closes the dropdown, so
    // that comes first, and both wait until a surrounding focus trap (as in a table cell) has set its own focus.
    const timer = setTimeout(() => {
      const trigger = containerRef.current?.querySelector<HTMLElement>(
        "button[aria-haspopup]",
      );
      if (!trigger || trigger.getAttribute("aria-expanded") === "true") return;
      trigger.focus();
      trigger.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
      );
    });
    return () => clearTimeout(timer);
  }, [openOnMount]);

  const options = useMemo((): HierarchicalOption[] => {
    return areas.map((area) => {
      const description = area.hierarchyPath || "No parent areas";
      return {
        label: area.name,
        labelContent: (
          <OptionLabel name={area.name} areaType={area.areaType} />
        ) as any,
        value: area.id,
        description,
        hierarchyPath: area.hierarchyPath,
        areaType: area.areaType,
        key: area.id,
      };
    });
  }, [areas]);

  const selectedOption = useMemo(() => {
    if (!value) {
      return null;
    }
    return (
      options.find((opt) => opt.value === value) ||
      (valueLabel ? { value, label: valueLabel } : null)
    );
  }, [value, valueLabel, options]);

  const handleChange: SelectProps["onChange"] = ({ detail }) => {
    const newValue = detail.selectedOption.value || null;
    onChange(newValue);
  };

  const handleLoadItems: SelectProps["onLoadItems"] = ({ detail }) => {
    if (onLoadItems) {
      onLoadItems(detail.filteringText);
    }
  };

  return (
    <div ref={containerRef}>
      <style>{`
        .awsui-select-option-content {
          width: 100% !important;
          display: block !important;
        }
      `}</style>
      <Select
        selectedOption={selectedOption}
        onChange={handleChange}
        onLoadItems={filteringType === "manual" ? handleLoadItems : undefined}
        options={options}
        placeholder={placeholder}
        loadingText="Loading areas..."
        statusType={loading ? "loading" : "finished"}
        disabled={disabled || (loading && !enabledWhileLoading)}
        filteringType={filteringType}
        expandToViewport
        selectedAriaLabel="Selected"
        inlineLabelText={inlineLabelText}
        ariaLabel={ariaLabel}
        invalid={!!error}
        renderHighlightedAriaLive={(highlighted) =>
          highlighted
            ? `${highlighted.label}${highlighted.description ? `, ${highlighted.description}` : ""}`
            : ""
        }
      />
      {error && (
        <Box
          color="text-status-error"
          fontSize="body-s"
          margin={{ top: "xxxs" }}
        >
          {error}
        </Box>
      )}
    </div>
  );
}
