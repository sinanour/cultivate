import { useState } from 'react';
import { Alert, ButtonDropdown, Select, SpaceBetween, StatusIndicator } from '@cloudscape-design/components';
import type { ButtonDropdownProps, SelectProps } from '@cloudscape-design/components';
import type { SavedReports } from '../../hooks/useSavedReports';
import type { SavedReport } from '../../services/api/saved-report.service';
import { ConfirmationDialog } from '../common/ConfirmationDialog';
import { ResponsiveButton } from '../common/ResponsiveButton';
import { SavedReportModal } from './SavedReportModal';

const NONE = '';

function describe(report: SavedReport): string {
  if (report.access === 'OWNER') {
    const count = report.shares?.length ?? 0;
    const shared = count > 0 ? `Shared with ${count} ${count === 1 ? 'person' : 'people'}` : '';
    return [report.isPublic ? 'Public' : '', shared].filter(Boolean).join(' · ') || 'Private';
  }
  return `${report.owner.name ? `By ${report.owner.name} · ` : ''}${report.access === 'EDIT' ? 'Can edit' : 'Can view'}`;
}

function toOptions(reports: SavedReport[], hasSelection: boolean): SelectProps.Options {
  const groups: Array<[label: string, matches: (report: SavedReport) => boolean]> = [
    ['My reports', (r) => r.access === 'OWNER'],
    ['Shared with me', (r) => r.access === 'EDIT' || (r.access === 'VIEW' && !r.isPublic)],
    ['Public', (r) => r.access === 'VIEW' && r.isPublic],
  ];
  return [
    ...(hasSelection ? [{ value: NONE, label: 'None', description: 'Keep the filters, but not as a saved report' }] : []),
    ...groups.flatMap(([label, matches]) => {
      const options = reports.filter(matches).map((r) => ({ value: r.id, label: r.name, description: describe(r) }));
      return options.length > 0 ? [{ label, options }] : [];
    }),
  ];
}

/** Choose a saved report, which runs it, and save the current filters. */
export function SavedReportsBar({ savedReports }: { savedReports: SavedReports }) {
  const { reports, selected, isOpening, isSaving, isModified, unavailable, canCreate, canEdit, canManage } = savedReports;
  const [dialog, setDialog] = useState<'new' | 'details' | 'remove' | null>(null);

  const actions: ButtonDropdownProps.Item[] = [
    ...(canEdit ? [{ id: 'details', text: canManage ? 'Name and sharing…' : 'Rename…' }] : []),
    { id: 'discard', text: 'Discard changes', disabled: !isModified },
    ...(canManage ? [{ id: 'remove', text: 'Remove…' }] : []),
  ];

  return (
    <SpaceBetween size="xs">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <div style={{ flex: '1 1 160px', minWidth: 0, maxWidth: 480 }}>
          <Select
            ariaLabel="Saved report"
            placeholder="Choose a saved report"
            selectedOption={selected ? { value: selected.id, label: selected.name } : null}
            options={toOptions(reports, !!selected)}
            onChange={({ detail }) => {
              const id = detail.selectedOption.value;
              if (id) savedReports.open(id);
              else savedReports.deselect();
            }}
            filteringType="auto"
            filteringAriaLabel="Find a saved report"
            statusType={savedReports.isLoadingReports ? 'loading' : savedReports.isError ? 'error' : 'finished'}
            loadingText="Loading saved reports"
            errorText="Could not load saved reports"
            empty="No saved reports yet"
            noMatch="No saved reports match"
            disabled={isOpening || isSaving}
          />
        </div>
        {(selected || canCreate) && (
          // One flex item, so that the buttons wrap below the dropdown together or not at all
          <div style={{ display: 'flex', flex: 'none', alignItems: 'center', gap: 8 }}>
            {selected && canEdit && (
              <ResponsiveButton
                onClick={() => void savedReports.save()}
                disabled={!isModified || isOpening}
                loading={isSaving && !dialog}
                mobileIcon="check"
                mobileAriaLabel="Save changes to this report"
              >
                Save
              </ResponsiveButton>
            )}
            {canCreate && (
              <ResponsiveButton
                onClick={() => setDialog('new')}
                disabled={isOpening || isSaving}
                mobileIcon="add-plus"
                mobileAriaLabel="Save as new report"
              >
                Save as new
              </ResponsiveButton>
            )}
            {selected && (
              <ButtonDropdown
                variant="icon"
                ariaLabel="Saved report actions"
                items={actions}
                disabled={isOpening || isSaving}
                onItemClick={({ detail }) => {
                  if (detail.id === 'discard') savedReports.discardChanges();
                  else setDialog(detail.id as 'details' | 'remove');
                }}
              />
            )}
          </div>
        )}
        {isModified && <StatusIndicator type="info">Modified</StatusIndicator>}
      </div>

      {unavailable > 0 && (
        <Alert type="warning">
          {unavailable === 1 ? 'One filter value' : `${unavailable} filter values`} of this report{' '}
          {unavailable === 1 ? 'was' : 'were'} ignored, as the record no longer exists or you do not have access to it. The
          results may include more than intended.{canEdit && ' Saving changes to the filters removes what was ignored.'}
        </Alert>
      )}

      {dialog === 'new' && <SavedReportModal canShare onSave={savedReports.saveAsNew} onClose={() => setDialog(null)} />}
      {dialog === 'details' && selected && (
        <SavedReportModal
          report={selected}
          canShare={canManage}
          onSave={savedReports.updateDetails}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'remove' && selected && (
        <ConfirmationDialog
          visible
          title="Remove saved report"
          message={`Remove “${selected.name}”?${
            selected.isPublic || selected.shares?.length ? ' Others who use it will no longer find it.' : ''
          }`}
          confirmLabel="Remove"
          onConfirm={() => {
            setDialog(null);
            void savedReports.remove();
          }}
          onCancel={() => setDialog(null)}
        />
      )}
    </SpaceBetween>
  );
}
