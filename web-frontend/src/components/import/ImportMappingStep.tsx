import { useMemo } from 'react';
import Container from '@cloudscape-design/components/container';
import Header from '@cloudscape-design/components/header';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Table from '@cloudscape-design/components/table';
import Select, { type SelectProps } from '@cloudscape-design/components/select';
import FormField from '@cloudscape-design/components/form-field';
import Checkbox from '@cloudscape-design/components/checkbox';
import ColumnLayout from '@cloudscape-design/components/column-layout';
import Alert from '@cloudscape-design/components/alert';
import Box from '@cloudscape-design/components/box';
import type { DateOrder, ImportCatalog, ImportOptions, ImportRowType, ParsedImportFile } from '../../services/api/import.service';
import { fixedValueProblems, mappingProblems, sampleValues, type FixedValue } from '../../utils/import-mapping.utils';
import { ImportFixedValues } from './ImportFixedValues';

interface ImportMappingStepProps {
    catalog: ImportCatalog;
    rowType: ImportRowType;
    parsed: ParsedImportFile;
    mapping: Record<string, string>;
    onMappingChange: (mapping: Record<string, string>) => void;
    /** Values for all rows */
    fixed: FixedValue[];
    onFixedChange: (fixed: FixedValue[]) => void;
    options: ImportOptions;
    onOptionsChange: (options: ImportOptions) => void;
    /** Describes where records are matched and created, e.g. "in Springfield". */
    scopeDescription: string;
    showProblems: boolean;
}

const SKIP: SelectProps.Option = { value: '', label: "Don't import" };

const DATE_ORDERS: SelectProps.Option[] = [
    { value: 'MDY', label: 'Month/day/year', description: 'e.g. 3/31/2024' },
    { value: 'DMY', label: 'Day/month/year', description: 'e.g. 31/3/2024' },
];

export function ImportMappingStep({
    catalog,
    rowType,
    parsed,
    mapping,
    onMappingChange,
    fixed,
    onFixedChange,
    options,
    onOptionsChange,
    scopeDescription,
    showProblems,
}: ImportMappingStepProps) {
    const fieldOptions = useMemo<SelectProps.Options>(() => {
        const slots = catalog.rowTypes.find((t) => t.key === rowType)?.slots ?? [];
        return [
            SKIP,
            ...slots.map((slot) => {
                const info = catalog.slots.find((s) => s.key === slot);
                return {
                    label: info?.label ?? slot,
                    options: catalog.fields
                        .filter((f) => f.slot === slot)
                        .map((f) => ({
                            value: f.key,
                            label: f.label,
                            description: f.description,
                            tags: f.requiredToCreate ? ['Needed to create'] : undefined,
                        })),
                };
            }),
        ];
    }, [catalog, rowType]);

    const allOptions = useMemo(
        () => fieldOptions.flatMap((o) => ('options' in o ? (o.options as SelectProps.Option[]) : [o as SelectProps.Option])),
        [fieldOptions]
    );
    const problems = mappingProblems(rowType, catalog, parsed.headers, mapping);
    const hasDates = Object.values(mapping).some((key) => catalog.fields.find((f) => f.key === key)?.kind === 'date');
    const items = parsed.headers.map((header, index) => ({ index, header, samples: sampleValues(parsed.rows, index) }));
    const mappedCount = Object.values(mapping).filter(Boolean).length;
    const slotsInfo = catalog.rowTypes.find((t) => t.key === rowType)?.slots.map((s) => catalog.slots.find((x) => x.key === s)!) ?? [];

    return (
        <SpaceBetween size="l">
            {showProblems && problems.general.length > 0 && (
                <Alert type="error" header="The mapping is not complete">
                    {problems.general.join(' ')}
                </Alert>
            )}
            <Table
                variant="container"
                header={
                    <Header
                        variant="h2"
                        counter={`(${mappedCount}/${parsed.headers.length})`}
                        description={`${parsed.fileName}: ${parsed.rows.length.toLocaleString()} rows. Choose what each column holds; columns you don't map are ignored.`}
                    >
                        Columns
                    </Header>
                }
                items={items}
                trackBy="index"
                wrapLines
                columnDefinitions={[
                    { id: 'header', header: 'Column in the file', cell: (c) => <b>{c.header}</b>, width: 220 },
                    {
                        id: 'samples',
                        header: 'Sample values',
                        cell: (c) => (c.samples.length ? c.samples.join(' · ') : <Box color="text-status-inactive">Empty</Box>),
                    },
                    {
                        id: 'field',
                        header: 'Import as',
                        width: 320,
                        cell: (c) => (
                            <FormField errorText={problems.columns[c.index]}>
                                <Select
                                    expandToViewport
                                    filteringType="auto"
                                    ariaLabel={`Import ${c.header} as`}
                                    selectedOption={allOptions.find((o) => o.value === (mapping[c.index] ?? '')) ?? SKIP}
                                    options={fieldOptions}
                                    onChange={({ detail }) => {
                                        const next = { ...mapping };
                                        if (detail.selectedOption.value) next[c.index] = detail.selectedOption.value;
                                        else delete next[c.index];
                                        onMappingChange(next);
                                    }}
                                />
                            </FormField>
                        ),
                    },
                ]}
            />
            <ImportFixedValues
                catalog={catalog}
                rowType={rowType}
                fixed={fixed}
                onChange={onFixedChange}
                problems={showProblems ? fixedValueProblems(fixed) : {}}
            />
            <Container header={<Header variant="h2">Options</Header>}>
                <SpaceBetween size="l">
                    <ColumnLayout columns={2}>
                        <FormField
                            label="Dates are written as"
                            constraintText={
                                parsed.dateOrder
                                    ? 'Detected from the file.'
                                    : 'The file does not make it clear. ISO dates like 2024-03-31 are read correctly either way.'
                            }
                        >
                            <Select
                                disabled={!hasDates}
                                selectedOption={DATE_ORDERS.find((o) => o.value === options.dateOrder)!}
                                options={DATE_ORDERS}
                                onChange={({ detail }) => onOptionsChange({ ...options, dateOrder: detail.selectedOption.value as DateOrder })}
                            />
                        </FormField>
                        <SpaceBetween size="xs">
                            <Checkbox
                                checked={options.updateExisting}
                                onChange={({ detail }) => onOptionsChange({ ...options, updateExisting: detail.checked })}
                                description="Matched records take the file's values. Empty cells never clear data."
                            >
                                Update records that already exist
                            </Checkbox>
                            <Checkbox
                                checked={options.createMissing}
                                onChange={({ detail }) => onOptionsChange({ ...options, createMissing: detail.checked })}
                                description="Otherwise rows that match nothing are reported as errors."
                            >
                                Create records that don't exist yet
                            </Checkbox>
                        </SpaceBetween>
                    </ColumnLayout>
                    <Alert type="info" header="How rows are matched">
                        <SpaceBetween size="xxs">
                            {slotsInfo.map((s) => (
                                <Box key={s.key} variant="small">
                                    <b>{s.label}:</b> {s.description}
                                </Box>
                            ))}
                            <Box variant="small">
                                Only records {scopeDescription} are matched, updated or created. A row that could match several records
                                is reported rather than guessed.
                            </Box>
                        </SpaceBetween>
                    </Alert>
                </SpaceBetween>
            </Container>
        </SpaceBetween>
    );
}
