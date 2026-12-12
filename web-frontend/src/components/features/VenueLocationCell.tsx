import type { CSSProperties } from 'react';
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

/** Table cell showing whether a venue has a location, which opens a map to view or edit it. */
export function VenueLocationCell({ venue, label, canEdit, onSave, onBackgroundError }: VenueLocationCellProps) {
  const located = venue.latitude != null && venue.longitude != null;
  if (!located && !canEdit) {
    return <Icon name="status-negative" variant="error" ariaLabel="No location" />;
  }
  return (
    <VenueLocationPopover
      header={label}
      address={venue.address}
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
  );
}
