import type { CSSProperties } from 'react';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import Icon from '@cloudscape-design/components/icon';
import * as awsui from '@cloudscape-design/design-tokens';
import type { Venue } from '../../types';
import { VenueLocationPopover, type VenueCoordinates } from './VenueLocationPopover';
import './VenueLocationCell.css';

/** CloudScape's own values, for the hover treatment and focus ring in VenueLocationCell.css */
const cellStyle = {
  '--location-hover-background': awsui.colorBackgroundDropdownItemHover,
  '--location-hover-border-color': awsui.colorBorderDropdownItemHover,
  '--location-focus-ring-color': awsui.colorBorderItemFocused,
  '--location-focus-ring-radius': awsui.borderRadiusControlDefaultFocusRing,
} as CSSProperties;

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
    <div className="cultivate-location-cell" style={{ textAlign: 'center', ...cellStyle }}>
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
        {/* A CloudScape button, because the table's arrow key navigation skips native ones. */}
        <Button
          variant="inline-icon"
          formAction="none"
          ariaLabel={`${canEdit ? 'Edit' : 'Show'} location of ${label}`}
          ariaHaspopup="dialog"
          iconSvg={
            // Not iconName, which would lose the icon's color. The tooltip takes precedence over the button's own.
            <span
              className={`cultivate-location-cell-target${located ? ' cultivate-location-cell-pin' : ''}`}
              title={located ? `${venue.latitude}, ${venue.longitude}` : 'No location. Click to set it.'}
            >
              {located ? (
                <Icon name="location-pin" variant="link" size="medium" />
              ) : (
                <Icon name="status-negative" variant="error" size="medium" />
              )}
            </span>
          }
        />
      </VenueLocationPopover>
      {canEdit && (
        <span className="cultivate-location-cell-pencil" aria-hidden="true">
          <Icon name="edit" variant="link" />
        </span>
      )}
    </div>
  );
}
