import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import ContentLayout from '@cloudscape-design/components/content-layout';
import Wizard from '@cloudscape-design/components/wizard';
import Header from '@cloudscape-design/components/header';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Button from '@cloudscape-design/components/button';
import Alert from '@cloudscape-design/components/alert';
import Spinner from '@cloudscape-design/components/spinner';
import Box from '@cloudscape-design/components/box';
import {
    ImportService,
    type ImportOptions,
    type ImportReport,
    type ImportRequest,
    type ImportRowType,
    type ParsedImportFile,
    type ImportCatalog,
} from '../services/api/import.service';
import { useGlobalGeographicFilter } from '../hooks/useGlobalGeographicFilter';
import { ImportUploadStep } from '../components/import/ImportUploadStep';
import { ImportMappingStep } from '../components/import/ImportMappingStep';
import { ImportReviewStep } from '../components/import/ImportReviewStep';
import { ConfirmationDialog } from '../components/common/ConfirmationDialog';
import { errorMessage, pluralize } from '../components/bulk-edit/useBulkEdit';
import {
    fixedRecord,
    fixedValueProblems,
    fixedValuesFor,
    loadSavedMapping,
    localeDateOrder,
    mappingFor,
    mappingProblems,
    saveMapping,
    type FixedValue,
} from '../utils/import-mapping.utils';

const ROW_TYPES: ImportRowType[] = ['venues', 'participants', 'activities', 'participation'];
const LIST_PAGE: Record<ImportRowType, [string, string]> = {
    venues: ['/venues', 'Venues'],
    participants: ['/participants', 'Participants'],
    activities: ['/activities', 'Activities'],
    participation: ['/activities', 'Activities'],
};

function initialMapping(rowType: ImportRowType, parsed: ParsedImportFile, catalog: ImportCatalog) {
    const saved = loadSavedMapping(rowType, parsed.headers);
    return saved ? mappingFor(rowType, catalog, saved) : { ...parsed.suggestedMappings[rowType] };
}

/**
 * Import a CSV whose rows may describe venues, participants, activities, or people's participation in activities,
 * mapping its columns to fields (which may span several records), with a dry-run review before anything is saved.
 */
