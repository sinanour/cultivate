import Modal from '@cloudscape-design/components/modal';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import SpaceBetween from '@cloudscape-design/components/space-between';
import type { GeocodingResult } from '../../types';

interface GeocodeResultsModalProps {
  visible: boolean;
  results: GeocodingResult[];
  onSelect: (result: GeocodingResult) => void;
  onDismiss: () => void;
}

/** Lets the user pick one location when geocoding an address returns several matches. */
export function GeocodeResultsModal({ visible, results, onSelect, onDismiss }: GeocodeResultsModalProps) {
  return (
    <Modal
      visible={visible}
      onDismiss={onDismiss}
      header="Select Location"
      footer={
        <Box float="right">
          <Button variant="link" onClick={onDismiss}>
            Cancel
          </Button>
        </Box>
      }
    >
      <SpaceBetween size="m">
        <Box>
          Multiple locations found for this address. Please select the correct one:
        </Box>
        <SpaceBetween size="s">
          {results.map((result) => (
            <Button
              key={`${result.latitude}-${result.longitude}`}
              onClick={() => onSelect(result)}
              fullWidth
              variant="normal"
            >
              <SpaceBetween size="xs" direction="vertical">
                <Box fontWeight="bold">{result.displayName}</Box>
                <Box variant="small" color="text-body-secondary">
                  Coordinates: {result.latitude.toFixed(6)}, {result.longitude.toFixed(6)}
                </Box>
              </SpaceBetween>
            </Button>
          ))}
        </SpaceBetween>
      </SpaceBetween>
    </Modal>
  );
}
