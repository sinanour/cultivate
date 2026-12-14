import { useEffect, useRef, useState, type ReactNode } from 'react';
import Alert from '@cloudscape-design/components/alert';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import ColumnLayout from '@cloudscape-design/components/column-layout';
import FormField from '@cloudscape-design/components/form-field';
import Input from '@cloudscape-design/components/input';
import Popover, { type PopoverProps } from '@cloudscape-design/components/popover';
import RadioGroup from '@cloudscape-design/components/radio-group';
import SpaceBetween from '@cloudscape-design/components/space-between';
import type { GeocodingResult } from '../../types';
import { GeocodingService } from '../../services/geocoding.service';
import { GoogleMapsButton } from '../common/GoogleMapsButton';
import { VenueDetailMapPreview } from './VenueDetailMapPreview';
import { VenueFormMapView } from './VenueFormMapView';

export interface VenueCoordinates {
  latitude: number | null;
  longitude: number | null;
}

interface VenueLocationPopoverProps extends VenueCoordinates {
  header: string;
  /** Shown as a subtitle, unless it is already the header. */
  address: string;
  geographicAreaId: string;
  canEdit: boolean;
  /** Saves the new location. A rejection keeps the popover open and shows the error in it. */
  onSave: (coordinates: VenueCoordinates) => Promise<void>;
  /** Called instead when the save fails after the popover was closed. */
  onBackgroundError: (error: unknown) => void;
  /** The trigger button. */
  children: ReactNode;
}

/** Shows a venue's location on a map and, for editors, lets them set, move or clear it. */
export function VenueLocationPopover({
  header,
  address,
  geographicAreaId,
  canEdit,
  latitude,
  longitude,
  onSave,
  onBackgroundError,
  children,
}: VenueLocationPopoverProps) {
  const popoverRef = useRef<PopoverProps.Ref>(null);
  // The API serializes decimals as strings.
  const coordinates = {
    latitude: latitude === null ? null : Number(latitude),
    longitude: longitude === null ? null : Number(longitude),
  };

  return (
    <Popover
      ref={popoverRef}
      triggerType="custom"
      size="large"
      fixedWidth
      renderWithPortal // keeps the table from clipping the map
      header={header}
      dismissAriaLabel="Close map"
      content={
        <SpaceBetween size="s">
          {/* The popover only takes a string as its header, so the subtitle leads the content. */}
          {address && address !== header && (
            <Box variant="small" color="text-body-secondary">
              {address}
            </Box>
          )}
          {canEdit ? (
            <LocationEditor
              {...coordinates}
              address={address}
              geographicAreaId={geographicAreaId}
              onSave={onSave}
              onBackgroundError={onBackgroundError}
              onClose={() => popoverRef.current?.focus()}
            />
          ) : (
            <SpaceBetween size="s">
              {coordinates.latitude !== null && coordinates.longitude !== null && (
                <VenueDetailMapPreview latitude={coordinates.latitude} longitude={coordinates.longitude} />
              )}
              <ColumnLayout columns={2}>
                <div>
                  <Box variant="awsui-key-label">Latitude</Box>
                  {coordinates.latitude ?? '-'}
                </div>
                <div>
                  <Box variant="awsui-key-label">Longitude</Box>
                  {coordinates.longitude ?? '-'}
                </div>
              </ColumnLayout>
            </SpaceBetween>
          )}
        </SpaceBetween>
      }
    >
      {children}
    </Popover>
  );
}

/** The number typed into a coordinate field: null if it is blank, NaN if it is out of range. */
function parseCoordinate(value: string, limit: number): number | null {
  if (value.trim() === '') return null;
  const number = Number(value);
  return Math.abs(number) <= limit ? number : NaN;
}

function coordinateError(value: number | null, other: number | null, limit: number): string {
  if (Number.isNaN(value)) return `Must be between -${limit} and ${limit}`;
  if (value === null && other !== null) return 'Fill in both coordinates, or clear both';
  return '';
}

// Six decimals is about 10 cm, finer than a pin can be placed.
const formatCoordinate = (value: number | null) => (value === null ? '' : String(Number(value.toFixed(6))));

interface LocationEditorProps extends VenueCoordinates {
  address: string;
  geographicAreaId: string;
  onSave: VenueLocationPopoverProps['onSave'];
  onBackgroundError: VenueLocationPopoverProps['onBackgroundError'];
  onClose: () => void;
}

