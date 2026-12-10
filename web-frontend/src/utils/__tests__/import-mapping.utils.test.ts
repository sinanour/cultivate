import { describe, it, expect, beforeEach } from 'vitest';
import type { ImportCatalog } from '../../services/api/import.service';
import {
    loadSavedMapping,
    localeDateOrder,
    mappingFor,
    mappingProblems,
    sampleValues,
    saveMapping,
    templateCsv,
} from '../import-mapping.utils';

const catalog: ImportCatalog = {
    maxRows: 5000,
    rowTypes: [
        { key: 'venues', label: 'Venues', description: '', slots: ['venue'] },
        { key: 'participants', label: 'Participants', description: '', slots: ['participant', 'homeVenue'] },
        { key: 'activities', label: 'Activities', description: '', slots: ['activity'] },
        { key: 'participation', label: 'Activity participation', description: '', slots: ['participation', 'activity', 'participant'] },
    ],
    slots: [],
    fields: [
        { key: 'venue.name', slot: 'venue', name: 'name', label: 'Venue name', kind: 'text' },
        { key: 'venue.id', slot: 'venue', name: 'id', label: 'Venue ID', kind: 'id' },
        { key: 'participant.id', slot: 'participant', name: 'id', label: 'Participant ID', kind: 'id' },
        { key: 'participant.name', slot: 'participant', name: 'name', label: 'Participant name', kind: 'text' },
        { key: 'participant.email', slot: 'participant', name: 'email', label: 'Email', kind: 'text' },
        { key: 'homeVenue.address', slot: 'homeVenue', name: 'address', label: 'Home venue address', kind: 'text' },
        { key: 'activity.id', slot: 'activity', name: 'id', label: 'Activity ID', kind: 'id' },
        { key: 'activity.name', slot: 'activity', name: 'name', label: 'Activity name', kind: 'text' },
        { key: 'participation.role', slot: 'participation', name: 'role', label: 'Role, if any', kind: 'reference' },
    ],
};

describe('import mapping helpers', () => {
    beforeEach(() => localStorage.clear());

    it('remembers a mapping for files with the same headers, however they are written', () => {
        saveMapping('participants', ['Name', 'E-mail'], { 0: 'participant.name', 1: 'participant.email' });
        expect(loadSavedMapping('participants', ['name', 'email'])).toEqual({ 0: 'participant.name', 1: 'participant.email' });
        expect(loadSavedMapping('participants', ['Name'])).toBeNull();
        expect(loadSavedMapping('venues', ['Name', 'E-mail'])).toBeNull();
    });

    it('drops mapped fields the row type does not offer', () => {
        expect(mappingFor('venues', catalog, { 0: 'venue.name', 1: 'participant.name' })).toEqual({ 0: 'venue.name' });
    });

    it('reports duplicate targets and missing identifying fields', () => {
        const headers = ['A', 'B', 'C'];
        expect(mappingProblems('participation', catalog, headers, { 0: 'participant.name', 1: 'participant.name' })).toEqual({
            columns: { 1: 'Participant name is already mapped from “A”' },
            general: ['Map a column to Activity name or Activity ID.'],
        });
        expect(mappingProblems('participants', catalog, headers, { 2: 'participant.email' })).toEqual({ columns: {}, general: [] });
    });

    it('builds a header-only template without ID columns, quoting where needed', () => {
        expect(templateCsv('participants', catalog)).toBe('Participant name,Email,Home venue address\n');
        expect(templateCsv('participation', catalog)).toBe('"Role, if any",Activity name,Participant name,Email\n');
    });

    it('shows a few distinct sample values', () => {
        const rows = [['a'], [''], ['a'], ['b'], ['c'], ['d']];
        expect(sampleValues(rows, 0)).toEqual(['a', 'b', 'c']);
    });

    it('reads the date order from the locale', () => {
        expect(localeDateOrder('en-US')).toBe('MDY');
        expect(localeDateOrder('en-GB')).toBe('DMY');
    });
});
