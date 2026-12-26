import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Form,
  FormField,
  Input,
  Modal,
  Select,
  SpaceBetween,
  Toggle,
  type InputProps,
} from '@cloudscape-design/components';
import type { ReportDetails } from '../../hooks/useSavedReports';
import { SavedReportService, type ReportShare, type SavedReport, type SharedAccess } from '../../services/api/saved-report.service';

interface SavedReportModalProps {
  /** The report to change. Omitted when saving a new one. */
  report?: SavedReport;
  /** Whether the user may choose who can use the report. */
  canShare: boolean;
  /** Rejects when saving fails; the form then shows why and stays open. */
  onSave: (details: ReportDetails) => Promise<void>;
  onClose: () => void;
}

const ACCESS_OPTIONS: Array<{ value: SharedAccess; label: string }> = [
  { value: 'VIEW', label: 'Can view' },
  { value: 'EDIT', label: 'Can edit' },
];

/** Name a saved report and choose who can use it. Mount it when needed, so that it starts afresh each time. */
export function SavedReportModal({ report, canShare, onSave, onClose }: SavedReportModalProps) {
  const [name, setName] = useState(report?.name ?? '');
  const [isPublic, setIsPublic] = useState(report?.isPublic ?? false);
  const [shares, setShares] = useState<Array<ReportShare & { name: string }>>(report?.shares ?? []);
  const [nameError, setNameError] = useState('');
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // The modal focuses its close button when it opens, so move on to the name after that
  const nameInput = useRef<InputProps.Ref>(null);
  useEffect(() => {
    const timer = setTimeout(() => nameInput.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, []);

  const { data: users = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['saved-report-users'],
    queryFn: () => SavedReportService.getShareableUsers(),
    enabled: canShare,
  });
  const usersById = new Map(users.map((user) => [user.id, user]));

  const submit = async () => {
    if (isSaving) return;
    if (!name.trim()) {
      setNameError('Enter a name');
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      await onSave({
        name: name.trim(),
        ...(canShare && { isPublic, shares: shares.map(({ userId, access }) => ({ userId, access })) }),
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
      setIsSaving(false);
    }
  };

  const setAccess = (userId: string, access: SharedAccess) =>
    setShares((current) => current.map((share) => (share.userId === userId ? { ...share, access } : share)));

  let title = 'Save report';
  if (report) title = canShare ? 'Name and sharing' : 'Rename report';

  return (
    <Modal
      visible
      onDismiss={onClose}
      header={title}
      footer={
        <Box float="right">
          <SpaceBetween direction="horizontal" size="xs">
            <Button variant="link" onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={() => void submit()} loading={isSaving}>Save</Button>
          </SpaceBetween>
        </Box>
      }
    >
      <Form errorText={error}>
        <SpaceBetween size="l">
          <FormField
            label="Name"
            errorText={nameError}
            constraintText={report ? undefined : 'Saves the time range, filters and grouping shown on the page.'}
          >
            <Input
              ref={nameInput}
              value={name}
              onChange={({ detail }) => {
                setName(detail.value.slice(0, 100));
                setNameError('');
              }}
              onKeyDown={({ detail }) => {
                if (detail.key === 'Enter' && !detail.isComposing) void submit();
              }}
              placeholder="e.g. Study circles, last 90 days"
            />
          </FormField>

          {canShare && (
            <>
              <Toggle
                checked={isPublic}
                onChange={({ detail }) => setIsPublic(detail.checked)}
                description="Everyone who can sign in can view and run this report."
              >
                Public
              </Toggle>

              <FormField
                label="Share with people"
                constraintText="Everyone sees only the data they have access to. People who can edit may change the name and filters; only you can share or remove the report."
                stretch
              >
                <SpaceBetween size="s">
                  <Select
                    selectedOption={null}
                    placeholder="Add a person"
                    ariaLabel="Add a person"
                    filteringType="auto"
                    statusType={isLoading ? 'loading' : isError ? 'error' : 'finished'}
                    loadingText="Loading people"
                    errorText="Could not load people"
                    recoveryText="Try again"
                    onLoadItems={() => {
                      if (isError) void refetch();
                    }}
                    empty="No one else to share with"
                    options={users
                      .filter((user) => !shares.some((share) => share.userId === user.id))
                      .map((user) => ({
                        value: user.id,
                        label: user.name,
                        description: user.email === user.name ? undefined : user.email,
                      }))}
                    onChange={({ detail }) => {
                      const { value, label } = detail.selectedOption;
                      if (value) setShares((current) => [...current, { userId: value, name: label ?? '', access: 'VIEW' }]);
                    }}
                  />
                  {shares.map((share) => {
                    const viewOnly = usersById.get(share.userId)?.canEdit === false;
                    const options = viewOnly ? ACCESS_OPTIONS.slice(0, 1) : ACCESS_OPTIONS;
                    return (
                      <div key={share.userId} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{share.name}</div>
                        <div style={{ width: 140 }}>
                          <Select
                            ariaLabel={`Access for ${share.name}`}
                            selectedOption={options.find((option) => option.value === share.access) ?? options[0]}
                            options={options}
                            onChange={({ detail }) => setAccess(share.userId, detail.selectedOption.value as SharedAccess)}
                          />
                        </div>
                        <Button
                          variant="icon"
                          iconName="close"
                          ariaLabel={`Stop sharing with ${share.name}`}
                          onClick={() => setShares((current) => current.filter(({ userId }) => userId !== share.userId))}
                        />
                      </div>
                    );
                  })}
                  {isPublic && shares.length > 0 && (
                    <Alert type="info">The report is public, so sharing only matters for people who can edit it.</Alert>
                  )}
                </SpaceBetween>
              </FormField>
            </>
          )}
        </SpaceBetween>
      </Form>
    </Modal>
  );
}