export default function ImportPage() {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [searchParams] = useSearchParams();
    const { selectedGeographicAreaId, selectedGeographicArea } = useGlobalGeographicFilter();
    const catalogQuery = useQuery({ queryKey: ['importCatalog'], queryFn: () => ImportService.getCatalog(), staleTime: Infinity });

    const requestedType = searchParams.get('type') as ImportRowType | null;
    const [rowType, setRowType] = useState<ImportRowType>(requestedType && ROW_TYPES.includes(requestedType) ? requestedType : 'participants');
    const [step, setStep] = useState(0);
    const [file, setFile] = useState<File | null>(null);
    const [parsed, setParsed] = useState<{ file: File; data: ParsedImportFile } | null>(null);
    const [mapping, setMapping] = useState<Record<string, string>>({});
    const [fixed, setFixed] = useState<FixedValue[]>([]);
    const [options, setOptions] = useState<ImportOptions>({ updateExisting: true, createMissing: true, dateOrder: localeDateOrder() });
    const [showProblems, setShowProblems] = useState(false);
    const [preview, setPreview] = useState<ImportReport | null>(null);
    const [skipErrors, setSkipErrors] = useState(false);
    const [result, setResult] = useState<ImportReport | null>(null);
    const [busy, setBusy] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [error, setError] = useState<string>();

    const catalog = catalogQuery.data;
    const scopeDescription = selectedGeographicArea
        ? `in ${selectedGeographicArea.name} (the global geographic filter) that you have access to`
        : 'in the geographic areas you have access to';

    const changeRowType = (next: ImportRowType) => {
        setRowType(next);
        setPreview(null);
        if (catalog) setFixed((current) => fixedValuesFor(next, catalog, current));
        if (parsed && catalog) setMapping(initialMapping(next, parsed.data, catalog));
    };

    const request = (): ImportRequest => ({
        rowType,
        headers: parsed!.data.headers,
        rows: parsed!.data.rows,
        mapping,
        fixed: fixedRecord(fixed),
        options,
        geographicAreaId: selectedGeographicAreaId,
    });

    const run = async (work: () => Promise<void>) => {
        setBusy(true);
        setError(undefined);
        try {
            await work();
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setBusy(false);
        }
    };

    const next = (requested: number) =>
        run(async () => {
            if (step === 0) {
                if (!file) throw new Error('Choose a file to import');
                if (parsed?.file !== file) {
                    const data = await ImportService.parse(file);
                    setParsed({ file, data });
                    setMapping(initialMapping(rowType, data, catalog!));
                    setOptions((o) => ({ ...o, dateOrder: data.dateOrder ?? o.dateOrder }));
                    setPreview(null);
                }
                setShowProblems(false);
                setStep(1);
            } else if (step === 1 || requested === 2) {
                const problems = mappingProblems(rowType, catalog!, parsed!.data.headers, mapping);
                const fixedProblems = fixedValueProblems(fixed);
                if (problems.general.length > 0 || Object.keys(problems.columns).length > 0 || Object.keys(fixedProblems).length > 0) {
                    setShowProblems(true);
                    throw new Error(
                        Object.keys(fixedProblems).length > 0 && problems.general.length === 0 && Object.keys(problems.columns).length === 0
                            ? 'Finish or remove the values for all rows first'
                            : 'Fix the mapping first'
                    );
                }
                const report = await ImportService.preview(request());
                saveMapping(rowType, parsed!.data.headers, mapping);
                setPreview(report);
                setSkipErrors(false);
                setStep(2);
            }
        });

    /** Imports cannot be undone, so ask first. */
    const requestImport = () =>
        run(async () => {
            if (!preview) return;
            if (preview.summary.errors > 0 && !skipErrors) {
                throw new Error('Some rows have errors. Correct the file, or choose to leave those rows out.');
            }
            setConfirming(true);
        });

    const submit = () =>
        run(async () => {
            if (!preview) return;
            const skipRows = skipErrors ? preview.rows.filter((r) => r.status === 'error').map((r) => r.row) : undefined;
            const report = await ImportService.commit({ ...request(), skipRows });
            if (report.committed) {
                setResult(report);
                await Promise.all(
                    ['venues', 'participants', 'activities'].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
                );
            } else {
                // The data changed since the preview: show what stands in the way now.
                setPreview(report);
                setSkipErrors(false);
                throw new Error(report.fatal ?? 'Nothing was imported: some rows have errors now. Review them below.');
            }
        });

    // Once the rows with errors are left out, if there are any
    const rowsToImport = preview ? preview.summary.rows - preview.summary.errors - preview.summary.skipped : 0;

    const startOver = () => {
        setResult(null);
        setPreview(null);
        setParsed(null);
        setFile(null);
        setStep(0);
    };

    if (catalogQuery.isLoading) {
        return (
            <Box textAlign="center" padding="xxl">
                <Spinner size="large" />
            </Box>
        );
    }
    if (!catalog) {
        return (
            <ContentLayout header={<Header variant="h1">Import</Header>}>
                <Alert type="error">{errorMessage(catalogQuery.error)}</Alert>
            </ContentLayout>
        );
    }

    if (result) {
        const [path, label] = LIST_PAGE[rowType];
        return (
            <ContentLayout
                header={
                    <Header
                        variant="h1"
                        actions={
                            <SpaceBetween direction="horizontal" size="xs">
                                <Button onClick={startOver}>Import another file</Button>
                                <Button variant="primary" onClick={() => navigate(path)}>
                                    Go to {label}
                                </Button>
                            </SpaceBetween>
                        }
                    >
                        Import
                    </Header>
                }
            >
                <ImportReviewStep report={result} />
            </ContentLayout>
        );
    }

    return (
        <ContentLayout
            header={
                <Header variant="h1" description="Bring venues, participants, activities and participation in from any spreadsheet.">
                    Import
                </Header>
            }
        >
            <Wizard
                activeStepIndex={step}
                isLoadingNextStep={busy}
                onNavigate={({ detail }) => {
                    if (detail.requestedStepIndex < step) {
                        setError(undefined);
                        setStep(detail.requestedStepIndex);
                    } else {
                        void next(detail.requestedStepIndex);
                    }
                }}
                onCancel={() => navigate(-1)}
                onSubmit={() => void requestImport()}
                submitButtonText={preview && skipErrors && preview.summary.errors > 0 ? `Import ${pluralize(rowsToImport, 'row', 'rows')}` : 'Import'}
                i18nStrings={{
                    stepNumberLabel: (n) => `Step ${n}`,
                    collapsedStepsLabel: (n, count) => `Step ${n} of ${count}`,
                    navigationAriaLabel: 'Steps',
                    cancelButton: 'Cancel',
                    previousButton: 'Previous',
                    nextButton: 'Next',
                    optional: 'optional',
                }}
                steps={[
                    {
                        title: 'Choose a file',
                        errorText: step === 0 ? error : undefined,
                        content: (
                            <ImportUploadStep
                                catalog={catalog}
                                rowType={rowType}
                                onRowTypeChange={changeRowType}
                                file={file}
                                onFileChange={(f) => {
                                    setFile(f);
                                    setError(undefined);
                                }}
                            />
                        ),
                    },
                    {
                        title: 'Map columns',
                        description: 'Tell Cultivate what each column holds. Mappings are remembered for files with the same columns.',
                        errorText: step === 1 ? error : undefined,
                        content: parsed && (
                            <ImportMappingStep
                                catalog={catalog}
                                rowType={rowType}
                                parsed={parsed.data}
                                mapping={mapping}
                                onMappingChange={(m) => {
                                    setMapping(m);
                                    setPreview(null);
                                }}
                                fixed={fixed}
                                onFixedChange={(f) => {
                                    setFixed(f);
                                    setPreview(null);
                                }}
                                options={options}
                                onOptionsChange={(o) => {
                                    setOptions(o);
                                    setPreview(null);
                                }}
                                scopeDescription={scopeDescription}
                                showProblems={showProblems}
                            />
                        ),
                    },
                    {
                        title: 'Review and import',
                        description: 'Nothing has been saved yet. This is what importing the file will do.',
                        errorText: step === 2 ? error : undefined,
                        content: preview && <ImportReviewStep report={preview} skipErrors={skipErrors} onSkipErrorsChange={setSkipErrors} />,
                    },
                ]}
            />
            <ConfirmationDialog
                visible={confirming}
                title="Import cannot be undone"
                message={`Import ${pluralize(rowsToImport, 'row', 'rows')}? An import cannot be undone, and you will no longer be able to undo the change you made before it.`}
                confirmLabel="Import"
                cancelLabel="Cancel"
                onConfirm={() => {
                    setConfirming(false);
                    void submit();
                }}
                onCancel={() => setConfirming(false)}
            />
        </ContentLayout>
    );
}
