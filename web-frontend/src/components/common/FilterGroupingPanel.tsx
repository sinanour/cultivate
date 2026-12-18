import React, { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  SpaceBetween,
  PropertyFilter,
  Multiselect,
  SegmentedControl,
  Alert,
} from '@cloudscape-design/components';
import type {
  PropertyFilterProps,
  MultiselectProps,
  SegmentedControlProps,
} from '@cloudscape-design/components';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { joinParamValues, splitParamValues } from '../../utils/url-params.utils';
import { OPERATOR_NAMES } from '../../utils/column-filters';
import { BREAKPOINTS } from '../../utils/responsive';
import { readDateRangeParams, writeDateRangeParams, type DateRange } from '../../utils/date-range.utils';
import { DateRangeFilter } from './DateRangeFilter';
import { fromPickerValue, toPickerValue } from './date-range-picker.utils';
import styles from './FilterGroupingPanel.mobile.module.css';

export interface FilterGroupingState {
  /** Null means today, the current snapshot of the community: see utils/date-range.utils.ts. */
  dateRange: DateRange | null;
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

/**
 * When a change the user makes is applied:
 * - 'immediate': at once. Every change is written to the URL, and onChange is all the parent needs to listen to.
 * - 'manual': when the parent applies it, with the trigger it registers (a "Run Report" button, for instance). Until
 *   then onChange reports what the panel shows, and onApply what was applied.
 */
export type FilterApplyMode = 'immediate' | 'manual';

export interface FilterGroupingPanelProps {
  filterProperties: FilterPropertyWithLoader[];
  groupingMode?: 'additive' | 'exclusive' | 'none';
  groupingDimensions?: GroupingDimension[];
  includeDateRange?: boolean;
  /** Offer "All time" in the date range picker; false where the page cannot show everything regardless of date. */
  allowAllTime?: boolean;
  initialDateRange?: DateRange | null;
  initialFilterTokens?: PropertyFilterProps.Query;
  initialGrouping?: string[] | string | null;
  /** Called with what the panel shows whenever it changes: when it first shows, on each change, and on apply. */
  onChange?: (state: FilterGroupingState) => void;
  /** Called with the state applied: by the trigger, by the controls, or once the filters of the URL are resolved. */
  onApply?: (state: FilterGroupingState) => void;
  applyMode?: FilterApplyMode;
  isLoading?: boolean;
  disablePopulationFilter?: boolean;
  suppressVenueOptions?: boolean; // Hide venue grouping and filtering for PII_RESTRICTED
  urlParamPrefix?: string;
  onInitialResolutionComplete?: () => void; // Callback when URL filters are resolved
  onRegisterTrigger?: (trigger: () => void) => void; // Register a function that applies what the panel shows
  onRegisterControls?: (controls: FilterGroupingControls) => void; // Register functions to set the filters from parent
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
  allowAllTime = true,
  initialDateRange = null,
  initialFilterTokens = { tokens: [], operation: 'and' },
  initialGrouping = null,
  onChange,
  onApply,
  applyMode = 'immediate',
  isLoading = false,
  disablePopulationFilter = false,
  suppressVenueOptions = false,
  urlParamPrefix = 'filter_',
  onInitialResolutionComplete,
  onRegisterTrigger,
  onRegisterControls,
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

  /** A date range as the picker can show it: an absolute range needs both dates, and all time must be offered. */
  const pickableDateRange = (range: DateRange | null | undefined): DateRange | null => {
    const pickable = fromPickerValue(toPickerValue(range));
    return pickable?.type === 'allTime' && !allowAllTime ? null : pickable;
  };

  // Initialize state from URL parameters on mount
  // Read once, on mount
  const [initializeFromURL] = useState((): FilterGroupingState => {
    const urlDateRange = readDateRangeParams(searchParams, urlParamPrefix);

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
      dateRange: pickableDateRange(urlDateRange ?? initialDateRange),
      filterTokens: urlFilterTokens.length > 0 ? { tokens: urlFilterTokens, operation: 'and' as const } : initialFilterTokens,
      grouping: urlGrouping !== null ? urlGrouping : initialGrouping,
    };
  });

  // Internal state for pending changes
  const [dateRange, setDateRange] = useState(() => toPickerValue(initializeFromURL.dateRange));
  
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

