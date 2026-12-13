/**
 * Participation period helpers for activity assignments.
 *
 * Each assignment has an optional participation period:
 *   - effectiveFrom = null → joined when the activity started
 *   - effectiveTo   = null → stayed until the activity ended (or is still participating)
 *
 * All comparisons are day-granular on YYYY-MM-DD strings, matching the backend.
 */
import type { Assignment, Participant } from '../types';
import { formatDate } from './date.utils';

interface ActivityBounds {
  startDate?: string | null;
  endDate?: string | null;
}

type PeriodLike = Pick<Assignment, 'effectiveFrom' | 'effectiveTo'>;

type WithParticipant = { participant?: Pick<Participant, 'ageCohort'> };

/** YYYY-MM-DD of today in UTC, matching how dates are stored (UTC midnight). */
export function todayIsoDate(): string {
  return new Date().toISOString().split('T')[0];
}

/**
 * Reference date for "current" participation: today clamped into the activity's
 * lifetime, so completed activities show their final roster and planned
 * activities show their initial roster.
 */
export function getActivityReferenceDate(activity: ActivityBounds): string {
  const today = todayIsoDate();
  const start = formatDate(activity.startDate);
  const end = formatDate(activity.endDate);
  if (start && today < start) return start;
  if (end && today > end) return end;
  return today;
}

/** True if the assignment's period includes the given YYYY-MM-DD date. */
export function isAssignmentActiveOn(assignment: PeriodLike, date: string): boolean {
  const from = formatDate(assignment.effectiveFrom);
  const to = formatDate(assignment.effectiveTo);
  if (from && from > date) return false;
  if (to && to < date) return false;
  return true;
}

/** True if the participant had already left by the activity's reference date (today, clamped). */
export function hasLeftActivity(assignment: PeriodLike, activity: ActivityBounds): boolean {
  return !!assignment.effectiveTo && formatDate(assignment.effectiveTo) < getActivityReferenceDate(activity);
}

/**
 * True if the participant no longer takes part: they left, or died, even if no left date was recorded.
 * Relies on the age cohort because the date of death is redacted for PII_RESTRICTED users. The backend derives it
 * as of the activity's end date, so people who died after the activity ended remain on its final roster.
 */
export function isPastParticipant(assignment: PeriodLike & WithParticipant, activity: ActivityBounds): boolean {
  return hasLeftActivity(assignment, activity) || assignment.participant?.ageCohort === 'Deceased';
}

/** Assignments of living participants whose period includes the activity's reference date (today, clamped). */
export function getCurrentAssignments<T extends PeriodLike & WithParticipant>(assignments: T[], activity: ActivityBounds): T[] {
  const ref = getActivityReferenceDate(activity);
  return assignments.filter((a) => isAssignmentActiveOn(a, ref) && !isPastParticipant(a, activity));
}

/** Number of distinct individuals currently participating in the activity. */
export function countCurrentParticipants(
  assignments: Array<PeriodLike & WithParticipant & { participantId: string }>,
  activity: ActivityBounds
): number {
  return new Set(getCurrentAssignments(assignments, activity).map((a) => a.participantId)).size;
}

/** Display text for the joined date of an assignment. */
export function formatJoinedDate(assignment: PeriodLike): string {
  return assignment.effectiveFrom ? formatDate(assignment.effectiveFrom) : 'Activity start';
}

/** Display text for the left date of an assignment. */
export function formatLeftDate(assignment: PeriodLike, activity: ActivityBounds): string {
  if (assignment.effectiveTo) return formatDate(assignment.effectiveTo);
  return activity.endDate ? 'Activity end' : 'Ongoing';
}

export interface AssignmentPeriodInput {
  participantId: string;
  roleId: string;
  /** YYYY-MM-DD or empty for "activity start" */
  effectiveFrom: string;
  /** YYYY-MM-DD or empty for "activity end" */
  effectiveTo: string;
}

export interface AssignmentPeriodErrors {
  effectiveFrom?: string;
  effectiveTo?: string;
  duplicate?: string;
}

/**
 * Client-side validation mirroring the backend rules:
 *   - joined date on or before left date
 *   - both dates within the activity's start/end dates
 *   - no overlapping period for the same participant + role
 */
export function validateAssignmentPeriod(
  input: AssignmentPeriodInput,
  existingAssignments: Array<Assignment>,
  activity: ActivityBounds,
  excludeAssignmentId?: string | null
): AssignmentPeriodErrors {
  const errors: AssignmentPeriodErrors = {};
  const activityStart = formatDate(activity.startDate);
  const activityEnd = formatDate(activity.endDate);
  const { effectiveFrom: from, effectiveTo: to } = input;

  if (from && to && from > to) {
    errors.effectiveTo = 'The left date must be on or after the joined date';
  }
  if (from && activityStart && from < activityStart) {
    errors.effectiveFrom = `The joined date cannot be before the activity start date (${activityStart})`;
  } else if (from && activityEnd && from > activityEnd) {
    errors.effectiveFrom = `The joined date cannot be after the activity end date (${activityEnd})`;
  }
  if (!errors.effectiveTo) {
    if (to && activityStart && to < activityStart) {
      errors.effectiveTo = `The left date cannot be before the activity start date (${activityStart})`;
    } else if (to && activityEnd && to > activityEnd) {
      errors.effectiveTo = `The left date cannot be after the activity end date (${activityEnd})`;
    }
  }

  if (input.participantId && input.roleId) {
    // Resolve open bounds: missing start = activity start (or -inf), missing end = activity end (or +inf)
    const lo = (d: string) => d || activityStart || '0000-01-01';
    const hi = (d: string) => d || activityEnd || '9999-12-31';
    const newStart = lo(from);
    const newEnd = hi(to);

    const overlapping = existingAssignments.some((a) => {
      if (a.id === excludeAssignmentId) return false;
      if (a.participantId !== input.participantId || a.roleId !== input.roleId) return false;
      const start = lo(formatDate(a.effectiveFrom));
      const end = hi(formatDate(a.effectiveTo));
      return start <= newEnd && newStart <= end;
    });

    if (overlapping) {
      errors.duplicate =
        'This participant is already assigned with this role during an overlapping period. ' +
        'Set joined/left dates so the periods do not overlap.';
    }
  }

  return errors;
}

/** Convert a YYYY-MM-DD form value to the API representation (ISO string or null). */
export function toApiDate(value: string): string | null {
  return value ? new Date(value).toISOString() : null;
}
