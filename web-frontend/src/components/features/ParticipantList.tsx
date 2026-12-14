import React, { useState, useMemo, useCallback, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import Box from "@cloudscape-design/components/box";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Button from "@cloudscape-design/components/button";
import Header from "@cloudscape-design/components/header";
import Link from "@cloudscape-design/components/link";
import Pagination from "@cloudscape-design/components/pagination";
import Alert from "@cloudscape-design/components/alert";
import ButtonDropdown from "@cloudscape-design/components/button-dropdown";
import type { PropertyFilterProps } from "@cloudscape-design/components/property-filter";
import type { Participant } from "../../types";
import { ParticipantService } from "../../services/api/participant.service";
import { PopulationService } from "../../services/api/population.service";
import { usePermissions } from "../../hooks/usePermissions";
import { useAuth } from "../../hooks/useAuth";
import { useGlobalGeographicFilter } from "../../hooks/useGlobalGeographicFilter";
import { useListSorting } from "../../hooks/useListSorting";
import {
  FilterGroupingPanel,
  type FilterGroupingState,
  type FilterProperty,
} from "../common/FilterGroupingPanel";
import { ResponsiveButton } from "../common/ResponsiveButton";
import { ParticipantDisplay } from "../common/ParticipantDisplay";
import { PullToRefreshWrapper } from "../common/PullToRefreshWrapper";
import { StickyHeaderTable } from "../common/StickyHeaderTable";
import { renderPopulationBadges } from "../../utils/population-badge.utils";
import {
  invalidatePageCaches,
  getListPageQueryKeys,
} from "../../utils/cache-invalidation.utils";
import { ConfirmationDialog } from "../common/ConfirmationDialog";
import { pluralize, useBulkEdit } from "../bulk-edit/useBulkEdit";
import { useCurrentVenueColumns } from "./useCurrentVenueColumns";
import { CellLink } from "../bulk-edit/CellLink";
import { BulkActions } from "../bulk-edit/BulkActions";
import { BulkEditModal } from "../bulk-edit/BulkEditModal";
import { MergeInitiationModal } from "../merge/MergeInitiationModal";
import { PopulationPicker } from "../bulk-edit/pickers";
import { participantBulkFields } from "../bulk-edit/bulkEditFields";
import {
  dateEdit,
  multiEdit,
  optionalText,
  textEdit,
  textValue,
  toDay,
} from "../bulk-edit/inlineEditors";
import {
  dateOfBirthError,
  dateOfDeathError,
} from "../../utils/age-cohort.utils";

const ITEMS_PER_PAGE = 100;

export function ParticipantList() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { canCreate, canEdit } = usePermissions();
  const { user } = useAuth();
  const { selectedGeographicAreaId } = useGlobalGeographicFilter();
  const [deleteError, setDeleteError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<Participant | null>(null);
  const [currentPageIndex, setCurrentPageIndex] = useState(1);
  const [isExporting, setIsExporting] = useState(false);
  const [csvError, setCsvError] = useState("");
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  // The record to merge, and the one to merge it into if two were selected.
  const [[mergeSource, mergeDestination], setMergeItems] = useState<Participant[]>([]);

  // Separate state variables for date range and property filters
  const [dateRange, setDateRange] =
    useState<FilterGroupingState["dateRange"]>(null);
  const [propertyFilterQuery, setPropertyFilterQuery] =
    useState<PropertyFilterProps.Query>({
      tokens: [],
      operation: "and",
    });

  // Bidirectional cache: label ↔ UUID (for converting labels to UUIDs for API calls)
  const [labelToUuid, setLabelToUuid] = useState<Map<string, string>>(
    new Map(),
  );

  const [filtersReady, setFiltersReady] = useState(false); // Track if initial filters are resolved

  // Helper to add to cache (label -> UUID mapping)
  const addToCache = (uuid: string, label: string) => {
    setLabelToUuid((prev) => new Map(prev).set(label, uuid));
  };

  // Extract individual values from consolidated tokens
  const extractValuesFromToken = (
    token: PropertyFilterProps.Token,
  ): string[] => {
    if (!token.value) return [];
    return token.value
      .split(",")
      .map((v: string) => v.trim())
      .filter((v: string) => v.length > 0);
  };

  // Filter properties configuration with loadItems callbacks
  const filterProperties: FilterProperty[] = useMemo(
    () => [
      {
        key: "name",
        propertyLabel: "Name",
        groupValuesLabel: "Name values",
        operators: ["="], // Use equals operator for consistency
        loadItems: async (filterText: string) => {
          // Load sample values even with empty filter text
          const response = await ParticipantService.getParticipantsFlexible({
            page: 1,
            limit: 20,
            geographicAreaId: selectedGeographicAreaId,
            filter: filterText ? { name: filterText } : undefined,
            fields: ["id", "name"],
          });

          return response.data.map((p: any) => ({
            propertyKey: "name",
            value: p.name,
            label: p.name,
          }));
        },
      },
      {
        key: "email",
        propertyLabel: "Email",
        groupValuesLabel: "Email values",
        operators: ["="], // Use equals operator for consistency
        loadItems: async (filterText: string) => {
          // Load sample values even with empty filter text
          const response = await ParticipantService.getParticipantsFlexible({
            page: 1,
            limit: 20,
            geographicAreaId: selectedGeographicAreaId,
            filter: filterText ? { email: filterText } : undefined,
            fields: ["id", "email"],
          });

          return response.data
            .filter((p: any) => p.email)
            .map((p: any) => ({
              propertyKey: "email",
              value: p.email!,
              label: p.email!,
            }));
        },
      },
      {
        key: "ageCohort",
        propertyLabel: "Age Cohort",
        groupValuesLabel: "Age Cohort values",
        operators: ["="],
        loadItems: async () => {
          // Predefined list - no async loading needed
          return [
            { propertyKey: "ageCohort", value: "Child", label: "Child" },
            {
              propertyKey: "ageCohort",
              value: "Junior Youth",
              label: "Junior Youth",
            },
            { propertyKey: "ageCohort", value: "Youth", label: "Youth" },
            {
              propertyKey: "ageCohort",
              value: "Young Adult",
              label: "Young Adult",
            },
            { propertyKey: "ageCohort", value: "Adult", label: "Adult" },
            { propertyKey: "ageCohort", value: "Unknown", label: "Unknown" },
            { propertyKey: "ageCohort", value: "Deceased", label: "Deceased" },
          ];
        },
      },
      {
        key: "population",
        propertyLabel: "Population",
        groupValuesLabel: "Population values",
        operators: ["="],
        loadItems: async (filterText: string) => {
          const populations = await PopulationService.getPopulations();
          const filtered = populations.filter(
            (pop: any) =>
              !filterText ||
              pop.name.toLowerCase().includes(filterText.toLowerCase()),
          );

          // Cache both directions: UUID -> label and label -> UUID
          filtered.forEach((pop: any) => addToCache(pop.id, pop.name));

          return filtered.map((pop: any) => ({
            propertyKey: "population",
            value: pop.name, // Store label as value for display in tokens
            label: pop.name, // Display label in dropdown
          }));
        },
      },
      {
        key: "role",
        propertyLabel: "Role",
        groupValuesLabel: "Role values",
        operators: ["="],
        loadItems: async (filterText: string) => {
          const { ParticipantRoleService } =
            await import("../../services/api/participant-role.service");
          const roles = await ParticipantRoleService.searchRoles(filterText);

          // Cache both directions: UUID -> label and label -> UUID
          roles.forEach((role: any) => addToCache(role.id, role.name));

          return roles.map((role: any) => ({
            propertyKey: "role",
            value: role.name, // Store label as value for display in tokens
            label: role.name, // Display label in dropdown
          }));
        },
      },
    ],
    [selectedGeographicAreaId],
  );

  // Pre-populate cache when filter tokens are restored from URL
  useEffect(() => {
    const populateCache = async () => {
      // Get all population tokens
      const populationTokens = propertyFilterQuery.tokens.filter(
        (t) => t.propertyKey === "population",
      );

      // Get all role tokens
      const roleTokens = propertyFilterQuery.tokens.filter(
        (t) => t.propertyKey === "role",
      );

      if (populationTokens.length === 0 && roleTokens.length === 0) {
        return;
      }

      try {
        // Fetch all populations to populate the cache
        if (populationTokens.length > 0) {
          const populations = await PopulationService.getPopulations();
          populations.forEach((pop: any) => addToCache(pop.id, pop.name));
        }

        // Fetch all roles to populate the cache
        if (roleTokens.length > 0) {
          const { ParticipantRoleService } =
            await import("../../services/api/participant-role.service");
          const roles = await ParticipantRoleService.getRoles();
          roles.forEach((role: any) => addToCache(role.id, role.name));
        }
      } catch (error) {
        console.error("Error pre-populating cache:", error);
      }
    };

    populateCache();
  }, []); // Only run once on mount

  // Handler for FilterGroupingPanel updates (called when "Update" button clicked)
  const handleFilterUpdate = (state: FilterGroupingState) => {
    setDateRange(state.dateRange);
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
      .filter((t) => t.propertyKey === "name" && t.operator === "=")
      .flatMap((t) => extractValuesFromToken(t));

    const emailLabels = propertyFilterQuery.tokens
      .filter((t) => t.propertyKey === "email" && t.operator === "=")
      .flatMap((t) => extractValuesFromToken(t));

    // Add name filter if present
    if (nameLabels.length > 0) {
      params.filter.name = nameLabels[0];
    }

    // Add email filter if present
    if (emailLabels.length > 0) {
      params.filter.email = emailLabels[0];
    }

    // Extract age cohort filter
    const ageCohortLabels = propertyFilterQuery.tokens
      .filter((t) => t.propertyKey === "ageCohort" && t.operator === "=")
      .flatMap((t) => extractValuesFromToken(t));
    if (ageCohortLabels.length > 0) {
      params.filter.ageCohorts = ageCohortLabels.join(",");
    }

    const populationLabels = propertyFilterQuery.tokens
      .filter((t) => t.propertyKey === "population" && t.operator === "=")
      .flatMap((t) => extractValuesFromToken(t));
    // Convert labels to UUIDs for API call
    const populationIds = populationLabels
      .map((label) => labelToUuid.get(label))
      .filter(Boolean) as string[];
    if (populationIds.length > 0) {
      params.filter!.populationIds = populationIds.join(",");
    }

    // Extract role filter
    const roleLabels = propertyFilterQuery.tokens
      .filter((t) => t.propertyKey === "role" && t.operator === "=")
      .flatMap((t) => extractValuesFromToken(t));
    // Convert labels to UUIDs for API call
    const roleIds = roleLabels
      .map((label) => labelToUuid.get(label))
      .filter(Boolean) as string[];
    if (roleIds.length > 0) {
      params.filter!.roleIds = roleIds.join(",");
    }

    // Activity date range from FilterGroupingPanel's built-in DateRangePicker
    if (
      dateRange?.type === "absolute" &&
      dateRange.startDate &&
      dateRange.endDate
    ) {
      // Absolute date range
      params.filter!.activityStartDate = dateRange.startDate;
      params.filter!.activityEndDate = dateRange.endDate;
    } else if (
      dateRange?.type === "relative" &&
      dateRange.amount &&
      dateRange.unit
    ) {
      // Relative date range - calculate absolute dates
      const now = new Date();
      const startDate = new Date(now);

      switch (dateRange.unit) {
        case "day":
          startDate.setDate(now.getDate() - dateRange.amount);
          break;
        case "week":
          startDate.setDate(now.getDate() - dateRange.amount * 7);
          break;
        case "month":
          startDate.setMonth(now.getMonth() - dateRange.amount);
          break;
        case "year":
          startDate.setFullYear(now.getFullYear() - dateRange.amount);
          break;
      }

      // Format as YYYY-MM-DD
      params.filter!.activityStartDate = startDate.toISOString().split("T")[0];
      params.filter!.activityEndDate = now.toISOString().split("T")[0];
    }

    // Remove empty filter object if no filters
    if (Object.keys(params.filter).length === 0) {
      delete params.filter;
    }

    return params;
  }, [propertyFilterQuery, dateRange, selectedGeographicAreaId, labelToUuid]);

  const resetToFirstPage = useCallback(() => setCurrentPageIndex(1), []);
  const { sort, tableProps: sortingProps } = useListSorting<Participant>({
    defaultSort: { by: "name", order: "asc" },
    onChange: resetToFirstPage,
  });

  // Fetch participants using React Query with pagination
  const {
    data: participantsData,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: [
      "participants",
      currentPageIndex,
      ITEMS_PER_PAGE,
      filterParams,
      sort,
    ],
    queryFn: async () => {
      const response = await ParticipantService.getParticipantsFlexible({
        page: currentPageIndex,
        limit: ITEMS_PER_PAGE,
        ...filterParams,
        sort,
      });
      return response;
    },
    enabled: filtersReady, // Only fetch when filters are ready
    staleTime: 30000, // Cache for 30 seconds
    placeholderData: (previousData) => previousData, // Keep previous data while fetching
  });

  const participants = participantsData?.data || [];
  const totalCount = participantsData?.pagination.total || 0;
  const totalPages = participantsData?.pagination.totalPages || 0;

  const bulk = useBulkEdit<Participant, "participants">({
    entity: "participants",
    queryKey: "participants",
    resetOn: [currentPageIndex, filterParams, sort],
  });
  const submitEdit = bulk.submitEdit({
    venueName: (value) => (value ? { currentHomeVenueId: String(value) } : undefined),
    name: (value) => ({ name: textValue(value) }),
    email: (value) => ({ email: optionalText(value) }),
    phone: (value) => ({ phone: optionalText(value) }),
    // The age cohort is calculated from these dates, so editing it sets the one that decides it: the date of death of
    // deceased participants (clearing it makes them living again), and the date of birth of everyone else.
    ageCohort: (value, item) => ({
      [item.dateOfDeath ? "dateOfDeath" : "dateOfBirth"]:
        textValue(value) || null,
    }),
    populations: (value, item) => {
      const after = value as string[];
      const before = (item.populations ?? []).map((p) => p.id);
      const added = after.filter((id) => !before.includes(id));
      const removed = before.filter((id) => !after.includes(id));
      if (!added.length && !removed.length) return undefined;
      return {
        ...(added.length ? { addPopulationIds: added } : {}),
        ...(removed.length ? { removePopulationIds: removed } : {}),
      };
    },
  });

  const currentVenue = useCurrentVenueColumns<Participant>({
    canEdit: canEdit(),
    missingReason: "This participant has no home address. Choose one under Home first.",
    nameHeader: "Home",
    addressHeader: "Home Address",
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => ParticipantService.deleteParticipant(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["participants"] });
      setDeleteError("");
      setCurrentPageIndex(1); // Reset to page 1 after deletion
    },
    onError: (error: Error) => {
      setDeleteError(error.message || "Failed to remove participant.");
    },
  });

  const handleEdit = (participant: Participant) => {
    navigate(`/participants/${participant.id}/edit`);
  };

  const handleCreate = () => {
    navigate("/participants/new");
  };

  const handleDelete = async (participant: Participant) => {
    setConfirmDelete(participant);
  };

  const handleConfirmDelete = () => {
    if (confirmDelete) {
      deleteMutation.mutate(confirmDelete.id);
      setConfirmDelete(null);
    }
  };

  const handleExport = async () => {
    setIsExporting(true);
    setCsvError("");

    try {
      await ParticipantService.exportParticipants(selectedGeographicAreaId);
    } catch (error) {
      setCsvError(
        error instanceof Error
          ? error.message
          : "Failed to export participants",
      );
    } finally {
      setIsExporting(false);
    }
  };

  const hasActiveFilters =
    propertyFilterQuery.tokens.length > 0 || dateRange !== null;

  // Pull-to-refresh handler
  const handlePullToRefresh = useCallback(async () => {
    // Invalidate caches (but preserve auth tokens)
    await invalidatePageCaches(queryClient, {
      queryKeys: getListPageQueryKeys("participants"),
      clearLocalStorage: false, // Don't clear localStorage to preserve auth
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
          <Alert type="error" dismissible onDismiss={() => setDeleteError("")}>
            {deleteError}
          </Alert>
        )}
        {csvError && (
          <Alert type="error" dismissible onDismiss={() => setCsvError("")}>
            {csvError}
          </Alert>
        )}
        {error && (
          <Alert
            type="error"
            dismissible
            onDismiss={() => {}}
            action={
              <Button onClick={() => refetch()} iconName="refresh">
                Retry
              </Button>
            }
          >
            {error instanceof Error
              ? error.message
              : "Failed to load participants"}
          </Alert>
        )}

        <StickyHeaderTable
          resizableColumns
          wrapLines={false}
          trackBy="id"
          selectionType={canEdit() ? "multi" : undefined}
          selectedItems={bulk.selectedItems}
          onSelectionChange={({ detail }) =>
            bulk.setSelectedItems(detail.selectedItems)
          }
          submitEdit={canEdit() ? currentVenue.withVenueEdits(submitEdit) : undefined}
          ariaLabels={{
            resizerRoleDescription: "resize button",
            selectionGroupLabel: "Participant selection",
            allItemsSelectionLabel: () =>
              "Select all participants on this page",
            itemSelectionLabel: (_data, item) => `Select ${item.name}`,
          }}
          columnDefinitions={[
            {
              id: "name",
              header: "Name",
              width: 280,
              cell: (item) => (
                <CellLink>
                  <Link href={`/participants/${item.id}`}>
                    <ParticipantDisplay
                      participant={item}
                      currentUserRole={user?.role || "READ_ONLY"}
                    />
                  </Link>
                </CellLink>
              ),
              sortingField: "name",
              editConfig: canEdit()
                ? textEdit<Participant>("Name", (p) => p.name, {
                    required: true,
                    maxLength: 200,
                  })
                : undefined,
            },
            {
              id: "ageCohort",
              header: "Age Cohort",
              width: 160,
              cell: (item) => item.ageCohort || "Unknown",
              sortingField: "ageCohort",
              editConfig: canEdit()
                ? dateEdit<Participant>(
                    "Date of birth or death",
                    (p) => p.dateOfDeath || p.dateOfBirth,
                    {
                      constraintText: (p) =>
                        p.dateOfDeath ? "Date of Death" : "Date of Birth",
                      validate: (v, p) =>
                        p.dateOfDeath
                          ? dateOfDeathError(v, toDay(p.dateOfBirth))
                          : dateOfBirthError(v),
                    },
                  )
                : undefined,
            },
            {
              id: "populations",
              header: "Populations",
              sortingField: "populations",
              width: 240,
              minWidth: 240, // room for the population picker
              cell: (item) =>
                renderPopulationBadges(item.populations, false) ?? "-",
              editConfig: canEdit()
                ? multiEdit<Participant>(
                    "Populations",
                    (p) => (p.populations ?? []).map(({ id }) => id),
                    (value, setValue, participant) => (
                      <PopulationPicker
                        value={value}
                        onChange={setValue}
                        initialPopulations={participant.populations}
                        inTableCell
                      />
                    ),
                  )
                : undefined,
            },
            {
              id: "email",
              header: "Email",
              width: 240,
              cell: (item) =>
                item.email ? (
                  <CellLink>
                    <Link href={`mailto:${item.email}`} external>
                      {item.email}
                    </Link>
                  </CellLink>
                ) : (
                  "-"
                ),
              sortingField: "email",
              editConfig: canEdit()
                ? textEdit<Participant>("Email", (p) => p.email, {
                    validate: (v) =>
                      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
                        ? undefined
                        : "Enter a valid email address",
                  })
                : undefined,
            },
            {
              id: "phone",
              header: "Phone",
              sortingField: "phone",
              width: 180,
              cell: (item) =>
                item.phone ? (
                  <CellLink>
                    <Link href={`tel:${item.phone}`} external>
                      {item.phone}
                    </Link>
                  </CellLink>
                ) : (
                  "-"
                ),
              editConfig: canEdit()
                ? textEdit<Participant>("Phone", (p) => p.phone, {
                    maxLength: 20,
                  })
                : undefined,
            },
            ...currentVenue.columns,
            {
              id: "actions",
              header: "Actions",
              minWidth: 200,
              cell: (item) => {
                const displayName =
                  user?.role === "PII_RESTRICTED" ? item.id : item.name;
                return canEdit() ? (
                  <ButtonDropdown
                    variant="normal"
                    expandToViewport
                    mainAction={{
                      text: "Edit",
                      onClick: () => handleEdit(item),
                      iconName: "edit",
                    }}
                    items={[
                      { id: "remove", text: "Remove", iconName: "remove" },
                    ]}
                    onItemClick={() => handleDelete(item)}
                    ariaLabel={`Edit ${displayName}`}
                  />
                ) : null;
              },
            },
          ]}
          items={participants}
          loading={isLoading}
          loadingText="Loading participants"
          {...sortingProps}
          empty={
            <Box textAlign="center" color="inherit">
              <b>No participants</b>
              <Box padding={{ bottom: "s" }} variant="p" color="inherit">
                {hasActiveFilters
                  ? "No participants match your filters."
                  : "No participants to display."}
              </Box>
              {canCreate() && !hasActiveFilters && (
                <ResponsiveButton
                  onClick={handleCreate}
                  mobileIcon="add-plus"
                  mobileAriaLabel="Create new participant"
                >
                  Create participant
                </ResponsiveButton>
              )}
            </Box>
          }
          filter={
            <FilterGroupingPanel
              filterProperties={filterProperties}
              groupingMode="none"
              includeDateRange={true}
              initialDateRange={dateRange}
              initialFilterTokens={propertyFilterQuery}
              onUpdate={handleFilterUpdate}
              onInitialResolutionComplete={handleInitialResolutionComplete}
              isLoading={isLoading}
            />
          }
          header={
            <Header
              actions={
                <SpaceBetween direction="horizontal" size="xs">
                  {canEdit() && (
                    <React.Fragment key="edit-actions">
                      <BulkActions
                        count={bulk.selectedItems.length}
                        noun={["participant", "participants"]}
                        onEdit={() => handleEdit(bulk.selectedItems[0])}
                        onMerge={() => setMergeItems(bulk.selectedItems)}
                        onSetValues={() => setBulkEditOpen(true)}
                        onDelete={() => bulk.remove(bulk.selectedItems)}
                        deleteWarning="Their address history, population memberships and activity participation are removed with them."
                      />
                      <ResponsiveButton
                        iconName="upload"
                        onClick={() => navigate("/import?type=participants")}
                        mobileAriaLabel="Import participants"
                      >
                        Import
                      </ResponsiveButton>
                      <ResponsiveButton
                        iconName="download"
                        onClick={handleExport}
                        loading={isExporting}
                        disabled={isExporting}
                        mobileAriaLabel="Export participants to CSV"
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
                      mobileAriaLabel="Create new participant"
                    >
                      Create participant
                    </ResponsiveButton>
                  )}
                </SpaceBetween>
              }
            >
              Participants{" "}
              {totalCount > 0 && `(${totalCount.toLocaleString()})`}
            </Header>
          }
          pagination={
            <Pagination
              currentPageIndex={currentPageIndex}
              pagesCount={totalPages}
              onChange={({ detail }) =>
                setCurrentPageIndex(detail.currentPageIndex)
              }
              ariaLabels={{
                nextPageLabel: "Next page",
                previousPageLabel: "Previous page",
                pageLabel: (pageNumber) => `Page ${pageNumber}`,
              }}
            />
          }
        />
        {mergeSource && (
          <MergeInitiationModal
            entityType="participant"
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
          subject={pluralize(
            bulk.selectedItems.length,
            "participant",
            "participants",
          )}
          fields={participantBulkFields()}
          onDismiss={() => setBulkEditOpen(false)}
          onApply={async (changes) => {
            await bulk.update(bulk.selectedItems, changes);
            setBulkEditOpen(false);
          }}
        />
        <ConfirmationDialog
          visible={confirmDelete !== null}
          title="Remove Participant"
          message={`Are you sure you want to remove "${confirmDelete ? (user?.role === "PII_RESTRICTED" ? confirmDelete.id : confirmDelete.name) : ""}"?`}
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
