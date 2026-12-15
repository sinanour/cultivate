import React, { useState, useMemo, useEffect, useLayoutEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  SpaceBetween,
  DateRangePicker,
  PropertyFilter,
  Multiselect,
  SegmentedControl,
  Alert,
} from '@cloudscape-design/components';
import type {
  PropertyFilterProps,
  DateRangePickerProps,
  MultiselectProps,
  SegmentedControlProps,
} from '@cloudscape-design/components';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { joinParamValues, splitParamValues } from '../../utils/url-params.utils';
import { OPERATOR_NAMES } from '../../utils/column-filters';
import { BREAKPOINTS } from '../../utils/responsive';
import { ResponsiveButton } from './ResponsiveButton';
import styles from './FilterGroupingPanel.mobile.module.css';

export interface FilterGroupingState {
  dateRange: { 
    startDate?: string; 
    endDate?: string;
    type?: 'absolute' | 'relative';
    amount?: number;
    unit?: 'day' | 'week' | 'month' | 'year';
  } | null;
  filterTokens: PropertyFilterProps.Query;
  grouping: string[] | string | null; // Array for additive, string for exclusive, null for none
}

export interface FilterPropertyWithLoader {
  key: string;
  propertyLabel: string;
  groupValuesLabel: string;
  operators?: PropertyFilterProps.ComparisonOperator[] | any; // Allow any for custom form operators
  defaultOperator?: PropertyFilterProps.ComparisonOperator; // The operator of a token typed after choosing the property; '=' by default
  loadItems: (filterText: string, property: FilterPropertyWithLoader) => Promise<PropertyFilterProps.FilteringOption[]>;
}

// Legacy export for backward compatibility
export type FilterProperty = FilterPropertyWithLoader;

export interface GroupingDimension {
  value: string;
  label: string;
}

export interface FilterGroupingControls {
  /** Show and apply the given state, as if the user had entered it. */
  apply: (state: FilterGroupingState) => void;
  /** Write a state (by default the one last applied) to the URL without applying it. */
  syncUrl: (state?: FilterGroupingState) => void;
}

export interface FilterGroupingPanelProps {
  filterProperties: FilterPropertyWithLoader[];
  groupingMode?: 'additive' | 'exclusive' | 'none';
  groupingDimensions?: GroupingDimension[];
  includeDateRange?: boolean;
  initialDateRange?: { 
    startDate?: string; 
    endDate?: string;
    type?: 'absolute' | 'relative';
    amount?: number;
    unit?: 'day' | 'week' | 'month' | 'year';
  } | null;
  initialFilterTokens?: PropertyFilterProps.Query;
  initialGrouping?: string[] | string | null;
  onUpdate: (state: FilterGroupingState) => void;
  isLoading?: boolean;
  disablePopulationFilter?: boolean;
  suppressVenueOptions?: boolean; // Hide venue grouping and filtering for PII_RESTRICTED
  urlParamPrefix?: string;
  hideUpdateButton?: boolean; // Hide Update button for Run Report pattern
  onInitialResolutionComplete?: () => void; // Callback when URL filters are resolved
  onRegisterTrigger?: (trigger: () => void) => void; // Register a function to trigger update from parent
  onRegisterControls?: (controls: FilterGroupingControls) => void; // Register functions to set the filters from parent
  onStateChange?: (state: FilterGroupingState) => void; // Called with what the panel shows, applied or not
  onClearAll?: () => void; // Called just before Clear All applies the cleared state
  extendUrl?: (params: URLSearchParams, state: FilterGroupingState) => void; // Adjust the parameters written for a state
}

/** The operators of a property, whether given as strings or as objects with a form. */
function operatorsOf(prop: FilterPropertyWithLoader): string[] {
  const operators: Array<string | { operator: string }> = prop.operators || ['='];
  return operators.map((op) => (typeof op === 'string' ? op : op.operator));
}

/**
 * The URL parameter for the tokens of a property with an operator: `filter_email` for "=", which links written before
 * there were other operators use, and `filter_email.notContains` for the others.
 */
