/**
 * Age Cohort Utilities
 * 
 * Provides functions for calculating age cohorts from date of birth
 * and converting cohort filters to database query conditions.
 */

import { Prisma } from '@prisma/client';
import { AgeCohort } from './constants';

export { AgeCohort } from './constants';

export const AGE_COHORT_VALUES = Object.values(AgeCohort);

/** The cohorts that follow from age alone. */
export const LIVING_AGE_COHORTS = AGE_COHORT_VALUES.filter((cohort) => cohort !== AgeCohort.DECEASED);

/**
 * Calculate age cohort from date of birth alone. To describe a participant, use calculateParticipantCohort,
 * which also recognizes deceased participants.
 * @param dateOfBirth - The participant's date of birth (null for unknown)
 * @param referenceDate - The date to calculate age against (defaults to current date)
 * @returns The age cohort category
 */
export function calculateAgeCohort(
    dateOfBirth: Date | null | undefined,
    referenceDate?: Date
): AgeCohort {
    if (!dateOfBirth) {
        return AgeCohort.UNKNOWN;
    }

    const refDate = referenceDate || new Date();
    const ageInYears = refDate.getFullYear() - dateOfBirth.getFullYear();
    const monthDiff = refDate.getMonth() - dateOfBirth.getMonth();
    const dayDiff = refDate.getDate() - dateOfBirth.getDate();

    // Adjust age if birthday hasn't occurred yet in the reference year
    const adjustedAge =
        monthDiff < 0 || (monthDiff === 0 && dayDiff < 0)
            ? ageInYears - 1
            : ageInYears;

    if (adjustedAge < 11) return AgeCohort.CHILD;
    if (adjustedAge < 15) return AgeCohort.JUNIOR_YOUTH;
    if (adjustedAge < 21) return AgeCohort.YOUTH;
    if (adjustedAge < 30) return AgeCohort.YOUNG_ADULT;
    return AgeCohort.ADULT;
}

/** The cohort of a participant on the reference date (default: now): Deceased after their death, otherwise by age. */
export function calculateParticipantCohort(
    participant: { dateOfBirth?: Date | null; dateOfDeath?: Date | null },
    referenceDate: Date = new Date()
): AgeCohort {
    if (participant.dateOfDeath && participant.dateOfDeath < referenceDate) {
        return AgeCohort.DECEASED;
    }
    return calculateAgeCohort(participant.dateOfBirth, referenceDate);
}

/** Prisma WHERE clause: participants who are not deceased on the reference date (default: now). */
export function livingFilter(referenceDate: Date = new Date()) {
    return { OR: [{ dateOfDeath: null }, { dateOfDeath: { gte: referenceDate } }] };
}

/** SQL predicate: the same as livingFilter, for the given alias of the participants table. */
export function sqlLivingFilter(referenceDate: Date, alias: string = 'p'): string {
    return `(${alias}."dateOfDeath" IS NULL OR ${alias}."dateOfDeath" >= '${referenceDate.toISOString()}')`;
}

interface DateRange {
    min?: Date;
    max?: Date;
}

/**
 * Convert age cohort to date range for database filtering
 * @param cohort - The age cohort to convert
 * @param referenceDate - The reference date for calculations (defaults to current date)
 * @returns Date range boundaries or null for Unknown cohort
 */
export function convertCohortToDateRange(
    cohort: AgeCohort,
    referenceDate?: Date
): DateRange | null {
    if (cohort === AgeCohort.UNKNOWN) {
        return null;
    }

    const refDate = referenceDate || new Date();
    const currentYear = refDate.getFullYear();
    const currentMonth = refDate.getMonth();
    const currentDay = refDate.getDate();

    switch (cohort) {
        case AgeCohort.CHILD:
            // < 11 years old: dateOfBirth > (reference date - 11 years)
            return {
                min: new Date(currentYear - 11, currentMonth, currentDay),
            };

        case AgeCohort.JUNIOR_YOUTH:
            // >= 11 and < 15 years old
            return {
                min: new Date(currentYear - 15, currentMonth, currentDay),
                max: new Date(currentYear - 11, currentMonth, currentDay),
            };

        case AgeCohort.YOUTH:
            // >= 15 and < 21 years old
            return {
                min: new Date(currentYear - 21, currentMonth, currentDay),
                max: new Date(currentYear - 15, currentMonth, currentDay),
            };

        case AgeCohort.YOUNG_ADULT:
            // >= 21 and < 30 years old
            return {
                min: new Date(currentYear - 30, currentMonth, currentDay),
                max: new Date(currentYear - 21, currentMonth, currentDay),
            };

        case AgeCohort.ADULT:
            // >= 30 years old: dateOfBirth < (reference date - 30 years)
            return {
                max: new Date(currentYear - 30, currentMonth, currentDay),
            };

        default:
            throw new Error(`Invalid age cohort: ${cohort}`);
    }
}

/**
 * Build Prisma WHERE clause for age cohort filtering
 * @param cohorts - Array of age cohorts to filter by
 * @param referenceDate - The reference date for calculations (defaults to current date)
 * @returns Prisma WHERE clause object
 */
