import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import ColumnLayout from '@cloudscape-design/components/column-layout';
import Container from '@cloudscape-design/components/container';
import Form from '@cloudscape-design/components/form';
import FormField from '@cloudscape-design/components/form-field';
import Header from '@cloudscape-design/components/header';
import Input from '@cloudscape-design/components/input';
import Select from '@cloudscape-design/components/select';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Toggle from '@cloudscape-design/components/toggle';
import { BackupService, type BackupFrequency, type BackupSettings } from '../../services/api/backup.service';
import { useNotification } from '../../hooks/useNotification';
import { formatDateTime } from '../../utils/date.utils';
import { BACKUPS_QUERY_KEY, backupTimes, formatHour, localTimeZone, timeZones } from '../../utils/backup.utils';

const MAX_RETENTION_DAYS = 3650;

const FREQUENCIES: Array<{ value: BackupFrequency; label: string }> = [
  { value: 'HOURLY', label: 'Every hour' },
  { value: 'EVERY_6_HOURS', label: 'Every 6 hours' },
  { value: 'EVERY_12_HOURS', label: 'Every 12 hours' },
  { value: 'DAILY', label: 'Every day' },
  { value: 'WEEKLY', label: 'Every week' },
];

const HOURS = Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: formatHour(hour) }));

const timeZoneOption = (name: string) => ({
  value: name,
  label: name.replace(/_/g, ' '),
  description: name === localTimeZone() ? 'Your time zone' : undefined,
});

interface BackupPolicyFormProps {
  settings: BackupSettings;
  nextBackupAt: string | null;
}

/** Whether, how often and for how long the system backs itself up. Starts from the settings it is first given. */
export function BackupPolicyForm({ settings, nextBackupAt }: BackupPolicyFormProps) {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useNotification();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [frequency, setFrequency] = useState(settings.frequency);
  const [hour, setHour] = useState(settings.hour);
  const [timeZone, setTimeZone] = useState(settings.timeZone);
  const [retention, setRetention] = useState(String(settings.retentionDays));

  const retentionDays = Number(retention);
  const retentionValid = /^\d+$/.test(retention.trim()) && retentionDays >= 1 && retentionDays <= MAX_RETENTION_DAYS;
  const changed =
    enabled !== settings.enabled ||
    frequency !== settings.frequency ||
    hour !== settings.hour ||
    timeZone !== settings.timeZone ||
    retentionDays !== settings.retentionDays;

  const save = useMutation({
    mutationFn: () => BackupService.updateSettings({ enabled, frequency, hour, timeZone, retentionDays }),
    onSuccess: () => {
      showSuccess('Backup policy saved');
      return queryClient.invalidateQueries({ queryKey: BACKUPS_QUERY_KEY });
    },
    onError: (error: Error) => showError(error.message || 'The backup policy could not be saved'),
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && retentionValid) save.mutate();
      }}
    >
      <Container
        header={
          <Header variant="h2" description="How often the system backs itself up, and how long it keeps backups.">
            Policy
          </Header>
        }
      >
        <Form
          actions={
            <Button variant="primary" loading={save.isPending} disabled={!changed || !retentionValid}>
              Save policy
            </Button>
          }
        >
          <SpaceBetween size="l">
            <Toggle checked={enabled} onChange={({ detail }) => setEnabled(detail.checked)}>
              Automatic backups
            </Toggle>
            <ColumnLayout columns={2}>
              <FormField label="Frequency">
                <Select
                  selectedOption={FREQUENCIES.find(({ value }) => value === frequency) ?? null}
                  options={FREQUENCIES}
                  disabled={!enabled}
                  onChange={({ detail }) => setFrequency(detail.selectedOption.value as BackupFrequency)}
                />
              </FormField>
              {frequency !== 'HOURLY' && (
                <>
                  <FormField label="Hour" constraintText={backupTimes(frequency, hour)}>
                    <Select
                      selectedOption={HOURS[hour]}
                      options={HOURS}
                      disabled={!enabled}
                      onChange={({ detail }) => setHour(Number(detail.selectedOption.value))}
                    />
                  </FormField>
                  <FormField label="Time zone">
                    <Select
                      selectedOption={timeZoneOption(timeZone)}
                      options={timeZones(settings.timeZone).map(timeZoneOption)}
                      filteringType="auto"
                      filteringPlaceholder="Find a time zone"
                      filteringAriaLabel="Find a time zone"
                      empty="No matches"
                      virtualScroll
                      disabled={!enabled}
                      onChange={({ detail }) => setTimeZone(detail.selectedOption.value!)}
                    />
                  </FormField>
                </>
              )}
              <FormField
                label="Keep backups for (days)"
                constraintText="After each automatic backup, older ones of every kind are deleted. The newest is always kept."
                errorText={retentionValid ? undefined : `Enter a whole number from 1 to ${MAX_RETENTION_DAYS}`}
              >
                <Input
                  type="number"
                  inputMode="numeric"
                  value={retention}
                  disabled={!enabled}
                  onChange={({ detail }) => setRetention(detail.value)}
                />
              </FormField>
            </ColumnLayout>
            <Box color="text-body-secondary">
              {nextBackupAt
                ? `Next automatic backup: ${formatDateTime(nextBackupAt)} (your local time)`
                : 'Automatic backups are off. Existing backups are kept until you remove them.'}
            </Box>
          </SpaceBetween>
        </Form>
      </Container>
    </form>
  );
}