function tokenParamName(prefix: string, key: string, operator: string): string {
  return operator === '=' ? `${prefix}${key}` : `${prefix}${key}.${OPERATOR_NAMES[operator]}`;
}

/** The URL parameter name, after the prefix, of text typed without choosing a property: `filter_search=...`. */
const FREE_TEXT_PARAM = 'search';

/** The operators of text typed without choosing a property, as the property filter offers them. */
const FREE_TEXT_OPERATORS = [':', '!:'];

/** The URL parameter for text typed without choosing a property, with an operator. */
function freeTextParamName(prefix: string, operator: string): string {
  return tokenParamName(prefix, FREE_TEXT_PARAM, operator === ':' ? '=' : operator);
}

export const FilterGroupingPanel: React.FC<FilterGroupingPanelProps> = ({
  filterProperties,
  groupingMode = 'none',
  groupingDimensions = [],
  includeDateRange = true,
  initialDateRange = null,
  initialFilterTokens = { tokens: [], operation: 'and' },
  initialGrouping = null,
  onUpdate,
  isLoading = false,
  disablePopulationFilter = false,
  suppressVenueOptions = false,
  urlParamPrefix = 'filter_',
  hideUpdateButton = false,
  onInitialResolutionComplete,
  onRegisterTrigger,
  onRegisterControls,
  onStateChange,
  onClearAll,
  extendUrl,
}) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useMediaQuery(BREAKPOINTS.mobile);
  
  // State for lazy loading
  const [filteringOptions, setFilteringOptions] = useState<PropertyFilterProps.FilteringOption[]>([]);
  const [filteringStatusType, setFilteringStatusType] = useState<'pending' | 'loading' | 'finished' | 'error'>('finished');
  
  // State for initial URL filter resolution
  const [isResolvingInitialFilters, setIsResolvingInitialFilters] = useState(false);
  
  // Debounce timer ref
  const debounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Initialize state from URL parameters on mount
  const initializeFromURL = useMemo(() => {
    const urlDateRange = (() => {
      const startDate = searchParams.get(`${urlParamPrefix}startDate`);
      const endDate = searchParams.get(`${urlParamPrefix}endDate`);
      const relativePeriod = searchParams.get(`${urlParamPrefix}relativePeriod`);
      
      if (relativePeriod) {
        // Parse relative period format: -90d, -6m, -1y
        const match = relativePeriod.match(/^-(\d+)([dwmy])$/);
        if (match) {
          const amount = parseInt(match[1], 10);
          const unitMap: Record<string, 'day' | 'week' | 'month' | 'year'> = {
            d: 'day',
            w: 'week',
            m: 'month',
            y: 'year',
          };
          const unit = unitMap[match[2]];
          if (unit) {
            return { type: 'relative' as const, amount, unit };
          }
        }
      }
      
      if (startDate && endDate) {
        return { type: 'absolute' as const, startDate, endDate };
      }
      
      return null;
    })();

    const urlFilterTokens: PropertyFilterProps.Token[] = [];
    FREE_TEXT_OPERATORS.forEach((operator) => {
      const paramValue = searchParams.get(freeTextParamName(urlParamPrefix, operator));
      if (paramValue) {
        splitParamValues(paramValue).forEach((value) => urlFilterTokens.push({ operator, value }));
      }
    });
    filterProperties.forEach((prop) => {
      operatorsOf(prop).forEach((operator) => {
        const paramValue = searchParams.get(tokenParamName(urlParamPrefix, prop.key, operator));
        if (paramValue) {
          splitParamValues(paramValue).forEach((value) => {
            urlFilterTokens.push({ propertyKey: prop.key, operator, value });
          });
        }
      });
    });

    const urlGrouping = (() => {
      const groupByParam = searchParams.get(`${urlParamPrefix}groupBy`);
      if (!groupByParam) return null;
      
      if (groupingMode === 'additive') {
        return groupByParam.split(',').map((v) => v.trim());
      }
      return groupByParam;
    })();

    return {
      dateRange: urlDateRange || initialDateRange,
      filterTokens: urlFilterTokens.length > 0 ? { tokens: urlFilterTokens, operation: 'and' as const } : initialFilterTokens,
      grouping: urlGrouping !== null ? urlGrouping : initialGrouping,
    };
  }, []); // Only run once on mount

  // Internal state for pending changes
  const [dateRange, setDateRange] = useState<DateRangePickerProps.Value | null>(() => {
    const init = initializeFromURL.dateRange;
    if (!init) return null;
    
    if (init.type === 'relative' && init.amount && init.unit) {
      return {
        type: 'relative',
        amount: init.amount,
        unit: init.unit,
      };
    }
    
    if (init.startDate && init.endDate) {
      return {
        type: 'absolute',
        startDate: init.startDate,
        endDate: init.endDate,
      };
    }
    
    return null;
  });
  
  const [filterQuery, setFilterQuery] = useState<PropertyFilterProps.Query>(
    initializeFromURL.filterTokens
  );
  
  const [grouping, setGrouping] = useState<string[] | string | null>(() => {
    const init = initializeFromURL.grouping;
    if (init !== undefined && init !== null) return init;
    if (groupingMode === 'none') return null;
    if (groupingMode === 'additive') return [];
    return groupingDimensions[0]?.value || '';
  });

  // Track last applied state to determine if changes are pending
  const [lastAppliedState, setLastAppliedState] = useState<FilterGroupingState>(initializeFromURL);

  // Resolve initial URL filters on mount
  useEffect(() => {
    const resolveInitialFilters = async () => {
      // Check if there are any URL filter parameters that need resolution
      const hasURLFilters = initializeFromURL.filterTokens.tokens.length > 0;
      
      if (!hasURLFilters) {
        // No URL filters - mark resolution as complete immediately
        if (onInitialResolutionComplete) {
          onInitialResolutionComplete();
        }
        return;
      }

      setIsResolvingInitialFilters(true);

      try {
        // For each token, we need to ensure the value is properly resolved
        // The tokens from URL already have display names as values
        // We need to invoke loadItems to populate any caches in parent components
        
        const resolutionPromises = initializeFromURL.filterTokens.tokens.map(async (token) => {
          const property = filterProperties.find(p => p.key === token.propertyKey);
          if (property && property.loadItems) {
            // Invoke loadItems with the token value to ensure caches are populated
            // This allows parent components to build their UUID mappings
            await property.loadItems(String(token.value), property);
          }
        });

        await Promise.all(resolutionPromises);

        // After resolution, automatically trigger the initial data fetch
        // Trigger onUpdate with the resolved state (without marking as dirty)
        onUpdate(initializeFromURL);
        
        if (onInitialResolutionComplete) {
          onInitialResolutionComplete();
        }
      } catch (error) {
        console.error('Error resolving initial URL filters:', error);
        // Even on error, mark as complete to allow the page to function
        if (onInitialResolutionComplete) {
          onInitialResolutionComplete();
        }
      } finally {
        setIsResolvingInitialFilters(false);
      }
    };

    resolveInitialFilters();
  }, []); // Only run once on mount

  // What the panel shows now, whether or not it has been applied
  const currentState = useMemo((): FilterGroupingState => {
    // Extract date range - preserve type (absolute or relative)
    let currentDateRange: FilterGroupingState['dateRange'] = null;
    
    if (dateRange?.type === 'absolute') {
      currentDateRange = {
        type: 'absolute',
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
      };
    } else if (dateRange?.type === 'relative' && dateRange.amount && dateRange.unit) {
      currentDateRange = {
        type: 'relative',
        amount: dateRange.amount,
        unit: dateRange.unit as 'day' | 'week' | 'month' | 'year',
      };
    }

    return { dateRange: currentDateRange, filterTokens: filterQuery, grouping };
  }, [dateRange, filterQuery, grouping]);

  // Before painting, so that the parent never shows something else than the panel
  useLayoutEffect(() => {
    onStateChange?.(currentState);
  }, [currentState, onStateChange]);

  // Determine if there are pending changes
  const isDirty = useMemo(() => {
    const currentDateRange = currentState.dateRange;
    const lastDateRange = lastAppliedState.dateRange;

    // Compare date ranges - handle null cases explicitly
    const dateRangeChanged = (() => {
      if (!currentDateRange && !lastDateRange) return false;
      if (!currentDateRange || !lastDateRange) return true;
      return JSON.stringify(currentDateRange) !== JSON.stringify(lastDateRange);
    })();

    const filterTokensChanged =
      JSON.stringify(filterQuery) !== JSON.stringify(lastAppliedState.filterTokens);
    const groupingChanged = JSON.stringify(grouping) !== JSON.stringify(lastAppliedState.grouping);

    return dateRangeChanged || filterTokensChanged || groupingChanged;
  }, [currentState, filterQuery, grouping, lastAppliedState]);

  // Filter out population and venue properties if disabled/suppressed
  const activeFilterProperties = useMemo(() => {
    let filtered = filterProperties;

    if (disablePopulationFilter) {
      filtered = filtered.filter((prop) => prop.key !== 'population');
    }

    if (suppressVenueOptions) {
      filtered = filtered.filter((prop) => prop.key !== 'venue');
    }

    return filtered;
  }, [filterProperties, disablePopulationFilter, suppressVenueOptions]);

  // Lazy loading handler with debouncing
  const handleLoadItems: PropertyFilterProps['onLoadItems'] = ({ detail }) => {
    const { filteringProperty, filteringText } = detail;
    
    // Guard against undefined filteringProperty
    if (!filteringProperty) {
      setFilteringOptions([]);
      setFilteringStatusType('finished');
      return;
    }
    
    // Clear existing timer
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    // Find the property definition - filteringProperty is an object with a key property
    const propertyKey = typeof filteringProperty === 'string' ? filteringProperty : filteringProperty.key;
    const property = activeFilterProperties.find((prop) => prop.key === propertyKey);
    if (!property || !property.loadItems) {
      setFilteringOptions([]);
      setFilteringStatusType('finished');
      return;
    }

    setFilteringStatusType('loading');

    // Debounce the loadItems call
    debounceTimerRef.current = setTimeout(async () => {
      try {
        const options = await property.loadItems(filteringText || '', property);
        setFilteringOptions(options);
        setFilteringStatusType('finished');
      } catch (error) {
        console.error('Error loading filter options:', error);
        setFilteringOptions([]);
        setFilteringStatusType('error');
      }
    }, 300); // 300ms debounce
  };

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  // Synchronize state to URL parameters (non-destructive)
  const syncToURL = (state: FilterGroupingState) => {
    setSearchParams((prevParams) => {
      const newParams = new URLSearchParams(prevParams);
      
      // Remove all filter-related parameters (those with our prefix)
      const keysToRemove: string[] = [];
      newParams.forEach((_, key) => {
        if (key.startsWith(urlParamPrefix)) {
          keysToRemove.push(key);
        }
      });
      keysToRemove.forEach((key) => newParams.delete(key));

      // Add date range parameters
      if (state.dateRange) {
        if (state.dateRange.type === 'absolute' && state.dateRange.startDate && state.dateRange.endDate) {
          newParams.set(`${urlParamPrefix}startDate`, state.dateRange.startDate);
          newParams.set(`${urlParamPrefix}endDate`, state.dateRange.endDate);
        } else if (state.dateRange.type === 'relative' && state.dateRange.amount && state.dateRange.unit) {
          const unitMap: Record<string, string> = {
            day: 'd',
            week: 'w',
            month: 'm',
            year: 'y',
          };
          const unit = unitMap[state.dateRange.unit];
          newParams.set(`${urlParamPrefix}relativePeriod`, `-${state.dateRange.amount}${unit}`);
        }
      }

      // Add filter token parameters (consolidate by property key and operator)
      const tokensByParam = new Map<string, Set<string>>();
      state.filterTokens.tokens.forEach((token) => {
        const key = token.propertyKey;
        const value = token.value;
        
        // Skip tokens without value, or with an operator the URL cannot hold
        if (value === undefined || value === null || !OPERATOR_NAMES[token.operator]) return;
        if (!key && !FREE_TEXT_OPERATORS.includes(token.operator)) return;
        
        const param = key
          ? tokenParamName(urlParamPrefix, key, token.operator)
          : freeTextParamName(urlParamPrefix, token.operator);
        if (!tokensByParam.has(param)) {
          tokensByParam.set(param, new Set());
        }
        tokensByParam.get(param)!.add(String(value));
      });

      tokensByParam.forEach((values, param) => {
        newParams.set(param, joinParamValues(Array.from(values)));
      });

      // Add grouping parameter
      if (state.grouping !== null) {
        if (Array.isArray(state.grouping)) {
          if (state.grouping.length > 0) {
            newParams.set(`${urlParamPrefix}groupBy`, state.grouping.join(','));
          }
        } else if (state.grouping) {
          newParams.set(`${urlParamPrefix}groupBy`, state.grouping);
        }
      }

      extendUrl?.(newParams, state);
      return newParams;
    }, { replace: false }); // Support browser back/forward navigation
  };

  const handleUpdate = useCallback(() => {
    setLastAppliedState(currentState);
    syncToURL(currentState);
    onUpdate(currentState);
  }, [currentState, onUpdate, syncToURL]);

  // Clearing the filters, with "Clear filters" or by removing the last one, applies at once: there is nothing left to
  // edit before updating. With the rest of the panel as it is now, including changes not applied yet.
  const handleFilterQueryChange = (query: PropertyFilterProps.Query) => {
    setFilterQuery(query);
    if (query.tokens.length === 0 && filterQuery.tokens.length > 0 && !hideUpdateButton) {
      const cleared = { ...currentState, filterTokens: query };
      setLastAppliedState(cleared);
      syncToURL(cleared);
      onUpdate(cleared);
    }
  };

  const applyState = useCallback((state: FilterGroupingState) => {
    const range = state.dateRange;
    if (range?.type === 'relative' && range.amount && range.unit) {
      setDateRange({ type: 'relative', amount: range.amount, unit: range.unit });
    } else if (range?.startDate && range.endDate) {
      setDateRange({ type: 'absolute', startDate: range.startDate, endDate: range.endDate });
    } else {
      setDateRange(null);
    }
    setFilterQuery(state.filterTokens);
    setGrouping(state.grouping);

    setLastAppliedState(state);
    syncToURL(state);
    onUpdate(state);
  }, [syncToURL, onUpdate]);

  const handleClearAll = useCallback(() => {
    onClearAll?.();
    // Immediately apply the cleared state
    applyState({
      dateRange: null,
      filterTokens: { tokens: [], operation: 'and' },
      grouping: groupingMode === 'none' ? null : (groupingMode === 'additive' ? [] : groupingDimensions[0]?.value || ''),
    });
  }, [groupingMode, groupingDimensions, applyState, onClearAll]);

  // Enter anywhere in the panel applies the filters, as the default button of a form would. The input handles the key
  // first, turning typed text into a token, so apply once that has rendered; and only if something changed, so that
  // Enter that merely chooses a property or an operator does not apply anything.
  const [submitRequests, setSubmitRequests] = useState(0);
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing && !hideUpdateButton && !isLoading) {
      setSubmitRequests((count) => count + 1);
    }
  };
  useEffect(() => {
    if (submitRequests > 0 && isDirty) handleUpdate();
    // Only on a new request: handleUpdate and isDirty are those of the render that follows it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submitRequests]);

  // Register trigger function with parent (for Run Report pattern)
  useEffect(() => {
    if (onRegisterTrigger) {
      onRegisterTrigger(handleUpdate);
    }
  }, [onRegisterTrigger, handleUpdate]);

  useEffect(() => {
    onRegisterControls?.({ apply: applyState, syncUrl: (state = lastAppliedState) => syncToURL(state) });
  }, [onRegisterControls, applyState, syncToURL, lastAppliedState]);

  // Convert groupingDimensions to Multiselect options (filter out venue if suppressed)
  const multiselectOptions: MultiselectProps.Option[] = groupingDimensions
    .filter((dim) => !suppressVenueOptions || dim.value !== 'venue')
    .map((dim) => ({
      value: dim.value,
      label: dim.label,
    }));

  // Convert groupingDimensions to SegmentedControl options (filter out venue if suppressed)
  const segmentedControlOptions: SegmentedControlProps.Option[] = groupingDimensions
    .filter((dim) => !suppressVenueOptions || dim.value !== 'venue')
    .map((dim) => ({
      id: dim.value,
      text: dim.label,
    }));

  return (
    <div className={isMobile ? styles.mobileLayout : styles.desktopLayout} onKeyDown={handleKeyDown}>
      <SpaceBetween size="m" direction="vertical">
        {isResolvingInitialFilters && (
          <Alert type="info">
            Loading filters...
          </Alert>
        )}
        
        {/* First Row: DateRangePicker (if included) */}
        {includeDateRange && (
          <DateRangePicker
            value={dateRange}
            onChange={({ detail }) => setDateRange(detail.value)}
            placeholder="Filter by date range"
            dateOnly={true}
            disabled={isLoading}
            relativeOptions={[
              { key: 'previous-30-days', amount: 30, unit: 'day', type: 'relative' },
              { key: 'previous-90-days', amount: 90, unit: 'day', type: 'relative' },
              { key: 'previous-6-months', amount: 6, unit: 'month', type: 'relative' },
              { key: 'previous-1-year', amount: 1, unit: 'year', type: 'relative' },
            ]}
            isValidRange={(range) => {
              if (range?.type === 'absolute') {
                const start = new Date(range.startDate);
                const end = new Date(range.endDate);
                if (start > end) {
                  return {
                    valid: false,
                    errorMessage: 'Start date must be before end date',
                  };
                }
              }
              return { valid: true };
            }}
            i18nStrings={{
              todayAriaLabel: 'Today',
              nextMonthAriaLabel: 'Next month',
              previousMonthAriaLabel: 'Previous month',
              customRelativeRangeDurationLabel: 'Duration',
              customRelativeRangeDurationPlaceholder: 'Enter duration',
              customRelativeRangeOptionLabel: 'Custom range',
              customRelativeRangeOptionDescription: 'Set a custom range in the past',
              customRelativeRangeUnitLabel: 'Unit of time',
              formatRelativeRange: (range) => {
                const unitMap: Record<string, string> = {
                  day: 'days',
                  week: 'weeks',
                  month: 'months',
                  year: 'years'
                };
                const unit = unitMap[range.unit] || range.unit;
                return `Last ${range.amount} ${unit}`;
              },
              formatUnit: (unit, value) => (value === 1 ? unit : `${unit}s`),
              dateTimeConstraintText: 'Range must be between 6 and 30 days.',
              relativeModeTitle: 'Relative range',
              absoluteModeTitle: 'Absolute range',
              relativeRangeSelectionHeading: 'Choose a range',
              startDateLabel: 'Start date',
              endDateLabel: 'End date',
              startTimeLabel: 'Start time',
              endTimeLabel: 'End time',
              clearButtonLabel: 'Clear',
              cancelButtonLabel: 'Cancel',
              applyButtonLabel: 'Apply',
            }}
          />
        )}

        {/* Second Row: PropertyFilter with action buttons inline */}
        <div className={styles.firstRow}>
          <div className={styles.filterComponent}>
            <PropertyFilter
              query={filterQuery}
              onChange={({ detail }) => handleFilterQueryChange(detail)}
              filteringProperties={activeFilterProperties.map((prop) => ({
                key: prop.key,
                propertyLabel: prop.propertyLabel,
                groupValuesLabel: prop.groupValuesLabel,
                operators: prop.operators || ['='],
                defaultOperator: prop.defaultOperator,
              }))}
              filteringOptions={filteringOptions}
              filteringStatusType={filteringStatusType}
              onLoadItems={handleLoadItems}
              disabled={isLoading}
              // Render the token editor and the suggestions over the page, so the navigation drawer cannot clip them
              expandToViewport
              filteringPlaceholder="Filter data"
              filteringEmpty="No matches found"
              filteringLoadingText="Loading options..."
              filteringFinishedText="End of results"
              hideOperations={true}
              i18nStrings={{
                filteringAriaLabel: 'Filter data',
                dismissAriaLabel: 'Dismiss',
                filteringPlaceholder: 'Filter data',
                groupValuesText: 'Values',
                groupPropertiesText: 'Properties',
                operatorsText: 'Operators',
                operationAndText: 'and',
                operationOrText: 'or',
                operatorLessText: 'Less than',
                operatorLessOrEqualText: 'Less than or equal',
                operatorGreaterText: 'Greater than',
                operatorGreaterOrEqualText: 'Greater than or equal',
                operatorContainsText: 'Contains',
                operatorDoesNotContainText: 'Does not contain',
                operatorEqualsText: 'Equals',
                operatorDoesNotEqualText: 'Does not equal',
                operatorStartsWithText: 'Starts with',
                operatorDoesNotStartWithText: 'Does not start with',
                editTokenHeader: 'Edit filter',
                propertyText: 'Property',
                operatorText: 'Operator',
                valueText: 'Value',
                cancelActionText: 'Cancel',
                applyActionText: 'Apply',
                allPropertiesLabel: 'All properties',
                tokenLimitShowMore: 'Show more',
                tokenLimitShowFewer: 'Show fewer',
                clearFiltersText: 'Clear filters',
                removeTokenButtonAriaLabel: (token) => `Remove token ${token.propertyKey}`,
                enteredTextLabel: (text) => `Use: "${text}"`,
              }}
            />
          </div>

          {/* Action buttons inline with PropertyFilter */}
          <div className={styles.actionButtons}>
            <ResponsiveButton 
              onClick={handleClearAll} 
              disabled={isLoading}
              mobileIcon="undo"
              mobileAriaLabel="Clear all filters"
            >
              Clear All
            </ResponsiveButton>
            {!hideUpdateButton && (
              <ResponsiveButton
                variant="primary"
                onClick={handleUpdate}
                disabled={!isDirty || isLoading}
                loading={isLoading}
                mobileIcon="filter"
                mobileAriaLabel="Update filters"
              >
                Update
              </ResponsiveButton>
            )}
          </div>
        </div>

      {/* Third Row: Grouping Controls (only if groupingMode is not 'none') */}
      {groupingMode !== 'none' && (
        <div>
          {groupingMode === 'additive' ? (
            <Multiselect
              selectedOptions={
                Array.isArray(grouping)
                  ? multiselectOptions.filter((opt) => grouping.includes(opt.value ?? ''))
                  : []
              }
              onChange={({ detail }) => {
                const selectedValues = detail.selectedOptions
                  .map((opt) => opt.value)
                  .filter((v): v is string => v !== undefined);
                setGrouping(selectedValues);
              }}
              options={multiselectOptions}
              placeholder="Select grouping dimensions"
              disabled={isLoading}
              selectedAriaLabel="Selected grouping dimensions"
            />
          ) : (
            <SegmentedControl
              selectedId={typeof grouping === 'string' ? grouping : groupingDimensions[0]?.value ?? ''}
              onChange={({ detail }) => setGrouping(detail.selectedId)}
              options={segmentedControlOptions}
            />
          )}
        </div>
      )}
      </SpaceBetween>
    </div>
  );
};
