import React, { useState, useMemo, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import Table from '@cloudscape-design/components/table';
import Box from '@cloudscape-design/components/box';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Button from '@cloudscape-design/components/button';
import Header from '@cloudscape-design/components/header';
import Link from '@cloudscape-design/components/link';
import Badge from '@cloudscape-design/components/badge';
import Pagination from '@cloudscape-design/components/pagination';
import Alert from '@cloudscape-design/components/alert';
import Icon from '@cloudscape-design/components/icon';
import Spinner from '@cloudscape-design/components/spinner';
import type { PropertyFilterProps } from '@cloudscape-design/components/property-filter';
import type { Venue, GeocodingResult } from '../../types';
import { GeocodingService } from '../../services/geocoding.service';
import { GeocodeResultsModal } from '../common/GeocodeResultsModal';
import { VenueService } from '../../services/api/venue.service';
import { usePermissions } from '../../hooks/usePermissions';
import { useAuth } from '../../hooks/useAuth';
import { useGlobalGeographicFilter } from '../../hooks/useGlobalGeographicFilter';
import { FilterGroupingPanel, type FilterGroupingState, type FilterProperty } from '../common/FilterGroupingPanel';
import { ResponsiveButton } from '../common/ResponsiveButton';
import { VenueDisplay } from '../common/VenueDisplay';
import { PullToRefreshWrapper } from '../common/PullToRefreshWrapper';
import { invalidatePageCaches, getListPageQueryKeys } from '../../utils/cache-invalidation.utils';
import { ConfirmationDialog } from '../common/ConfirmationDialog';
import { ButtonDropdown } from '@cloudscape-design/components';
import { pluralize, useBulkEdit } from '../bulk-edit/useBulkEdit';
import { CellLink } from '../bulk-edit/CellLink';
import { BulkActions } from '../bulk-edit/BulkActions';
import { BulkEditModal } from '../bulk-edit/BulkEditModal';
import { venueBulkFields, VENUE_TYPE_OPTIONS } from '../bulk-edit/bulkEditFields';
import { customEdit, optionalText, selectEdit, textEdit, textValue } from '../bulk-edit/inlineEditors';
import { AreaPicker } from '../bulk-edit/pickers';

const ITEMS_PER_PAGE = 100;

export function VenueList() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { canCreate, canEdit, canDelete } = usePermissions();
  const { user } = useAuth();
  const { selectedGeographicAreaId } = useGlobalGeographicFilter();
  const [deleteError, setDeleteError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<Venue | null>(null);
  const [currentPageIndex, setCurrentPageIndex] = useState(1);
  const [isExporting, setIsExporting] = useState(false);
  const [csvError, setCsvError] = useState('');
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [geocodingIds, setGeocodingIds] = useState<Set<string>>(new Set());
  const [geocodeChoices, setGeocodeChoices] = useState<{ venue: Venue; results: GeocodingResult[] } | null>(null);
  const [geocodeError, setGeocodeError] = useState('');

  // Batched loading state removed - using React Query pagination instead

  // Separate state variables (like EngagementDashboard) - NOT a single filterState object
  const [propertyFilterQuery, setPropertyFilterQuery] = useState<PropertyFilterProps.Query>({
    tokens: [],
    operation: 'and',
  });

  const [filtersReady, setFiltersReady] = useState(false); // Track if initial filters are resolved

  // Extract individual values from consolidated tokens
  const extractValuesFromToken = (token: PropertyFilterProps.Token): string[] => {
    if (!token.value) return [];
    return token.value.split(',').map((v: string) => v.trim()).filter((v: string) => v.length > 0);
  };

  // Filter properties configuration with loadItems callbacks
  const filterProperties: FilterProperty[] = useMemo(() => [
    {
      key: 'name',
      propertyLabel: 'Name',
      groupValuesLabel: 'Name values',
      operators: ['='], // Use equals operator for consistency
      loadItems: async (filterText: string) => {
        // Load sample values even with empty filter text
        const response = await VenueService.getVenuesFlexible({
          page: 1,
          limit: 20,
          geographicAreaId: selectedGeographicAreaId,
          filter: filterText ? { name: filterText } : undefined,
          fields: ['id', 'name']
        });
        
        return response.data.map((v: any) => ({
          propertyKey: 'name',
          value: v.name,
          label: v.name,
        }));
      },
    },
    {
      key: 'address',
      propertyLabel: 'Address',
      groupValuesLabel: 'Address values',
      operators: ['='], // Use equals operator for consistency
      loadItems: async (filterText: string) => {
        // Load sample values even with empty filter text
        const response = await VenueService.getVenuesFlexible({
          page: 1,
          limit: 20,
          geographicAreaId: selectedGeographicAreaId,
          filter: filterText ? { address: filterText } : undefined,
          fields: ['id', 'address']
        });
        
        return response.data.map((v: any) => ({
          propertyKey: 'address',
          value: v.address,
          label: v.address,
        }));
      },
    },
    {
      key: 'venueType',
      propertyLabel: 'Venue Type',
      groupValuesLabel: 'Venue Type values',
      operators: ['='],
      loadItems: async (filterText: string) => {
        // Only two valid venue types from the backend enum
        const venueTypes = [
          { value: 'PUBLIC_BUILDING', label: 'Public Building' },
          { value: 'PRIVATE_RESIDENCE', label: 'Private Residence' },
        ];
        const filtered = venueTypes.filter(vt => 
          !filterText || vt.label.toLowerCase().includes(filterText.toLowerCase())
        );
        
        return filtered.map(vt => ({
          propertyKey: 'venueType',
          value: vt.value, // Use enum value for backend
          label: vt.label, // Use human-friendly label for display
        }));
      },
    },
  ], [selectedGeographicAreaId]); // Depend on selectedGeographicAreaId for venue and area loading

  // Handler for FilterGroupingPanel updates (called when "Update" button clicked)
  const handleFilterUpdate = (state: FilterGroupingState) => {
    setPropertyFilterQuery(state.filterTokens);
    setCurrentPageIndex(1); // Reset to page 1 when filters change
  };

  // Handler for when initial URL filter resolution completes
  const handleInitialResolutionComplete = useCallback(() => {
    setFiltersReady(true);
  }, []);

  // Build filter params from propertyFilterQuery
  const filterParams = useMemo(() => {
    const params: any = {
      geographicAreaId: selectedGeographicAreaId,
      filter: {}, // Initialize filter object
    };
    
    // Extract filters from tokens and add to filter object
    const nameLabels = propertyFilterQuery.tokens
      .filter(t => t.propertyKey === 'name' && t.operator === '=')
      .flatMap(t => extractValuesFromToken(t));
    
    const addressLabels = propertyFilterQuery.tokens
      .filter(t => t.propertyKey === 'address' && t.operator === '=')
      .flatMap(t => extractValuesFromToken(t));
    
    const venueTypeLabels = propertyFilterQuery.tokens
      .filter(t => t.propertyKey === 'venueType' && t.operator === '=')
      .flatMap(t => extractValuesFromToken(t));
    
    // Add name filter if present
    if (nameLabels.length > 0) {
      params.filter.name = nameLabels[0];
    }
    
    // Add address filter if present
    if (addressLabels.length > 0) {
      params.filter.address = addressLabels[0];
    }
    
    // Add venueType filter if present
    if (venueTypeLabels.length > 0) {
      params.filter.venueType = venueTypeLabels[0];
    }
    
    // Remove empty filter object if no filters
    if (Object.keys(params.filter).length === 0) {
      delete params.filter;
    }
    
    return params;
  }, [propertyFilterQuery, selectedGeographicAreaId]);

  // Fetch venues using React Query with pagination
  const {
    data: venuesData,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: [
      "venues",
      currentPageIndex,
      ITEMS_PER_PAGE,
      filterParams,
    ],
    queryFn: async () => {
      const response = await VenueService.getVenuesFlexible({
        page: currentPageIndex,
        limit: ITEMS_PER_PAGE,
        geographicAreaId: filterParams.geographicAreaId,
        filter: filterParams.filter
      });
      return response;
    },
    enabled: filtersReady, // Only fetch when filters are ready
    staleTime: 30000, // Cache for 30 seconds
    placeholderData: (previousData) => previousData, // Keep previous data while fetching
  });

  const venues = venuesData?.data || [];
  const totalCount = venuesData?.pagination.total || 0;
  const totalPages = venuesData?.pagination.totalPages || 0;

  const bulk = useBulkEdit<Venue, 'venues'>({
    entity: 'venues',
    queryKey: 'venues',
    resetOn: [currentPageIndex, filterParams],
  });
  const submitEdit = bulk.submitEdit({
    name: (value) => ({ name: textValue(value) }),
    address: (value) => ({ address: textValue(value) }),
    geographicArea: (value) => (value ? { geographicAreaId: String(value) } : undefined),
    venueType: (value) => ({ venueType: optionalText(value) as Venue['venueType'] | null }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => VenueService.deleteVenue(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['venues'] });
      setDeleteError('');
      setCurrentPageIndex(1); // Reset to page 1 after deletion
    },
    onError: (error: Error) => {
      setDeleteError(error.message || 'Failed to remove venue. It may be referenced by activities or participants.');
    },
  });

  const setGeocoding = (id: string, active: boolean) => {
    setGeocodingIds((prev) => {
      const next = new Set(prev);
      if (active) next.add(id); else next.delete(id);
      return next;
    });
  };

  const venueLabel = (venue: Venue) => (user?.role === 'PII_RESTRICTED' ? venue.address : venue.name);

  // Save the chosen coordinates; the cell shows a spinner until the save is done.
  const saveGeocode = async (venue: Venue, result: GeocodingResult) => {
    setGeocoding(venue.id, true);
    try {
      await VenueService.updateVenue(venue.id, {
        latitude: result.latitude,
        longitude: result.longitude,
        version: venue.version,
      });
      await queryClient.invalidateQueries({ queryKey: ['venues'] });
      queryClient.invalidateQueries({ queryKey: ['venue', venue.id] });
    } catch (err) {
      setGeocodeError(`Could not save the location of "${venueLabel(venue)}": ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setGeocoding(venue.id, false);
    }
  };

  const handleGeocodeVenue = async (venue: Venue) => {
    if (geocodingIds.has(venue.id)) return;
    setGeocodeError('');
    setGeocoding(venue.id, true);
    try {
      const results = await GeocodingService.geocodeAddress(venue.address);
      if (results.length === 0) {
        // Leave latitude/longitude unpopulated.
        setGeocodeError(`The address of "${venueLabel(venue)}" could not be geocoded.`);
      } else if (results.length === 1) {
        await saveGeocode(venue, results[0]);
      } else {
        setGeocodeChoices({ venue, results });
      }
    } catch (err) {
      console.error('Geocoding error:', err);
      setGeocodeError(`Geocoding "${venueLabel(venue)}" failed. Please try again later.`);
    } finally {
      setGeocoding(venue.id, false);
    }
  };

  const handleEdit = (venue: Venue) => {
    navigate(`/venues/${venue.id}/edit`);
  };

  const handleCreate = () => {
    navigate('/venues/new');
  };

  const handleDelete = async (venue: Venue) => {
    setConfirmDelete(venue);
  };

  const handleConfirmDelete = () => {
    if (confirmDelete) {
      deleteMutation.mutate(confirmDelete.id);
      setConfirmDelete(null);
    }
  };

  const handleExport = async () => {
    setIsExporting(true);
    setCsvError('');
    
    try {
      await VenueService.exportVenues(selectedGeographicAreaId);
    } catch (error) {
      setCsvError(error instanceof Error ? error.message : 'Failed to export venues');
    } finally {
      setIsExporting(false);
    }
  };

  // Pull-to-refresh handler
  const handlePullToRefresh = useCallback(async () => {
    // Invalidate caches (but preserve auth tokens)
    await invalidatePageCaches(queryClient, {
      queryKeys: getListPageQueryKeys('venues'),
      clearLocalStorage: false // Don't clear localStorage to preserve auth
    });

    // Reset pagination
    setCurrentPageIndex(1);

    // Trigger refetch
    await refetch();
  }, [queryClient, refetch]);

  return (
    <PullToRefreshWrapper onRefresh={handlePullToRefresh}>
      <SpaceBetween size="l">
      {deleteError && (
        <Alert
          type="error"
          dismissible
          onDismiss={() => setDeleteError('')}
        >
          {deleteError}
        </Alert>
      )}
      {geocodeError && (
        <Alert
          type="warning"
          dismissible
          onDismiss={() => setGeocodeError('')}
        >
          {geocodeError}
        </Alert>
      )}
      {csvError && (
        <Alert
          type="error"
          dismissible
          onDismiss={() => setCsvError('')}
        >
          {csvError}
        </Alert>
      )}
        {error && (
        <Alert
          type="error"
          dismissible
            onDismiss={() => { }}
          action={
            <Button onClick={() => refetch()} iconName="refresh">
              Retry
            </Button>
          }
        >
            {error instanceof Error ? error.message : 'Failed to load venues'}
        </Alert>
      )}
      
      <Table
        resizableColumns
        wrapLines={false}
        trackBy="id"
        selectionType={canEdit() ? 'multi' : undefined}
        selectedItems={bulk.selectedItems}
        onSelectionChange={({ detail }) => bulk.setSelectedItems(detail.selectedItems)}
        submitEdit={canEdit() ? submitEdit : undefined}
        ariaLabels={{
          resizerRoleDescription: 'resize button',
          selectionGroupLabel: 'Venue selection',
          allItemsSelectionLabel: () => 'Select all venues on this page',
          itemSelectionLabel: (_data, item) => `Select ${item.name}`,
        }}
        filter={
          <FilterGroupingPanel
            filterProperties={filterProperties}
            groupingMode="none"
            includeDateRange={false}
            initialFilterTokens={propertyFilterQuery}
            onUpdate={handleFilterUpdate}
            onInitialResolutionComplete={handleInitialResolutionComplete}
            isLoading={isLoading}
          />
        }
        columnDefinitions={[
          {
            id: 'name',
            header: 'Name',
            width: 220,
            cell: (item) => (
              <CellLink><Link href={`/venues/${item.id}`}>
                <VenueDisplay
                  venue={item}
                  currentUserRole={user?.role || 'READ_ONLY'}
                />
              </Link></CellLink>
            ),
            sortingField: 'name',
            editConfig: canEdit() ? textEdit<Venue>('Name', (v) => v.name, { required: true, maxLength: 200 }) : undefined,
          },
          {
            id: 'address',
            header: 'Address',
            width: 260,
            cell: (item) => item.address,
            sortingField: 'address',
            editConfig: canEdit() ? textEdit<Venue>('Address', (v) => v.address, { required: true, maxLength: 500 }) : undefined,
          },
          {
            id: 'geocoded',
            header: 'Geocoded',
            width: 110,
            cell: (item) => {
              if (geocodingIds.has(item.id)) {
                return <Spinner />;
              }
              if (item.latitude != null && item.longitude != null) {
                return (
                  <span title={`${item.latitude}, ${item.longitude}`}>
                    <Icon name="location-pin" variant="link" ariaLabel="Geocoded" />
                  </span>
                );
              }
              if (!canEdit()) {
                return <Icon name="status-negative" variant="error" ariaLabel="Not geocoded" />;
              }
              return (
                <button
                  type="button"
                  onClick={() => handleGeocodeVenue(item)}
                  aria-label={`Geocode ${venueLabel(item)}`}
                  title="Not geocoded. Click to geocode the address."
                  style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', lineHeight: 0 }}
                >
                  <Icon name="status-negative" variant="error" />
                </button>
              );
            },
          },
          {
            id: 'geographicArea',
            header: 'Geographic Area',
            width: 240,
            minWidth: 240, // room for the area picker
            cell: (item) => 
              item.geographicArea ? (
                <CellLink><Link href={`/geographic-areas/${item.geographicArea.id}`}>
                  {item.geographicArea.name}
                </Link></CellLink>
              ) : '-',
            editConfig: canEdit()
              ? customEdit<Venue>('Geographic area', (v) => v.geographicAreaId, (value, setValue, venue) => (
                  <AreaPicker value={value} onChange={setValue} initialLabel={venue.geographicArea?.name} />
                ), { required: true })
              : undefined,
          },
          {
            id: 'venueType',
            header: 'Venue Type',
            width: 180,
            minWidth: 180,
            cell: (item) => {
              if (!item.venueType) return '';

              const badgeColor = item.venueType === 'PRIVATE_RESIDENCE' ? 'green' : 'severity-medium';
              const badgeLabel = item.venueType === 'PRIVATE_RESIDENCE' ? 'Private Residence' : 'Public Building';

              return (
                <Badge color={badgeColor}>
                  {badgeLabel}
                </Badge>
              );
            },
            editConfig: canEdit()
              ? selectEdit<Venue>('Venue type', [...VENUE_TYPE_OPTIONS, { value: '', label: 'Not set' }], (v) => v.venueType)
              : undefined,
          },
          {
            id: 'actions',
            header: 'Actions',
            minWidth: 200,
            cell: (item) => {
              if (!canEdit()) return null;

              const displayName = user?.role === 'PII_RESTRICTED' ? item.address : item.name;

              // If not allowed to delete, show simple Edit button
              if (!canDelete()) {
                return (
                  <Button
                    variant="normal"
                    iconName="edit"
                    onClick={() => handleEdit(item)}
                    ariaLabel={`Edit ${displayName}`}
                  >
                    Edit
                  </Button>
                );
              }

              // Otherwise show ButtonDropdown with Edit + Remove
              return (
                <ButtonDropdown
                  variant="normal"
                  expandToViewport
                  mainAction={{
                    text: "Edit",
                    onClick: () => handleEdit(item),
                    iconName: "edit"
                  }}
                  items={[{ id: "remove", text: "Remove", iconName: "remove", ariaLabel: `Remove ${displayName}` }]}
                  onItemClick={({ }) => handleDelete(item)}
                  ariaLabel={`Edit ${displayName}`}
                />);
            },
          },
        ]}
          items={venues}
        loading={isLoading}
        loadingText="Loading venues"
        sortingDisabled
        empty={
          <Box textAlign="center" color="inherit">
            <b>No venues</b>
            <Box padding={{ bottom: 's' }} variant="p" color="inherit">
              No venues match your filters.
            </Box>
            {canCreate() && (
              <ResponsiveButton 
                onClick={handleCreate}
                mobileIcon="add-plus"
                mobileAriaLabel="Create new venue"
              >
                Create venue
              </ResponsiveButton>
            )}
          </Box>
        }
        header={
          <Header
            actions={
              <SpaceBetween direction="horizontal" size="xs">
                {canEdit() && (
                  <React.Fragment key="edit-actions">
                    <BulkActions
                      count={bulk.selectedItems.length}
                      noun={['venue', 'venues']}
                      onEdit={() => handleEdit(bulk.selectedItems[0])}
                      onSetValues={() => setBulkEditOpen(true)}
                      onDelete={() => bulk.remove(bulk.selectedItems)}
                      deleteWarning="Venues that are still someone's home or an activity's venue cannot be removed, and then nothing is removed."
                    />
                    <ResponsiveButton
                      iconName="upload"
                      onClick={() => navigate('/import?type=venues')}
                      mobileAriaLabel="Import venues"
                    >
                      Import
                    </ResponsiveButton>
                    <ResponsiveButton
                      iconName="download"
                      onClick={handleExport}
                      loading={isExporting}
                      disabled={isExporting}
                      mobileAriaLabel="Export venues to CSV"
                    >
                      Export CSV
                    </ResponsiveButton>
                  </React.Fragment>
                )}
                {canCreate() && (
                  <ResponsiveButton 
                    variant="primary" 
                    onClick={handleCreate}
                    mobileIcon="add-plus"
                    mobileAriaLabel="Create new venue"
                  >
                    Create venue
                  </ResponsiveButton>
                )}
              </SpaceBetween>
            }
          >
            <Box display="inline" fontSize="heading-l" fontWeight="bold">
              Venues {totalCount > 0 && `(${totalCount.toLocaleString()})`}
            </Box>
          </Header>
        }
        pagination={
          <Pagination
            currentPageIndex={currentPageIndex}
            pagesCount={totalPages}
            onChange={({ detail }) => setCurrentPageIndex(detail.currentPageIndex)}
            ariaLabels={{
              nextPageLabel: "Next page",
              previousPageLabel: "Previous page",
              pageLabel: (pageNumber) => `Page ${pageNumber}`,
            }}
          />
        }
      />
      <BulkEditModal
        visible={bulkEditOpen}
        subject={pluralize(bulk.selectedItems.length, 'venue', 'venues')}
        fields={venueBulkFields()}
        onDismiss={() => setBulkEditOpen(false)}
        onApply={async (changes) => {
          await bulk.update(bulk.selectedItems, changes);
          setBulkEditOpen(false);
        }}
      />
      <GeocodeResultsModal
        visible={geocodeChoices !== null}
        results={geocodeChoices?.results ?? []}
        onSelect={(result) => {
          const venue = geocodeChoices!.venue;
          setGeocodeChoices(null);
          saveGeocode(venue, result);
        }}
        onDismiss={() => setGeocodeChoices(null)}
      />
        <ConfirmationDialog
          visible={confirmDelete !== null}
          title="Remove Venue"
          message={`Are you sure you want to remove "${confirmDelete ? (user?.role === 'PII_RESTRICTED' ? confirmDelete.address : confirmDelete.name) : ''}"?`}
          confirmLabel="Remove"
          cancelLabel="Cancel"
          variant="destructive"
          onConfirm={handleConfirmDelete}
          onCancel={() => setConfirmDelete(null)}
        />
    </SpaceBetween>
    </PullToRefreshWrapper>
  );
}
