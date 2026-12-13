import type { CSSProperties } from 'react';
import Box from '@cloudscape-design/components/box';
import Icon from '@cloudscape-design/components/icon';
import type { Venue } from '../../types';
import { VenueLocationPopover, type VenueCoordinates } from './VenueLocationPopover';

const iconButtonStyle: CSSProperties = { background: 'none', border: 0, padding: 0, cursor: 'pointer', lineHeight: 0 };

interface VenueLocationCellProps {
  venue: Venue;
  /** What to call the venue, which depends on the user's role. */
  label: string;
  canEdit: boolean;
  onSave: (coordinates: VenueCoordinates) => Promise<void>;
  /** Called when a save fails after the popover was closed. */
  onBackgroundError: (error: unknown) => void;
}

/**
 * Header of the column of VenueLocationCells, centered like them. The cells are edited in a popover rather than inline,
 * so the table does not add its pencil icon to the header itself.
 */
export function VenueLocationHeader({ canEdit }: { canEdit: boolean }) {
  // Not a Box, which would replace the header's own font.
  return (
    <div style={{ textAlign: 'center' }}>
      Location
      {canEdit && (
        <span style={{ marginInlineStart: 4 }}>
          <Icon name="edit" ariaLabel="editable" />
        </span>
      )}
    </div>
  );
}

/** Table cell showing whether a venue has a location, which opens a map to view or edit it. */
export function VenueLocationCell({ venue, label, canEdit, onSave, onBackgroundError }: VenueLocationCellProps) {
  const located = venue.latitude != null && venue.longitude != null;
  if (!located && !canEdit) {
    return (
      <Box textAlign="center">
        <Icon name="status-negative" variant="error" ariaLabel="No location" />
      </Box>
    );
  }
  return (
    <Box textAlign="center">
      <VenueLocationPopover
        header={label}
        address={venue.address}
        geographicAreaId={venue.geographicAreaId}
        canEdit={canEdit}
        latitude={venue.latitude ?? null}
        longitude={venue.longitude ?? null}
        onSave={onSave}
        onBackgroundError={onBackgroundError}
      >
        <button
          type="button"
          aria-label={`${canEdit ? 'Edit' : 'Show'} location of ${label}`}
          aria-haspopup="dialog"
          title={located ? `${venue.latitude}, ${venue.longitude}` : 'No location. Click to set it.'}
          style={iconButtonStyle}
        >
          {located ? <Icon name="location-pin" variant="link" /> : <Icon name="status-negative" variant="error" />}
        </button>
      </VenueLocationPopover>
    </Box>
  );
}
