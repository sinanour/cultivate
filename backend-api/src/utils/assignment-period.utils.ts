/**
 * Participation period helpers for activity assignments.
 *
 * An assignment's participation period is a slowly changing dimension:
 *   - effectiveFrom = null  → the participant joined when the activity started
 *   - effectiveTo   = null  → the participant stayed until the activity ended (or is still there)
 *
 * The effective period is therefore
 *   [COALESCE(effectiveFrom, activity.startDate), COALESCE(effectiveTo, activity.endDate)]
 * and is always intersected with the activity's own lifetime and the participant's: participation ends on the
 * participant's date of death, which still counts, just like the date on which a participant left.
 *
 * Comparisons are day-granular and inclusive, matching how activity start/end dates
 * are compared throughout analytics.
 */

export interface AssignmentPeriod {
    effectiveFrom?: Date | null;
    effectiveTo?: Date | null;
    /** Load the participant's dateOfDeath wherever participation is counted. */
    participant?: { dateOfDeath?: Date | null } | null;
}

export interface ActivityPeriod {
    startDate: Date;
    endDate?: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Truncate to a UTC calendar day number so comparisons are day-granular. */
function dayOf(date: Date): number {
    return Math.floor(date.getTime() / DAY_MS);
}

/** True if the participant had died before the given date. */
export function diedBefore(assignment: AssignmentPeriod, date: Date): boolean {
    const dateOfDeath = assignment.participant?.dateOfDeath;
    return !!dateOfDeath && dayOf(dateOfDeath) < dayOf(date);
}

/**
 * True if the assignment's own period bounds, cut short by the participant's death, include the given date.
 * Does NOT check the activity's lifetime; combine with an activity check
 * (or use isAssignmentActiveOn) when the activity bounds matter.
 */
export function assignmentPeriodIncludes(assignment: AssignmentPeriod, date: Date): boolean {
    const d = dayOf(date);
    if (assignment.effectiveFrom && dayOf(assignment.effectiveFrom) > d) return false;
    if (assignment.effectiveTo && dayOf(assignment.effectiveTo) < d) return false;
    return !diedBefore(assignment, date);
}

/**
 * True if the assignment's own period bounds, cut short by the participant's death, overlap [rangeStart, rangeEnd].
 * Either range bound may be omitted for an open-ended range. Participants who died before they joined never overlap.
 */
export function assignmentPeriodOverlaps(
    assignment: AssignmentPeriod,
    activity: Pick<ActivityPeriod, 'startDate'>,
    rangeStart?: Date | null,
    rangeEnd?: Date | null
): boolean {
    if (diedBefore(assignment, assignment.effectiveFrom ?? activity.startDate)) return false;
    if (rangeStart && diedBefore(assignment, rangeStart)) return false;
    if (rangeEnd && assignment.effectiveFrom && dayOf(assignment.effectiveFrom) > dayOf(rangeEnd)) return false;
    if (rangeStart && assignment.effectiveTo && dayOf(assignment.effectiveTo) < dayOf(rangeStart)) return false;
    return true;
}

/** True if both the activity and the participant's period include the given date. */
export function isAssignmentActiveOn(
    assignment: AssignmentPeriod,
    activity: ActivityPeriod,
    date: Date
): boolean {
    const d = dayOf(date);
    if (dayOf(activity.startDate) > d) return false;
    if (activity.endDate && dayOf(activity.endDate) < d) return false;
    return assignmentPeriodIncludes(assignment, date);
}

/**
 * Reference date for "current" participation of an activity: today, clamped
 * into the activity's lifetime (so completed activities report their final
 * roster and planned activities report their initial roster).
 */
export function getActivityReferenceDate(activity: ActivityPeriod, now: Date = new Date()): Date {
    if (now < activity.startDate) return activity.startDate;
    if (activity.endDate && now > activity.endDate) return activity.endDate;
    return now;
}

/**
 * SQL predicate: the assignment's period, cut short by the participant's death, includes the given date expression.
 * @param alias            table alias of the assignments table (e.g. 'asn')
 * @param dateOfDeathExpr  SQL expression for the participant's date of death (e.g. 'p."dateOfDeath"')
 * @param dateExpr         SQL expression for the date (e.g. 'CURRENT_DATE', '@startDate', '$3')
 */
export function sqlAssignmentActiveOn(alias: string, dateOfDeathExpr: string, dateExpr: string): string {
    const day = dateExpr === 'CURRENT_DATE' ? dateExpr : `DATE(${dateExpr})`;
    return `(${alias}."effectiveFrom" IS NULL OR DATE(${alias}."effectiveFrom") <= ${day})` +
        ` AND (${alias}."effectiveTo" IS NULL OR DATE(${alias}."effectiveTo") >= ${day})` +
        ` AND (${dateOfDeathExpr} IS NULL OR DATE(${dateOfDeathExpr}) >= ${day})`;
}

/**
 * SQL predicate: the assignment's period, cut short by the participant's death, overlaps
 * [rangeStartExpr, rangeEndExpr]. Pass undefined for an open-ended bound. Participants who died before they joined
 * never overlap.
 * @param alias              table alias of the assignments table
 * @param dateOfDeathExpr    SQL expression for the participant's date of death
 * @param activityStartExpr  SQL expression for the activity's start date
 */
export function sqlAssignmentOverlaps(
    alias: string,
    dateOfDeathExpr: string,
    activityStartExpr: string,
    rangeStartExpr?: string,
    rangeEndExpr?: string
): string {
    const conditions: string[] = [
        `(${dateOfDeathExpr} IS NULL OR DATE(${dateOfDeathExpr}) >= DATE(COALESCE(${alias}."effectiveFrom", ${activityStartExpr})))`,
    ];
    if (rangeEndExpr) {
        conditions.push(`(${alias}."effectiveFrom" IS NULL OR DATE(${alias}."effectiveFrom") <= DATE(${rangeEndExpr}))`);
    }
    if (rangeStartExpr) {
        conditions.push(`(${alias}."effectiveTo" IS NULL OR DATE(${alias}."effectiveTo") >= DATE(${rangeStartExpr}))`);
        conditions.push(`(${dateOfDeathExpr} IS NULL OR DATE(${dateOfDeathExpr}) >= DATE(${rangeStartExpr}))`);
    }
    return conditions.join(' AND ');
}

/**
 * Why a participation period is invalid for an activity, or null when it is valid: joined must not be after
 * left, and both must lie within the activity's lifetime. Day-granular, consistent with analytics.
 */
export function participationPeriodError(
    activity: { startDate: Date; endDate?: Date | null },
    effectiveFrom: Date | null,
    effectiveTo: Date | null
): string | null {
    if (effectiveFrom && effectiveTo && dayOf(effectiveFrom) > dayOf(effectiveTo)) {
        return 'The joined date must be on or before the left date';
    }
    if (effectiveFrom && dayOf(effectiveFrom) < dayOf(activity.startDate)) {
        return 'The joined date cannot be before the activity start date';
    }
    if (effectiveFrom && activity.endDate && dayOf(effectiveFrom) > dayOf(activity.endDate)) {
        return 'The joined date cannot be after the activity end date';
    }
    if (effectiveTo && dayOf(effectiveTo) < dayOf(activity.startDate)) {
        return 'The left date cannot be before the activity start date';
    }
    if (effectiveTo && activity.endDate && dayOf(effectiveTo) > dayOf(activity.endDate)) {
        return 'The left date cannot be after the activity end date';
    }
    return null;
}

/**
 * True when two participation periods of the same participant, role and activity overlap. Open bounds are
 * resolved against the activity's lifetime (an open end with no activity end date is unbounded).
 */
export function participationPeriodsOverlap(
    activity: { startDate: Date; endDate?: Date | null },
    a: AssignmentPeriod,
    b: AssignmentPeriod
): boolean {
    const resolve = (p: AssignmentPeriod): [number, number] => [
        dayOf(p.effectiveFrom ?? activity.startDate),
        p.effectiveTo ? dayOf(p.effectiveTo) : activity.endDate ? dayOf(activity.endDate) : Number.POSITIVE_INFINITY,
    ];
    const [aStart, aEnd] = resolve(a);
    const [bStart, bEnd] = resolve(b);
    return aStart <= bEnd && bStart <= aEnd;
}

/** True when two optional dates fall on the same UTC day (two nulls are equal). */
export function sameDay(a: Date | null | undefined, b: Date | null | undefined): boolean {
    if (!a || !b) return !a && !b;
    return dayOf(a) === dayOf(b);
}
