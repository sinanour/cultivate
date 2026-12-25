import React from 'react';
import { Box, type TableProps } from '@cloudscape-design/components';
import { Badge } from '../common/Badge';
import type { ParticipantAddressHistory } from '../../types';
import { VenueHistoryTable, type VenueHistoryEditing } from './VenueHistoryTable';
import { NoWrap } from '../common/NoWrap';

interface AddressHistoryTableProps {
  addressHistory: ParticipantAddressHistory[];
  onEdit?: (record: ParticipantAddressHistory) => void;
  onDelete?: (record: ParticipantAddressHistory) => void;
  loading?: boolean;
  header?: React.ReactNode;
  variant?: TableProps.Variant;
  actionsDisabled?: boolean;
  /** Inline editing, for editors. */
  editing?: VenueHistoryEditing<ParticipantAddressHistory>;
  emptyText?: string;
}

/** The venues a participant has lived at, on their view and edit pages. */
export const AddressHistoryTable: React.FC<AddressHistoryTableProps> = ({
  addressHistory,
  onEdit,
  onDelete,
  loading = false,
  header,
  variant,
  actionsDisabled,
  editing,
  emptyText = 'No address history records found for this participant.',
}) => (
  <VenueHistoryTable<ParticipantAddressHistory>
    records={addressHistory}
    header={header}
    loading={loading}
    loadingText="Loading address history"
    variant={variant}
    editing={editing}
    onEdit={onEdit}
    onDelete={onDelete}
    actionsDisabled={actionsDisabled}
    actionsLabel="Edit address history"
    undated={
      <NoWrap>
        <Badge color="blue">Initial Address</Badge>
      </NoWrap>
    }
    undatedHint="Leave empty for the initial address"
    duplicateUndated="Another record is already the initial address"
    empty={
      <Box textAlign="center" color="inherit">
        <b>No address history</b>
        <Box padding={{ bottom: 's' }} variant="p" color="inherit">
          {emptyText}
        </Box>
      </Box>
    }
  />
);
