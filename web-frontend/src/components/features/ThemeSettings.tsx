import Container from '@cloudscape-design/components/container';
import Header from '@cloudscape-design/components/header';
import FormField from '@cloudscape-design/components/form-field';
import SegmentedControl from '@cloudscape-design/components/segmented-control';
import type { ThemePreference } from '../../types';

const OPTIONS: Array<{ id: ThemePreference; text: string }> = [
  { id: 'SYSTEM', text: 'System default' },
  { id: 'LIGHT', text: 'Light' },
  { id: 'DARK', text: 'Dark' },
];

interface ThemeSettingsProps {
  value: ThemePreference;
  onChange: (theme: ThemePreference) => void;
}

/** The user's choice of light or dark colours, saved with the rest of the profile form */
export function ThemeSettings({ value, onChange }: ThemeSettingsProps) {
  return (
    <Container header={<Header variant="h2">Appearance</Header>}>
      <FormField label="Theme" constraintText="System default follows your device's light or dark setting.">
        <SegmentedControl
          label="Theme"
          selectedId={value}
          options={OPTIONS}
          onChange={({ detail }) => onChange(detail.selectedId as ThemePreference)}
        />
      </FormField>
    </Container>
  );
}
