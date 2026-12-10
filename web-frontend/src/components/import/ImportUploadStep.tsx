import Container from '@cloudscape-design/components/container';
import Header from '@cloudscape-design/components/header';
import SpaceBetween from '@cloudscape-design/components/space-between';
import FormField from '@cloudscape-design/components/form-field';
import Tiles from '@cloudscape-design/components/tiles';
import FileUpload from '@cloudscape-design/components/file-upload';
import Link from '@cloudscape-design/components/link';
import Box from '@cloudscape-design/components/box';
import type { ImportCatalog, ImportRowType } from '../../services/api/import.service';
import { templateCsv } from '../../utils/import-mapping.utils';
import { downloadBlob } from '../../utils/csv.utils';

interface ImportUploadStepProps {
    catalog: ImportCatalog;
    rowType: ImportRowType;
    onRowTypeChange: (rowType: ImportRowType) => void;
    file: File | null;
    onFileChange: (file: File | null) => void;
    error?: string;
}

const MAX_MB = 10;

export function ImportUploadStep({ catalog, rowType, onRowTypeChange, file, onFileChange, error }: ImportUploadStepProps) {
    const downloadTemplate = () => {
        const blob = new Blob([templateCsv(rowType, catalog)], { type: 'text/csv;charset=utf-8' });
        downloadBlob(blob, `${rowType}-import-template.csv`);
    };

    return (
        <SpaceBetween size="l">
            <Container header={<Header variant="h2" description="This decides which columns the file can have.">What does each row describe?</Header>}>
                <Tiles
                    value={rowType}
                    onChange={({ detail }) => onRowTypeChange(detail.value as ImportRowType)}
                    columns={2}
                    items={catalog.rowTypes.map((t) => ({ value: t.key, label: t.label, description: t.description }))}
                />
            </Container>
            <Container header={<Header variant="h2">File</Header>}>
                <SpaceBetween size="m">
                    <FormField
                        label="CSV file"
                        description={
                            <>
                                Any spreadsheet saved as CSV, with a header row. Columns can be in any order and have any names: you
                                choose what each one means in the next step. No IDs needed.
                            </>
                        }
                        constraintText={`Up to ${MAX_MB} MB and ${catalog.maxRows.toLocaleString()} rows. Comma-, semicolon- or tab-separated.`}
                        errorText={error}
                    >
                        <FileUpload
                            value={file ? [file] : []}
                            onChange={({ detail }) => onFileChange(detail.value[0] ?? null)}
                            accept=".csv,.tsv,.txt,text/csv"
                            showFileSize
                            showFileLastModified
                            i18nStrings={{
                                uploadButtonText: () => 'Choose file',
                                dropzoneText: () => 'Drop a file to import',
                                removeFileAriaLabel: () => 'Remove file',
                                limitShowFewer: 'Show fewer files',
                                limitShowMore: 'Show more files',
                                errorIconAriaLabel: 'Error',
                            }}
                        />
                    </FormField>
                    <Box variant="small">
                        Starting from scratch? <Link onFollow={downloadTemplate}>Download a template</Link> with a column for every
                        field. An export from the list pages can also be edited and imported again.
                    </Box>
                </SpaceBetween>
            </Container>
        </SpaceBetween>
    );
}
