/**
 * Age Cohort Utilities
 * 
 * Client-side utilities for calculating and displaying age cohorts
 */

export type AgeCohort = 'Child' | 'Junior Youth' | 'Youth' | 'Young Adult' | 'Adult' | 'Unknown' | 'Deceased';

/** Why a date of birth is invalid, or undefined if it is valid. Dates are YYYY-MM-DD, or empty if unknown. */
export function dateOfBirthError(dateOfBirth: string): string | undefined {
    return dateOfBirth && new Date(dateOfBirth) >= new Date() ? 'Date of birth must be in the past' : undefined;
}

/** Why a date of death is invalid, or undefined if it is valid. Dates are YYYY-MM-DD, or empty if unknown. */
export function dateOfDeathError(dateOfDeath: string, dateOfBirth: string): string | undefined {
    if (!dateOfDeath) return undefined;
    const date = new Date(dateOfDeath);
    if (Number.isNaN(date.getTime())) return 'Please enter a valid date';
    if (date >= new Date()) return 'Date of death cannot be in the future';
    if (dateOfBirth && date < new Date(dateOfBirth)) return 'Date of death cannot be before the date of birth';
    return undefined;
}

/**
 * Calculate age cohort from date of birth, or Deceased once the date of death has passed
 * @param dateOfBirth - ISO 8601 date string or null
 * @param dateOfDeath - ISO 8601 date string or null
 * @param referenceDate - Optional reference date (defaults to current date)
 * @returns The age cohort category
 */
export function calculateAgeCohort(
    dateOfBirth: string | null | undefined,
    dateOfDeath?: string | null,
    referenceDate: Date = new Date()
): AgeCohort {
    if (dateOfDeath && new Date(dateOfDeath) < referenceDate) {
        return 'Deceased';
    }

    if (!dateOfBirth) {
        return 'Unknown';
    }

    const dob = new Date(dateOfBirth);
    const refDate = referenceDate;

    const ageInYears = refDate.getFullYear() - dob.getFullYear();
    const monthDiff = refDate.getMonth() - dob.getMonth();
    const dayDiff = refDate.getDate() - dob.getDate();

    // Adjust age if birthday hasn't occurred yet in the reference year
    const adjustedAge =
        monthDiff < 0 || (monthDiff === 0 && dayDiff < 0)
            ? ageInYears - 1
            : ageInYears;

    if (adjustedAge < 11) return 'Child';
    if (adjustedAge < 15) return 'Junior Youth';
    if (adjustedAge < 21) return 'Youth';
    if (adjustedAge < 30) return 'Young Adult';
    return 'Adult';
}
