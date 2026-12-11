import { useMemo } from 'react';
import AttributeEditor from '@cloudscape-design/components/attribute-editor';
import Container from '@cloudscape-design/components/container';
import Header from '@cloudscape-design/components/header';
import Select, { type SelectProps } from '@cloudscape-design/components/select';
import DatePicker from '@cloudscape-design/components/date-picker';
import Box from '@cloudscape-design/components/box';
import type { ImportCatalog, ImportField, ImportRowType } from '../../services/api/import.service';
import type { FixedValue } from '../../utils/import-mapping.utils';
import { ActivityTypePicker, AreaPicker, OptionPicker, PopulationPicker, RolePicker } from '../bulk-edit/pickers';
import { ACTIVITY_STATUS_OPTIONS, VENUE_TYPE_OPTIONS } from '../bulk-edit/bulkEditFields';

interface ImportFixedValuesProps {
    catalog: ImportCatalog;
    rowType: ImportRowType;
    fixed: FixedValue[];
    onChange: (fixed: FixedValue[]) => void;
    /** Entry index → message */
    problems: Record<number, string>;
}

/** The input that suits a field: pickers for records, a calendar for dates, a list for fixed choices. */
function ValueInput({ field, value, onChange }: { field: ImportField; value: string; onChange: (value: string) => void }) {
    switch (field.name) {
        case 'geographicArea':
            return <AreaPicker value={value} onChange={onChange} />;
        case 'activityType':
            return <ActivityTypePicker value={value} onChange={onChange} />;
        case 'role':
            return <RolePicker value={value} onChange={onChange} />;
        case 'populations':
            return (
                <PopulationPicker
                    value={value ? value.split(';') : []}
                    onChange={(ids) => onChange(ids.join(';'))}
                />
            );
        case 'venueType':
            return <OptionPicker value={value} onChange={onChange} options={VENUE_TYPE_OPTIONS} placeholder="Choose a venue type" />;
        case 'status':
            return <OptionPicker value={value} onChange={onChange} options={ACTIVITY_STATUS_OPTIONS} placeholder="Choose a status" />;
    }
    if (field.kind === 'date') {
        return (
            <DatePicker
                expandToViewport
                value={value}
                onChange={({ detail }) => onChange(detail.value)}
                placeholder="YYYY/MM/DD"
                openCalendarAriaLabel={(selected) => `Choose ${field.label.toLowerCase()}${selected ? `, selected date is ${selected}` : ''}`}
            />
        );
    }
    return <Box color="text-status-inactive">This field cannot be given one value.</Box>;
}

/**
 * Values for all rows: a field the file lacks (or has gaps in) gets one value, used wherever a row has none,
 * and only for the records the import creates.
 */
export function ImportFixedValues({ catalog, rowType, fixed, onChange, problems }: ImportFixedValuesProps) {
    const fields = useMemo(() => {
        const slots = catalog.rowTypes.find((t) => t.key === rowType)?.slots ?? [];
        return slots.flatMap((slot) => catalog.fields.filter((f) => f.slot === slot && f.fixable));
    }, [catalog, rowType]);

    /** Fields grouped by record, leaving out those another entry already has. */
    const optionsFor = (own: string): SelectProps.Options => {
        const taken = new Set(fixed.map((f) => f.key).filter((k) => k !== own));
        const slots = catalog.rowTypes.find((t) => t.key === rowType)?.slots ?? [];
        return slots
            .map((slot) => ({
                label: catalog.slots.find((s) => s.key === slot)?.label ?? slot,
                options: fields
                    .filter((f) => f.slot === slot && !taken.has(f.key))
                    .map((f) => ({ value: f.key, label: f.label, tags: f.requiredToCreate ? ['Needed to create'] : undefined })),
            }))
            .filter((group) => group.options.length > 0);
    };

    const update = (index: number, change: Partial<FixedValue>) =>
        onChange(fixed.map((f, i) => (i === index ? { ...f, ...change } : f)));

    return (
        <Container
            header={
                <Header
                    variant="h2"
                    counter={fixed.length ? `(${fixed.length})` : undefined}
                    description="Fill in fields the file lacks or leaves empty, such as a start date or geographic area. A value here is used only where a row has none of its own, and only for the records the import creates: existing records are matched and left as they are."
                >
                    Values for all rows
                </Header>
            }
        >
            <AttributeEditor
                items={fixed}
                addButtonText="Add a value"
                disableAddButton={fixed.length >= fields.length}
                onAddButtonClick={() => onChange([...fixed, { key: '', value: '' }])}
                removeButtonText="Remove"
                onRemoveButtonClick={({ detail }) => onChange(fixed.filter((_, i) => i !== detail.itemIndex))}
                empty="No values for all rows."
                definition={[
                    {
                        label: 'Field',
                        control: (item, index) => {
                            const options = optionsFor(item.key);
                            const selected = fields.find((f) => f.key === item.key);
                            return (
                                <Select
                                    expandToViewport
                                    filteringType="auto"
                                    placeholder="Choose a field"
                                    ariaLabel="Field"
                                    selectedOption={selected ? { value: selected.key, label: selected.label } : null}
                                    options={options}
                                    // A different field needs a different kind of value.
                                    onChange={({ detail }) => update(index, { key: detail.selectedOption.value ?? '', value: '' })}
                                />
                            );
                        },
                    },
                    {
                        label: 'Value',
                        errorText: (_item, index) => problems[index],
                        control: (item, index) => {
                            const field = fields.find((f) => f.key === item.key);
                            return field ? (
                                <ValueInput field={field} value={item.value} onChange={(value) => update(index, { value })} />
                            ) : (
                                <Box color="text-status-inactive" padding={{ top: 'xs' }}>
                                    Choose a field first
                                </Box>
                            );
                        },
                    },
                ]}
            />
        </Container>
    );
}
