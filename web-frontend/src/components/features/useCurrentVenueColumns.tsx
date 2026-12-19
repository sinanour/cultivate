import { useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Box from "@cloudscape-design/components/box";
import Link from "@cloudscape-design/components/link";
import type { TableProps } from "@cloudscape-design/components/table";
import type { Venue } from "../../types";
import { useAuth } from "../../hooks/useAuth";
import { useGlobalGeographicFilter } from "../../hooks/useGlobalGeographicFilter";
import { useNotification } from "../../hooks/useNotification";
import {
  BulkEditService,
  type VenueBulkChanges,
} from "../../services/api/bulk-edit.service";
import { VenueService } from "../../services/api/venue.service";
import { VENUE_TYPE_OPTIONS } from "../bulk-edit/bulkEditFields";
import { toFilterOptions, type ColumnFilter } from "../../utils/column-filters";
import { CellLink } from "../bulk-edit/CellLink";
import {
  customEdit,
  optionalText,
  selectEdit,
  textEdit,
  textValue,
} from "../bulk-edit/inlineEditors";
import { AreaPicker, VenuePicker } from "../bulk-edit/pickers";
import { errorMessage } from "../bulk-edit/useBulkEdit";
import { VenueDisplay } from "../common/VenueDisplay";
import { VenueLocationCell, VenueLocationHeader } from "./VenueLocationCell";
import { VenueTypeBadge } from "./VenueTypeBadge";
import { NoWrap } from "../common/NoWrap";

interface HasCurrentVenue {
  id: string;
  currentVenue?: Venue | null;
}

/** The lists whose rows carry a current venue, by the first element of their query keys. */
const LISTS_WITH_VENUES = ["activities", "participants"];

/** Other queries whose results include venues or venue history, by the first element of their keys. */
const VENUE_DETAILS = new Set<unknown>([
  "venues",
  "venue",
  "venueActivities",
  "venueParticipants",
  "activity-venues",
  "activityVenues",
  "participantAddressHistory",
]);

const toVenueChanges: Record<
  string,
  (value: unknown) => VenueBulkChanges | undefined
> = {
  venueAddress: (value) => ({ address: textValue(value) }),
  venueGeographicArea: (value) =>
    value ? { geographicAreaId: String(value) } : undefined,
  venueType: (value) => ({
    venueType: optionalText(value) as VenueBulkChanges["venueType"],
  }),
};

/**
 * Filters for the columns of the venue an activity takes place at, or a participant lives at, right now. All of them
 * are blank for rows without one. The location is left out: its coordinates are of no use to filter by.
 */
export function currentVenueFilterColumns(headers: { name: string; address: string }): ColumnFilter[] {
  return [
    { key: "venueName", field: "venueName", label: headers.name, kind: "text", canBeBlank: true },
    { key: "venueAddress", field: "venueAddress", label: headers.address, kind: "text", canBeBlank: true },
    {
      key: "venueGeographicArea",
      field: "venueGeographicArea",
      label: "Geographic Area",
      kind: "text",
      canBeBlank: true,
    },
    {
      key: "venueType",
      field: "venueType",
      label: "Venue Type",
      kind: "enum",
      options: toFilterOptions(VENUE_TYPE_OPTIONS),
      canBeBlank: true,
    },
  ];
}

/**
 * Table columns for the venue an activity takes place at, or a participant lives at, right now.
 *
 * The name column looks up another venue for the row, or a first one; the list saves that itself, as a change to its
 * own record under the column ID `venueName`. The other columns edit the venue, so the change shows on every row that
 * shares it, and are only editable once the row has one.
 */
export function useCurrentVenueColumns<T extends HasCurrentVenue>({
  canEdit,
  missingReason,
  nameHeader = "Venue Name",
  addressHeader = "Venue Address",
}: {
  canEdit: boolean;
  /** Why the other venue cells of a row without a current venue cannot be edited. */
  missingReason: string;
  nameHeader?: string;
  addressHeader?: string;
}) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { selectedGeographicAreaId } = useGlobalGeographicFilter();
  const { showNotification } = useNotification();
  const role = user?.role || "READ_ONLY";

  const invalidateDetails = useCallback(
    () =>
      void queryClient.invalidateQueries({
        predicate: ({ queryKey }) => VENUE_DETAILS.has(queryKey[0]),
      }),
    [queryClient],
  );

  /** Show a saved venue at once on every row that has it, then refetch in the background. */
  const mergeVenue = useCallback(
    (saved: Venue) => {
      const merge = (row: HasCurrentVenue) =>
        row.currentVenue?.id === saved.id
          ? { ...row, currentVenue: { ...row.currentVenue, ...saved } }
          : row;
      for (const list of LISTS_WITH_VENUES) {
        queryClient.setQueriesData<{ data: HasCurrentVenue[] }>(
          { queryKey: [list] },
          (old) =>
            old && Array.isArray(old.data)
              ? { ...old, data: old.data.map(merge) }
              : old,
        );
        void queryClient.invalidateQueries({ queryKey: [list] });
      }
      invalidateDetails();
    },
    [invalidateDetails, queryClient],
  );

  /** Wraps the table's own submitEdit, saving edits of the venue itself and passing on all others. */
  const withVenueEdits = useCallback(
    (
      submitOther: TableProps.SubmitEditFunction<T>,
    ): TableProps.SubmitEditFunction<T> =>
      async (item, column, value) => {
        const toChanges = column.id ? toVenueChanges[column.id] : undefined;
        if (!toChanges) {
          await submitOther(item, column, value);
          if (column.id === "venueName" && value !== undefined)
            invalidateDetails();
          return;
        }
        const venue = item.currentVenue;
        const changes = value === undefined ? undefined : toChanges(value);
        if (!venue || !changes) return;
        try {
          const { items } = await BulkEditService.update<"venues", Venue>(
            "venues",
            [venue.id],
            changes,
            {
              versions: { [venue.id]: venue.version },
              geographicAreaId: selectedGeographicAreaId,
            },
          );
          mergeVenue(items[0]);
        } catch (error) {
          showNotification("error", errorMessage(error), "Not saved");
          throw error; // keeps the cell open so the value is not lost
        }
      },
    [invalidateDetails, mergeVenue, selectedGeographicAreaId, showNotification],
  );

  const columns = useMemo(() => {
    const editable = (
      config: TableProps.EditConfig<T>,
    ): TableProps.EditConfig<T> | undefined =>
      canEdit
        ? {
            ...config,
            disabledReason: (item) =>
              item.currentVenue ? undefined : missingReason,
          }
        : undefined;

    const definitions: TableProps.ColumnDefinition<T>[] = [
      {
        id: "venueName",
        header: nameHeader,
        sortingField: "venueName",
        width: 240,
        minWidth: 240, // room for the venue lookup
        cell: ({ currentVenue }) =>
          currentVenue ? (
            <CellLink>
              <Link href={`/venues/${currentVenue.id}`}>
                <VenueDisplay venue={currentVenue} currentUserRole={role} />
              </Link>
            </CellLink>
          ) : (
            "-"
          ),
        editConfig: canEdit
          ? customEdit<T>(
              nameHeader,
              (i) => i.currentVenue?.id,
              (value, setValue, item) => (
                <VenuePicker
                  value={value}
                  onChange={setValue}
                  initialLabel={item.currentVenue?.name}
                  inTableCell
                />
              ),
              { required: true },
            )
          : undefined,
      },
      {
        id: "venueAddress",
        header: addressHeader,
        sortingField: "venueAddress",
        width: 260,
        cell: ({ currentVenue }) => currentVenue?.address ?? "-",
        editConfig: editable(
          textEdit<T>(addressHeader, (i) => i.currentVenue?.address, {
            required: true,
            maxLength: 500,
          }),
        ),
      },
      {
        id: "venueLocation",
        header: <VenueLocationHeader canEdit={canEdit} />,
        sortingField: "venueLocation",
        width: 150, // room for the pencil and sorting icons in the header
        cell: ({ currentVenue: venue }) => {
          if (!venue) return <Box textAlign="center">-</Box>;
          const label = role === "PII_RESTRICTED" ? venue.address : venue.name;
          return (
            <VenueLocationCell
              venue={venue}
              label={label}
              canEdit={canEdit}
              onSave={async ({ latitude, longitude }) =>
                mergeVenue(
                  await VenueService.updateVenue(venue.id, {
                    latitude,
                    longitude,
                    version: venue.version,
                  }),
                )
              }
              onBackgroundError={(error) =>
                showNotification(
                  "error",
                  errorMessage(error),
                  `Could not save the location of "${label}"`,
                )
              }
            />
          );
        },
      },
      {
        id: "venueGeographicArea",
        header: "Geographic Area",
        sortingField: "venueGeographicArea",
        width: 240,
        minWidth: 240, // room for the area picker
        cell: ({ currentVenue }) =>
          currentVenue?.geographicArea ? (
            <CellLink>
              <Link
                href={`/geographic-areas/${currentVenue.geographicArea.id}`}
              >
                {currentVenue.geographicArea.name}
              </Link>
            </CellLink>
          ) : (
            "-"
          ),
        editConfig: editable(
          customEdit<T>(
            "Geographic area",
            (i) => i.currentVenue?.geographicAreaId,
            (value, setValue, item) => (
              <AreaPicker
                value={value}
                onChange={setValue}
                initialLabel={item.currentVenue?.geographicArea?.name}
                inTableCell
              />
            ),
            { required: true },
          ),
        ),
      },
      {
        id: "venueType",
        header: "Venue Type",
        sortingField: "venueType",
        width: 180,
        minWidth: 180,
        cell: ({ currentVenue }) =>
          currentVenue ? (
            <NoWrap>
              <VenueTypeBadge venueType={currentVenue.venueType} />
            </NoWrap>
          ) : (
            "-"
          ),
        editConfig: editable(
          selectEdit<T>(
            "Venue type",
            [...VENUE_TYPE_OPTIONS, { value: "", label: "Not set" }],
            (i) => i.currentVenue?.venueType,
          ),
        ),
      },
    ];
    return definitions;
  }, [
    addressHeader,
    canEdit,
    mergeVenue,
    missingReason,
    nameHeader,
    role,
    showNotification,
  ]);

  return { columns, withVenueEdits };
}