  // The resolution below runs once, but should report to the callbacks of the latest render
  const mountProps = useRef({ filterProperties, onApply, onInitialResolutionComplete });
  mountProps.current = { filterProperties, onApply, onInitialResolutionComplete };

  // Resolve initial URL filters on mount
  useEffect(() => {
    const { filterProperties, onApply, onInitialResolutionComplete } = mountProps.current;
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

        // The filters of the URL count as applied once resolved
        onApply?.(initializeFromURL);
        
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
  }, [initializeFromURL]); // Set once, so this only runs on mount

  // What the panel shows now, whether or not it has been applied
  const currentState = useMemo(
    (): FilterGroupingState => ({ dateRange: fromPickerValue(dateRange), filterTokens: filterQuery, grouping }),
    [dateRange, filterQuery, grouping],
  );

  // Before painting, so that the parent never shows something else than the panel. Only when the state changes, not
  // when the parent passes another callback.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useLayoutEffect(() => {
    onChangeRef.current?.(currentState);
  }, [currentState]);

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
      writeDateRangeParams(newParams, state.dateRange, urlParamPrefix);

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

  /** Apply a state the panel shows: write it to the URL and tell the parent. */
  const apply = (state: FilterGroupingState) => {
    setLastAppliedState(state);
    syncToURL(state);
    onApply?.(state);
  };

  const handleApply = () => apply(currentState);

  /** A change the user made, which applies at once unless the parent applies changes itself. */
  const handleChange = (changes: Partial<FilterGroupingState>) => {
    if (applyMode === 'immediate') apply({ ...currentState, ...changes });
  };

  const handleDateRangeChange = (range: DateRange | null) => {
    setDateRange(toPickerValue(range));
    handleChange({ dateRange: range });
  };

  const handleFilterQueryChange = (query: PropertyFilterProps.Query) => {
    setFilterQuery(query);
    handleChange({ filterTokens: query });
  };

  const handleGroupingChange = (value: string[] | string) => {
    setGrouping(value);
    handleChange({ grouping: value });
  };

  const applyState = (state: FilterGroupingState) => {
    const dateRange = pickableDateRange(state.dateRange);
    setDateRange(toPickerValue(dateRange));
    setFilterQuery(state.filterTokens);
    setGrouping(state.grouping);
    apply({ ...state, dateRange });
  };

  // The parent holds on to what is registered below, which calls the handlers of the latest render
  const handlers = useRef({ handleApply, applyState, syncToURL, lastAppliedState });
  handlers.current = { handleApply, applyState, syncToURL, lastAppliedState };

  // Register trigger function with parent (for Run Report pattern)
  useEffect(() => {
    onRegisterTrigger?.(() => handlers.current.handleApply());
  }, [onRegisterTrigger]);

  useEffect(() => {
    onRegisterControls?.({
      apply: (state) => handlers.current.applyState(state),
      syncUrl: (state = handlers.current.lastAppliedState) => handlers.current.syncToURL(state),
    });
  }, [onRegisterControls]);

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
    <div className={isMobile ? styles.mobileLayout : styles.desktopLayout}>
      <SpaceBetween size="m" direction="vertical">
        {isResolvingInitialFilters && (
          <Alert type="info">
            Loading filters...
          </Alert>
        )}
        
        {/* First Row: DateRangePicker (if included) */}
        {includeDateRange && (
          <DateRangeFilter
            value={fromPickerValue(dateRange)}
            onChange={handleDateRangeChange}
            disabled={isLoading}
            allowAllTime={allowAllTime}
          />
        )}

        {/* Second Row: PropertyFilter */}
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
                handleGroupingChange(selectedValues);
              }}
              options={multiselectOptions}
              placeholder="Select grouping dimensions"
              disabled={isLoading}
              selectedAriaLabel="Selected grouping dimensions"
            />
          ) : (
            <SegmentedControl
              selectedId={typeof grouping === 'string' ? grouping : groupingDimensions[0]?.value ?? ''}
              onChange={({ detail }) => handleGroupingChange(detail.selectedId)}
              options={segmentedControlOptions}
            />
          )}
        </div>
      )}
      </SpaceBetween>
    </div>
  );
};
