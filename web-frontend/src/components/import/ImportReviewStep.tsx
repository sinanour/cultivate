import { useState } from 'react';
import { useCollection } from '@cloudscape-design/collection-hooks';
import Container from '@cloudscape-design/components/container';
import Header from '@cloudscape-design/components/header';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Table from '@cloudscape-design/components/table';
import Pagination from '@cloudscape-design/components/pagination';
import SegmentedControl from '@cloudscape-design/components/segmented-control';
import StatusIndicator, { type StatusIndicatorProps } from '@cloudscape-design/components/status-indicator';
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs';
import Checkbox from '@cloudscape-design/components/checkbox';
import Alert from '@cloudscape-design/components/alert';
import Box from '@cloudscape-design/components/box';
import type { ImportCountKey, ImportReport } from '../../services/api/import.service';

const COUNT_LABELS: Array<[ImportCountKey, string]> = [
    ['geographicAreas', 'Geographic areas'],
    ['venues', 'Venues'],
    ['participants', 'Participants'],
    ['activities', 'Activities'],
    ['participation', 'Participation periods'],
    ['homeVenues', 'Home venues set'],
    ['activityVenues', 'Activity venues set'],
    ['populations', 'Population memberships'],
];

const STATUS: Record<ImportReport['rows'][number]['status'], [StatusIndicatorProps.Type, string]> = {
    imported: ['success', 'Changes'],
    unchanged: ['stopped', 'Unchanged'],
    error: ['error', 'Error'],
    skipped: ['stopped', 'Skipped'],
};

type RowFilter = 'problems' | 'changes' | 'all';

interface ImportReviewStepProps {
    report: ImportReport;
    /** Before the import: whether rows with errors will be skipped. */
    skipErrors?: boolean;
    onSkipErrorsChange?: (skip: boolean) => void;
}

/** What an import will do (dry run) or did (after commit), with per-row actions and errors. */
export function ImportReviewStep({ report, skipErrors, onSkipErrorsChange }: ImportReviewStepProps) {
    const { summary, counts } = report;
    const [filter, setFilter] = useState<RowFilter>(summary.errors > 0 ? 'problems' : 'changes');
    const matches = (row: ImportReport['rows'][number]) =>
        filter === 'all' ? true : filter === 'problems' ? row.status === 'error' : row.status === 'imported';
    const { items, paginationProps, filteredItemsCount, actions } = useCollection(report.rows, {
        filtering: { filteringFunction: matches },
        pagination: { pageSize: 50 },
    });
    const verb = report.committed ? 'Imported' : 'Will import';
    const countItems = COUNT_LABELS.filter(([key]) => counts[key].created + counts[key].updated > 0).map(([key, label]) => ({
        label,
        value: [counts[key].created && `${counts[key].created.toLocaleString()} new`, counts[key].updated && `${counts[key].updated.toLocaleString()} updated`]
            .filter(Boolean)
            .join(', '),
    }));

    return (
        <SpaceBetween size="l">
            {report.fatal && <Alert type="error" header="Nothing was imported">{report.fatal}</Alert>}
            {!report.committed && summary.errors > 0 && onSkipErrorsChange && (
                <Alert type="warning" header={`${summary.errors.toLocaleString()} ${summary.errors === 1 ? 'row has' : 'rows have'} errors`}>
                    <SpaceBetween size="s">
                        <span>
                            Correct the file and upload it again, or import the other rows and leave these out. Nothing is imported
                            while any included row has an error.
                        </span>
                        <Checkbox checked={!!skipErrors} onChange={({ detail }) => onSkipErrorsChange(detail.checked)}>
                            Leave out the rows with errors
                        </Checkbox>
                    </SpaceBetween>
                </Alert>
            )}
            {report.committed && (
                <Alert type="success" header="Import complete">
                    {summary.imported.toLocaleString()} rows made changes; {summary.unchanged.toLocaleString()} matched records that were
                    already up to date{summary.skipped ? `; ${summary.skipped.toLocaleString()} were left out` : ''}.
                </Alert>
            )}
            <Container header={<Header variant="h2">{report.committed ? 'Result' : 'Summary'}</Header>}>
                <SpaceBetween size="l">
                    <KeyValuePairs
                        columns={4}
                        items={[
                            { label: 'Rows read', value: summary.rows.toLocaleString() },
                            { label: `${report.committed ? 'Rows with' : 'Rows making'} changes`, value: summary.imported.toLocaleString() },
                            { label: 'Rows already up to date', value: summary.unchanged.toLocaleString() },
                            {
                                label: summary.skipped ? 'Rows left out' : 'Rows with errors',
                                value: (summary.skipped || summary.errors).toLocaleString(),
                            },
                        ]}
                    />
                    {countItems.length > 0 ? (
                        <KeyValuePairs columns={4} items={countItems.map((i) => ({ ...i, label: `${verb}: ${i.label.toLowerCase()}` }))} />
                    ) : (
                        <Box color="text-body-secondary">No records {report.committed ? 'were' : 'would be'} created or changed.</Box>
                    )}
                </SpaceBetween>
            </Container>
            <Table
                variant="container"
                items={items}
                trackBy="row"
                wrapLines
                header={
                    <Header
                        variant="h2"
                        counter={`(${filteredItemsCount?.toLocaleString() ?? 0})`}
                        actions={
                            <SegmentedControl
                                selectedId={filter}
                                onChange={({ detail }) => {
                                    setFilter(detail.selectedId as RowFilter);
                                    actions.setCurrentPage(1);
                                }}
                                options={[
                                    { id: 'problems', text: 'Errors' },
                                    { id: 'changes', text: 'Changes' },
                                    { id: 'all', text: 'All rows' },
                                ]}
                            />
                        }
                    >
                        Rows
                    </Header>
                }
                pagination={<Pagination {...paginationProps} />}
                empty={<Box color="inherit">No rows to show.</Box>}
                columnDefinitions={[
                    { id: 'row', header: 'Row', cell: (r) => r.row, width: 80 },
                    {
                        id: 'status',
                        header: 'Status',
                        width: 140,
                        cell: (r) => <StatusIndicator type={STATUS[r.status][0]}>{STATUS[r.status][1]}</StatusIndicator>,
                    },
                    {
                        id: 'details',
                        header: 'Details',
                        cell: (r) => {
                            const lines = r.errors.length ? r.errors : r.actions;
                            if (lines.length === 0) return <Box color="text-status-inactive">{r.status === 'skipped' ? 'Left out' : 'Nothing to change'}</Box>;
                            return (
                                <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                                    {lines.map((line, i) => (
                                        <li key={i}>{line}</li>
                                    ))}
                                </ul>
                            );
                        },
                    },
                ]}
            />
        </SpaceBetween>
    );
}
