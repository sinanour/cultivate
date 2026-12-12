import { describe, it, expect } from 'vitest';
import { calculateAgeCohort, dateOfBirthError, dateOfDeathError } from '../age-cohort.utils';

const dayFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

describe('calculateAgeCohort', () => {
    it('is Deceased once the date of death has passed, with or without a date of birth', () => {
        expect(calculateAgeCohort('1950-01-01', '2020-01-01')).toBe('Deceased');
        expect(calculateAgeCohort('', '2020-01-01')).toBe('Deceased');
        expect(calculateAgeCohort('1950-01-01', '2020-01-01', new Date('2019-01-01'))).toBe('Adult');
        expect(calculateAgeCohort('1950-01-01', '')).toBe('Adult');
        expect(calculateAgeCohort(null, null)).toBe('Unknown');
    });
});

describe('date validation', () => {
    it('rejects future dates', () => {
        expect(dateOfBirthError(dayFromNow(1))).toBe('Date of birth must be in the past');
        expect(dateOfDeathError(dayFromNow(1), '')).toBe('Date of death cannot be in the future');
    });

    it('accepts today, past and empty dates', () => {
        for (const value of ['', '2000-01-01', dayFromNow(0)]) {
            expect(dateOfBirthError(value)).toBeUndefined();
            expect(dateOfDeathError(value, '2000-01-01')).toBeUndefined();
        }
    });

    it('rejects a death before the birth', () => {
        expect(dateOfDeathError('1999-12-31', '2000-01-01')).toBe('Date of death cannot be before the date of birth');
    });
});
