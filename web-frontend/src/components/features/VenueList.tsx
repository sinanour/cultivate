import React, { useState, useMemo, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import Box from '@cloudscape-design/components/box';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Button from '@cloudscape-design/components/button';
import Header from '@cloudscape-design/components/header';
import Link from '@cloudscape-design/components/link';
import Pagination from '@cloudscape-design/components/pagination';
import Alert from '@cloudscape-design/components/alert';
import type { PropertyFilterProps } from '@cloudscape-design/components/property-filter';
import type { Venue } from '../../types';
import type { VenueCoordinates } from './VenueLocationPopover';
import { VenueLocationCell, VenueLocationHeader } from './VenueLocationCell';
import { VenueTypeBadge } from './VenueTypeBadge';
import { VenueService } from '../../services/api/venue.service';
import { usePermissions } from '../../hooks/usePermissions';
import { useAuth } from '../../hooks/useAuth';
import { useGlobalGeographicFilter } from '../../hooks/useGlobalGeographicFilter';
import { useListSorting } from '../../hooks/useListSorting';
import { FilterGroupingPanel, type FilterGroupingState } from '../common/FilterGroupingPanel';
import { useColumnFilterProperties } from '../../hooks/useColumnFilterProperties';
import { toApiColumnFilters, toFilterOptions, type ColumnFilter } from '../../utils/column-filters';
import { resolveDateRange } from '../../utils/date-range.utils';
import { ResponsiveButton } from '../common/ResponsiveButton';
import { VenueDisplay } from '../common/VenueDisplay';
import { PullToRefreshWrapper } from '../common/PullToRefreshWrapper';
import { StickyHeaderTable } from '../common/StickyHeaderTable';
import { invalidatePageCaches, getListPageQueryKeys } from '../../utils/cache-invalidation.utils';
import { ConfirmationDialog } from '../common/ConfirmationDialog';
import { ButtonDropdown } from '@cloudscape-design/components';
import { pluralize, useBulkEdit } from '../bulk-edit/useBulkEdit';
import { CellLink } from '../bulk-edit/CellLink';
import { BulkActions } from '../bulk-edit/BulkActions';
import { useRowContextMenu } from '../bulk-edit/useRowContextMenu';
import { BulkEditModal } from '../bulk-edit/BulkEditModal';
import { MergeInitiationModal } from '../merge/MergeInitiationModal';
import { MoveVenueModal } from './MoveVenueModal';
import { venueBulkFields, VENUE_TYPE_OPTIONS } from '../bulk-edit/bulkEditFields';
import { customEdit, optionalText, selectEdit, textEdit, textValue } from '../bulk-edit/inlineEditors';
import { AreaPicker } from '../bulk-edit/pickers';
import { NoWrap } from '../common/NoWrap';

const ITEMS_PER_PAGE = 100;

/** The columns of the list that can be filtered by. */
const VENUE_FILTER_COLUMNS: ColumnFilter[] = [
  // Text typed without choosing a column is found in the name
  { key: 'name', field: 'name', label: 'Name', kind: 'text', freeText: true },
  { key: 'address', field: 'address', label: 'Address', kind: 'text' },
  { key: 'geographicArea', field: 'geographicArea', label: 'Geographic Area', kind: 'text' },
  { key: 'venueType', field: 'venueType', label: 'Venue Type', kind: 'enum', options: toFilterOptions(VENUE_TYPE_OPTIONS), canBeBlank: true },
];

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
  // The record to merge, and the one to merge it into if two were selected.
  const [[mergeSource, mergeDestination], setMergeItems] = useState<Venue[]>([]);
  const [moveSource, setMoveSource] = useState<Venue | null>(null);
  const [locationError, setLocationError] = useState('');

  // Batched loading state removed - using React Query pagination instead

  // Separate state variables (like EngagementDashboard) - NOT a single filterState object
  const [dateRange, setDateRange] = useState<FilterGroupingState['dateRange']>(null);
  const [propertyFilterQuery, setPropertyFilterQuery] = useState<PropertyFilterProps.Query>({
    tokens: [],
    operation: 'and',
  });

  const [filtersReady, setFiltersReady] = useState(false); // Track if initial filters are resolved

  // Every column but the location can be filtered by
  const filterProperties = useColumnFilterProperties('venues', VENUE_FILTER_COLUMNS, selectedGeographicAreaId);

  // The filters apply as soon as they change in the FilterGroupingPanel
  const handleFilterChange = (state: FilterGroupingState) => {
    setDateRange(state.dateRange);
    setPropertyFilterQuery(state.filterTokens);
    setCurrentPageIndex(1); // Reset to page 1 when filters change
  };

  // Handler for when initial URL filter resolution completes
  const handleInitialResolutionComplete = useCallback(() => {
    setFiltersReady(true);
  }, []);

  // Build filter params from dateRange and propertyFilterQuery
  const filterParams = useMemo(() => {
    const filter: Record<string, unknown> = toApiColumnFilters(propertyFilterQuery, VENUE_FILTER_COLUMNS);

    // The venues with an activity or a resident in the date range. Without one, those that have one today.
    const { startDate, endDate } = resolveDateRange(dateRange);
    if (startDate) filter.activeFrom = startDate;
    if (endDate) filter.activeUntil = endDate;

    return {
      geographicAreaId: selectedGeographicAreaId,
      filter: Object.keys(filter).length > 0 ? filter : undefined,
    };
  }, [dateRange, propertyFilterQuery, selectedGeographicAreaId]);

  const resetToFirstPage = useCallback(() => setCurrentPageIndex(1), []);
  const { sort, tableProps: sortingProps } = useListSorting<Venue>({
    defaultSort: { by: 'name', order: 'asc' },
    onChange: resetToFirstPage,
  });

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
      sort,
    ],
    queryFn: async () => {
      const response = await VenueService.getVenuesFlexible({
        page: currentPageIndex,
        limit: ITEMS_PER_PAGE,
        geographicAreaId: filterParams.geographicAreaId,
        filter: filterParams.filter,
        sort,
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
    resetOn: [currentPageIndex, filterParams, sort],
  });
  const rowMenu = useRowContextMenu<Venue>({
    enabled: canEdit(),
    selectedItems: bulk.selectedItems,
    onSelect: bulk.setSelectedItems,
    getId: (item) => item.id,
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

  const venueLabel = (venue: Venue) => (user?.role === 'PII_RESTRICTED' ? venue.address : venue.name);

  const updateCoordinates = async (venue: Venue, { latitude, longitude }: VenueCoordinates) => {
    await VenueService.updateVenue(venue.id, { latitude, longitude, version: venue.version });
    await queryClient.invalidateQueries({ queryKey: ['venues'] });
    queryClient.invalidateQueries({ queryKey: ['venue', venue.id] });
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

  const hasActiveFilters =
    // Without a date range the list is limited to today, so only all time shows everything
    propertyFilterQuery.tokens.length > 0 || dateRange?.type !== 'allTime';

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
      {locationError && (
        <Alert
          type="warning"
          dismissible
          onDismiss={() => setLocationError('')}
        >
          {locationError}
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
      
      <div {...rowMenu.areaProps}>
        <StickyHeaderTable
          onRowContextMenu={rowMenu.onRowContextMenu}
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
              includeDateRange={true}
              initialDateRange={dateRange}
              initialFilterTokens={propertyFilterQuery}
              onChange={handleFilterChange}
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
              header: <VenueLocationHeader canEdit={canEdit()} />,
              sortingField: 'location',
              width: 150, // room for the pencil and sorting icons in the header
              cell: (item) => (
                <VenueLocationCell
                  venue={item}
                  label={venueLabel(item)}
                  canEdit={canEdit()}
                  onSave={(coordinates) => updateCoordinates(item, coordinates)}
                  onBackgroundError={(err) =>
                    setLocationError(`Could not save the location of "${venueLabel(item)}": ${err instanceof Error ? err.message : 'unknown error'}`)
                  }
                />
              ),
            },
            {
              id: 'geographicArea',
              header: 'Geographic Area',
              sortingField: 'geographicArea',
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
                    <AreaPicker value={value} onChange={setValue} initialLabel={venue.geographicArea?.name} inTableCell />
                  ), { required: true })
                : undefined,
            },
            {
              id: 'venueType',
              header: 'Venue Type',
              sortingField: 'venueType',
              width: 180,
              minWidth: 180,
              cell: (item) => (
                <NoWrap>
                  <VenueTypeBadge venueType={item.venueType} />
                </NoWrap>
              ),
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
                    onItemClick={() => handleDelete(item)}
                    ariaLabel={`Edit ${displayName}`}
                  />);
              },
            },
          ]}
            items={venues}
          loading={isLoading}
          loadingText="Loading venues"
          {...sortingProps}
          empty={
            <Box textAlign="center" color="inherit">
              <b>No venues</b>
              <Box padding={{ bottom: 's' }} variant="p" color="inherit">
                {hasActiveFilters ? 'No venues match your filters.' : 'No venues to display.'}
              </Box>
              {canCreate() && !hasActiveFilters && (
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
                        contextMenu={rowMenu.menu}
                        noun={['venue', 'venues']}
                        onEdit={() => handleEdit(bulk.selectedItems[0])}
                        onMerge={() => setMergeItems(bulk.selectedItems)}
                        singleRecordActions={[
                          { id: 'move', text: 'Move to new venue', iconName: 'arrow-right', onClick: () => setMoveSource(bulk.selectedItems[0]) },
                        ]}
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
      </div>
      {moveSource && (
        <MoveVenueModal
          venue={{ id: moveSource.id, name: venueLabel(moveSource) }}
          visible
          onDismiss={() => setMoveSource(null)}
        />
      )}
      {mergeSource && (
        <MergeInitiationModal
          entityType="venue"
          currentEntityId={mergeSource.id}
          currentEntityName={mergeSource.name}
          initialDestinationId={mergeDestination?.id}
          isOpen
          onDismiss={() => setMergeItems([])}
          onConfirm={() => setMergeItems([])}
        />
      )}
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
