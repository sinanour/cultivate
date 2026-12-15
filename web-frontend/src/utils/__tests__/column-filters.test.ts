import { describe, expect, it } from 'vitest';
import type { PropertyFilterProps } from '@cloudscape-design/components/property-filter';
import { appendFilterParams, BLANK_VALUE, toApiColumnFilters, type ColumnFilter } from '../column-filters';

const columns: ColumnFilter[] = [
    { key: 'name', field: 'name', label: 'Name', kind: 'text' },
    { key: 'population', field: 'populations', label: 'Population', kind: 'text', canBeBlank: true },
    {
        key: 'status',
        field: 'status',
        label: 'Status',
        kind: 'enum',
        options: [
            { value: 'ACTIVE', label: 'Active' },
            { value: 'PLANNED', label: 'Planned' },
        ],
    },
    { key: 'lastUpdated', field: 'updatedAt', label: 'Last Updated', kind: 'date' },
];

const query = (...tokens: Array<[string | undefined, string, string]>): PropertyFilterProps.Query => ({
    operation: 'and',
    tokens: tokens.map(([propertyKey, operator, value]) => ({ propertyKey, operator, value })),
});

describe('toApiColumnFilters', () => {
    it('names the operators as the API does, and collects the values of each', () => {
        expect(
            toApiColumnFilters(
                query(['name', ':', 'ann'], ['name', '!^', 'Dr'], ['name', ':', 'bob'], ['name', ':', 'ann'], ['lastUpdated', '>=', '2024-07-01']),
                columns
            )
        ).toEqual({ name: { contains: ['ann', 'bob'], notStartsWith: ['Dr'] }, updatedAt: { gte: ['2024-07-01'] } });
    });

    it('keeps commas within values', () => {
        expect(toApiColumnFilters(query(['name', '=', 'Hall, North Wing']), columns)).toEqual({
            name: { eq: ['Hall, North Wing'] },
        });
    });

    it('takes enumerated values as shown or as the API names them', () => {
        expect(toApiColumnFilters(query(['status', '=', 'Active'], ['status', '!=', 'planned'], ['status', '=', 'Gone']), columns)).toEqual({
            status: { eq: ['ACTIVE'], ne: ['PLANNED'] },
        });
    });

    it('filters by blank values of columns that can be blank', () => {
        expect(toApiColumnFilters(query(['population', '!=', BLANK_VALUE]), columns)).toEqual({ populations: { blank: ['false'] } });
        expect(toApiColumnFilters(query(['population', '=', BLANK_VALUE]), columns)).toEqual({ populations: { blank: ['true'] } });
        expect(toApiColumnFilters(query(['name', '=', BLANK_VALUE]), columns)).toEqual({ name: { eq: [BLANK_VALUE] } });
    });

    it('leaves out other properties, free text, and dates that are not days', () => {
        expect(toApiColumnFilters(query(['role', '=', 'Tutor'], [undefined, ':', 'x'], ['lastUpdated', '<', 'soon']), columns)).toEqual({});
    });
});

describe('toApiColumnFilters with free text', () => {
    const withName = columns.map((column) => (column.key === 'name' ? { ...column, freeText: true } : column));

    it('finds text typed without choosing a column in the name', () => {
        expect(toApiColumnFilters(query([undefined, ':', 'ann'], [undefined, '!:', 'Dr'], ['name', '^', 'A']), withName)).toEqual({
            name: { contains: ['ann'], notContains: ['Dr'], startsWith: ['A'] },
        });
    });
});

describe('appendFilterParams', () => {
    it('writes older filters once and column filters once for each value', () => {
        const params = new URLSearchParams();
        appendFilterParams(params, {
            roleIds: ['r1', 'r2'],
            activeFrom: '2024-01-01',
            name: { contains: ['a, b', 'c'] },
            updatedAt: { lte: '2024-07-01' },
            skipped: undefined,
        });
        expect([...params]).toEqual([
            ['filter[roleIds]', 'r1,r2'],
            ['filter[activeFrom]', '2024-01-01'],
            ['filter[name][contains]', 'a, b'],
            ['filter[name][contains]', 'c'],
            ['filter[updatedAt][lte]', '2024-07-01'],
        ]);
    });
});