export function buildAgeCohortFilter(
    cohorts: AgeCohort[],
    referenceDate: Date = new Date()
): Prisma.ParticipantWhereInput {
    if (cohorts.length === 0) {
        return {};
    }

    const deceased = { dateOfDeath: { lt: referenceDate } };
    const livingCohorts = cohorts.filter((cohort) => cohort !== AgeCohort.DECEASED);
    if (livingCohorts.length === 0) {
        return deceased;
    }

    const conditions = livingCohorts.map((cohort) => {
        if (cohort === AgeCohort.UNKNOWN) {
            return { dateOfBirth: null };
        }

        const range = convertCohortToDateRange(cohort, referenceDate);
        if (!range) {
            return { dateOfBirth: null };
        }

        const condition: Prisma.DateTimeNullableFilter = {};

        if (range.min && range.max) {
            // Range with both boundaries
            return {
                AND: [
                    { dateOfBirth: { gte: range.min } },
                    { dateOfBirth: { lt: range.max } },
                ],
            };
        } else if (range.min) {
            // Only minimum boundary (Child cohort)
            condition.gte = range.min;
        } else if (range.max) {
            // Only maximum boundary (Adult cohort)
            condition.lt = range.max;
        }

        return { dateOfBirth: condition };
    });

    // The other cohorts only contain participants who are not deceased
    const living = {
        AND: [
            livingFilter(referenceDate),
            { OR: conditions },
        ],
    };
    return livingCohorts.length < cohorts.length ? { OR: [living, deceased] } : living;
}

/**
 * SQL predicate: the participant is in one of the cohorts on the reference date.
 * @param alias table alias of the participants table
 */
export function sqlAgeCohortFilter(cohorts: string[], referenceDate: Date, alias: string = 'p'): string {
    const literal = (date: Date) => `'${date.toISOString()}'`;
    const dateOfBirth = `${alias}."dateOfBirth"`;
    const dateOfDeath = `${alias}."dateOfDeath"`;
    const ageConditions: string[] = [];

    for (const cohort of cohorts) {
        if (cohort === AgeCohort.DECEASED) continue;
        const range = convertCohortToDateRange(cohort as AgeCohort, referenceDate);
        if (!range) {
            ageConditions.push(`${dateOfBirth} IS NULL`);
        } else if (range.min && range.max) {
            ageConditions.push(`(${dateOfBirth} >= ${literal(range.min)} AND ${dateOfBirth} < ${literal(range.max)})`);
        } else if (range.min) {
            ageConditions.push(`${dateOfBirth} > ${literal(range.min)}`);
        } else if (range.max) {
            ageConditions.push(`${dateOfBirth} < ${literal(range.max)}`);
        }
    }

    const conditions: string[] = [];
    if (ageConditions.length > 0) {
        conditions.push(
            `(${sqlLivingFilter(referenceDate, alias)} AND (${ageConditions.join(' OR ')}))`
        );
    }
    if (cohorts.includes(AgeCohort.DECEASED)) {
        conditions.push(`${dateOfDeath} < ${literal(referenceDate)}`);
    }
    return conditions.length > 0 ? `(${conditions.join(' OR ')})` : '1=1';
}

/**
 * Validate age cohort names
 * @param cohorts - Array of cohort names to validate
 * @returns True if all cohorts are valid
 */
export function validateAgeCohorts(cohorts: string[]): boolean {
    return cohorts.every((cohort) => AGE_COHORT_VALUES.includes(cohort as AgeCohort));
}

/**
 * Get the evaluation date for a time period
 * The evaluation date is used as the reference point for calculating age cohorts in time-series analytics
 * @param period - The time period type (DAY, WEEK, MONTH, YEAR)
 * @param periodDate - The date within the period
 * @returns The evaluation date (last day of the period)
 */
export function getEvaluationDate(period: string, periodDate: Date): Date {
    switch (period) {
        case 'DAY':
            // Use the specific day
            return new Date(periodDate);

        case 'WEEK': {
            // Use the last day of the week (Sunday)
            const lastDayOfWeek = new Date(periodDate);
            const dayOfWeek = periodDate.getDay();
            lastDayOfWeek.setDate(periodDate.getDate() + (6 - dayOfWeek));
            return lastDayOfWeek;
        }

        case 'MONTH':
            // Use the last day of the month
            return new Date(periodDate.getFullYear(), periodDate.getMonth() + 1, 0);

        case 'YEAR':
            // Use December 31 of the year
            return new Date(periodDate.getFullYear(), 11, 31);

        default:
            throw new Error(`Invalid period: ${period}`);
    }
}

/**
 * Calculate the reference date for age cohort filtering.
 * Returns the minimum (earliest) of all provided non-null dates.
 * This ensures age cohorts reflect participant ages at the most restrictive temporal boundary.
 * 
 * @param currentDate - The current date (always provided)
 * @param activityEndDate - The activity's end date (null for ongoing activities)
 * @param filterEndDate - The date range filter's end date (null if no date filter)
 * @returns The reference date to use for age cohort calculations
 */
export function calculateReferenceDate(
    currentDate: Date,
    activityEndDate: Date | null,
    filterEndDate: Date | null
): Date {
    const dates: Date[] = [currentDate];

    if (activityEndDate) {
        dates.push(activityEndDate);
    }

    if (filterEndDate) {
        dates.push(filterEndDate);
    }

    // Return the minimum (earliest) date
    return new Date(Math.min(...dates.map(d => d.getTime())));
}
