import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import createWrapper from '@cloudscape-design/components/test-utils/dom';
import type { ImportCatalog } from '../../../services/api/import.service';
import type { FixedValue } from '../../../utils/import-mapping.utils';
import { ImportFixedValues } from '../ImportFixedValues';

vi.mock('../../bulk-edit/pickers', () => ({
    AreaPicker: () => <div data-testid="area-picker" />,
    ActivityTypePicker: () => <div data-testid="activity-type-picker" />,
    RolePicker: () => <div data-testid="role-picker" />,
    PopulationPicker: () => <div data-testid="population-picker" />,
    OptionPicker: ({ placeholder }: { placeholder: string }) => <div data-testid="option-picker">{placeholder}</div>,
}));

const catalog: ImportCatalog = {
    maxRows: 5000,
    rowTypes: [{ key: 'activities', label: 'Activities', description: '', slots: ['activity', 'activityVenue'] }],
    slots: [
        { key: 'activity', label: 'Activity', description: '' },
        { key: 'activityVenue', label: 'Activity venue', description: '' },
    ],
    fields: [
        { key: 'activity.name', slot: 'activity', name: 'name', label: 'Activity name', kind: 'text' },
        { key: 'activity.startDate', slot: 'activity', name: 'startDate', label: 'Start date', kind: 'date', fixable: true },
        { key: 'activity.status', slot: 'activity', name: 'status', label: 'Status', kind: 'enum', fixable: true },
        { key: 'activityVenue.geographicArea', slot: 'activityVenue', name: 'geographicArea', label: 'Activity venue geographic area', kind: 'reference', fixable: true },
    ],
};

function Harness({ onChange }: { onChange: (fixed: FixedValue[]) => void }) {
    const [fixed, setFixed] = useState<FixedValue[]>([]);
    return (
        <QueryClientProvider client={new QueryClient()}>
            <ImportFixedValues
                catalog={catalog}
                rowType="activities"
                fixed={fixed}
                problems={{}}
                onChange={(next) => {
                    setFixed(next);
                    onChange(next);
                }}
            />
        </QueryClientProvider>
    );
}

describe('ImportFixedValues', () => {
    it('adds values one field at a time, with an input suited to each field, and removes them', () => {
        const onChange = vi.fn();
        const { container, getByTestId } = render(<Harness onChange={onChange} />);
        const editor = createWrapper(container).findAttributeEditor()!;

        editor.findAddButton().click();
        const field = editor.findRow(1)!.findField(1)!.findControl()!.findSelect()!;
        field.openDropdown();
        const portal = { expandToViewport: true };
        // Only fields that can take one value are offered.
        expect(field.findDropdown({ expandToViewport: true }).findOptions().map((o) => o.getElement().textContent)).toEqual(
            expect.arrayContaining([expect.stringContaining('Start date'), expect.stringContaining('Status')])
        );
        expect(field.findDropdown({ expandToViewport: true }).findOptions().some((o) => o.getElement().textContent?.includes('Activity name'))).toBe(false);
        field.selectOptionByValue('activity.startDate', portal);

        const date = editor.findRow(1)!.findField(2)!.findControl()!.findDatePicker()!;
        date.setInputValue('2025/03/15');
        expect(onChange).toHaveBeenLastCalledWith([{ key: 'activity.startDate', value: '2025-03-15' }]);

        editor.findAddButton().click();
        const second = editor.findRow(2)!.findField(1)!.findControl()!.findSelect()!;
        second.openDropdown();
        // A field already given a value is not offered again.
        expect(second.findDropdown({ expandToViewport: true }).findOptions().some((o) => o.getElement().textContent?.includes('Start date'))).toBe(false);
        second.selectOptionByValue('activityVenue.geographicArea', portal);
        expect(getByTestId('area-picker')).toBeTruthy();

        editor.findRow(1)!.findRemoveButton()!.click();
        expect(onChange).toHaveBeenLastCalledWith([{ key: 'activityVenue.geographicArea', value: '' }]);
    });
});