// Mounted only while the popover is open, so unsaved changes are dropped on close.
function LocationEditor({
  address,
  geographicAreaId,
  latitude,
  longitude,
  onSave,
  onBackgroundError,
  onClose,
}: LocationEditorProps) {
  const [latitudeText, setLatitudeText] = useState(latitude === null ? '' : String(latitude));
  const [longitudeText, setLongitudeText] = useState(longitude === null ? '' : String(longitude));
  const [geocoding, setGeocoding] = useState(false);
  const [matches, setMatches] = useState<GeocodingResult[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const busy = saving || geocoding;
  const newLatitude = parseCoordinate(latitudeText, 90);
  const newLongitude = parseCoordinate(longitudeText, 180);
  const latitudeError = coordinateError(newLatitude, newLongitude, 90);
  const longitudeError = coordinateError(newLongitude, newLatitude, 180);
  const valid = !latitudeError && !longitudeError;
  const changed = newLatitude !== latitude || newLongitude !== longitude;
  const hasPin = valid && newLatitude !== null;

  const moveTo = (lat: number, lng: number) => {
    setLatitudeText(formatCoordinate(lat));
    setLongitudeText(formatCoordinate(lng));
  };

  const handleGeocode = async () => {
    setGeocoding(true);
    setMatches([]);
    setError('');
    try {
      const results = await GeocodingService.geocodeAddress(address, geographicAreaId);
      if (results.length === 0) {
        setError('The address could not be geocoded. Check the address, or set the location yourself.');
      } else if (results.length === 1) {
        moveTo(results[0].latitude, results[0].longitude);
      } else {
        setMatches(results);
      }
    } catch (err) {
      console.error('Geocoding error:', err);
      setError('Geocoding failed. Try again later, or set the location yourself.');
    } finally {
      setGeocoding(false);
    }
  };

  const handleUpdate = async () => {
    if (!valid || busy) return;
    setSaving(true);
    setError('');
    try {
      await onSave({ latitude: newLatitude, longitude: newLongitude });
      if (mounted.current) onClose();
    } catch (err) {
      if (mounted.current) {
        setError(`Could not save the location: ${err instanceof Error ? err.message : 'unknown error'}`);
        setSaving(false);
      } else {
        onBackgroundError(err);
      }
    }
  };

  const selectedMatch = matches.findIndex(
    (match) =>
      formatCoordinate(match.latitude) === latitudeText && formatCoordinate(match.longitude) === longitudeText,
  );

  return (
    <SpaceBetween size="s">
      <VenueFormMapView
        latitude={hasPin ? newLatitude : null}
        longitude={hasPin ? newLongitude : null}
        onCoordinatesChange={(lat, lng) => {
          if (!busy) moveTo(lat, lng);
        }}
        showHeader={false}
        height="min(400px, 40vh)"
      />
      <Box variant="small" color="text-body-secondary">
        {hasPin
          ? 'Drag the pin, right-click the map, or enter coordinates to move the location.'
          : 'Geocode the address, right-click the map, or enter coordinates to set the location.'}
      </Box>
      {/* The same columns as the coordinates, so that the buttons line up with the fields. */}
      <ColumnLayout columns={2}>
        <Button iconName="search" onClick={handleGeocode} loading={geocoding} disabled={saving || !address?.trim()}>
          Geocode Address
        </Button>
        <GoogleMapsButton address={address} />
      </ColumnLayout>
      {matches.length > 0 && (
        <FormField label="Several places match the address">
          <RadioGroup
            value={selectedMatch === -1 ? null : String(selectedMatch)}
            onChange={({ detail }) => {
              const match = matches[Number(detail.value)];
              moveTo(match.latitude, match.longitude);
            }}
            items={matches.map((match, index) => ({
              value: String(index),
              label: match.displayName,
              disabled: saving,
            }))}
          />
        </FormField>
      )}
      <ColumnLayout columns={2}>
        <FormField label="Latitude" errorText={latitudeError}>
          <Input
            type="number"
            inputMode="decimal"
            step="any"
            value={latitudeText}
            onChange={({ detail }) => setLatitudeText(detail.value)}
            disabled={busy}
          />
        </FormField>
        <FormField label="Longitude" errorText={longitudeError}>
          <Input
            type="number"
            inputMode="decimal"
            step="any"
            value={longitudeText}
            onChange={({ detail }) => setLongitudeText(detail.value)}
            disabled={busy}
          />
        </FormField>
      </ColumnLayout>
      {error && <Alert type="error">{error}</Alert>}
      <Box float="right">
        <SpaceBetween direction="horizontal" size="xs">
          <Button variant="link" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleUpdate} loading={saving} disabled={!valid || !changed || geocoding}>
            Update
          </Button>
        </SpaceBetween>
      </Box>
    </SpaceBetween>
  );
}
