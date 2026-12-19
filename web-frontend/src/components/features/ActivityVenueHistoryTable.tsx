import React from "react";
import { Badge, Box, SpaceBetween, type TableProps } from "@cloudscape-design/components";
import { formatDate } from "../../utils/date.utils";
import {
  VenueHistoryTable,
  type VenueHistoryEditing,
  type VenueHistoryRecord,
} from "./VenueHistoryTable";

interface ActivityVenueHistoryTableProps<R extends VenueHistoryRecord> {
  venueHistory: R[];
  activityStartDate?: string; // For displaying null dates
  onEdit?: (record: R) => void;
  onDelete?: (record: R) => void;
  loading?: boolean;
  header?: React.ReactNode;
  variant?: TableProps.Variant;
  actionsDisabled?: boolean;
  /** Inline editing, for editors. */
  editing?: VenueHistoryEditing<R>;
  emptyTitle?: string;
  emptyText?: string;
}

/** The venues an activity has taken place at, on its view and edit pages. */
export function ActivityVenueHistoryTable<R extends VenueHistoryRecord>({
  venueHistory,
  activityStartDate,
  onEdit,
  onDelete,
  loading = false,
  header,
  variant,
  actionsDisabled,
  editing,
  emptyTitle = "No venue history",
  emptyText = "No venue history records found for this activity.",
}: ActivityVenueHistoryTableProps<R>) {
  const start = formatDate(activityStartDate);
  return (
    <VenueHistoryTable<R>
      records={venueHistory}
      header={header}
      loading={loading}
      loadingText="Loading venue history"
      variant={variant}
      editing={editing}
      onEdit={onEdit}
      onDelete={onDelete}
      actionsDisabled={actionsDisabled}
      actionsLabel="Venue history actions"
      // "Since Activity Start", the start date and the edit icon on one line
      effectiveFromWidth={320}
      undated={
        <SpaceBetween direction="horizontal" size="xs">
          <Badge key="since-start" color="blue">
            Since Activity Start
          </Badge>
          {start && (
            <Box key="start-date" variant="small" color="text-body-secondary">
              ({start})
            </Box>
          )}
        </SpaceBetween>
      }
      undatedHint={
        start
          ? `Leave empty for the activity start (${start})`
          : "Leave empty for the activity start"
      }
      duplicateUndated="Another venue already applies since the activity start"
      empty={
        <Box textAlign="center" color="inherit">
          <b>{emptyTitle}</b>
          <Box padding={{ bottom: "s" }} variant="p" color="inherit">
            {emptyText}
          </Box>
        </Box>
      }
    />
  );
}
