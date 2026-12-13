import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Assignment } from '../../types';
import {
  countCurrentParticipants,
  formatJoinedDate,
  formatLeftDate,
  getActivityReferenceDate,
  hasLeftActivity,
  isPastParticipant,
  isAssignmentActiveOn,
  toApiDate,
  validateAssignmentPeriod,
} from '../assignment-period.utils';

const assignment = (overrides: Partial<Assignment>): Assignment => ({
  id: 'a',
  activityId: 'act',
  participantId: 'p1',
  roleId: 'r1',
  createdAt: '2025-01-01T00:00:00.000Z',
  ...overrides,
});

describe('assignment-period.utils', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('treats deceased participants as past and not current, even without a left date', () => {
    const ongoing = { startDate: '2025-01-01T00:00:00.000Z', endDate: null };
    const withCohort = (participantId: string, ageCohort: string) => ({
      ...assignment({ participantId }),
      participant: { ageCohort },
    });
    const deceased = withCohort('p1', 'Deceased');
    const living = withCohort('p2', 'Adult');

    expect(isPastParticipant(deceased, ongoing)).toBe(true);
    expect(isPastParticipant(living, ongoing)).toBe(false);
    expect(countCurrentParticipants([deceased, living], ongoing)).toBe(1);
  });

  it('treats a participant as having left only after their left date, clamped to the activity end', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-06-15T12:00:00.000Z'));
    const ongoing = { startDate: '2025-01-01T00:00:00.000Z', endDate: null };
    const finished = { startDate: '2025-01-01T00:00:00.000Z', endDate: '2025-03-31T00:00:00.000Z' };

    expect(hasLeftActivity(assignment({}), ongoing)).toBe(false);
    expect(hasLeftActivity(assignment({ effectiveTo: '2025-06-14T00:00:00.000Z' }), ongoing)).toBe(true);
    expect(hasLeftActivity(assignment({ effectiveTo: '2025-06-15T00:00:00.000Z' }), ongoing)).toBe(false);
    expect(hasLeftActivity(assignment({ effectiveTo: '2025-03-31T00:00:00.000Z' }), finished)).toBe(false);
    expect(hasLeftActivity(assignment({ effectiveTo: '2025-03-30T00:00:00.000Z' }), finished)).toBe(true);
  });

  describe('isAssignmentActiveOn', () => {
    it('treats missing dates as the whole activity duration', () => {
      expect(isAssignmentActiveOn(assignment({}), '2025-06-01')).toBe(true);
    });

    it('is inclusive of the joined and left dates', () => {
      const a = assignment({
        effectiveFrom: '2025-03-01T00:00:00.000Z',
        effectiveTo: '2025-03-31T00:00:00.000Z',
      });
      expect(isAssignmentActiveOn(a, '2025-02-28')).toBe(false);
      expect(isAssignmentActiveOn(a, '2025-03-01')).toBe(true);
      expect(isAssignmentActiveOn(a, '2025-03-31')).toBe(true);
      expect(isAssignmentActiveOn(a, '2025-04-01')).toBe(false);
    });
  });

  describe('getActivityReferenceDate / countCurrentParticipants', () => {
    it('clamps today into the activity lifetime', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));

      expect(getActivityReferenceDate({ startDate: '2025-01-01', endDate: '2025-12-31' })).toBe('2025-12-31');
      expect(getActivityReferenceDate({ startDate: '2027-01-01' })).toBe('2027-01-01');
      expect(getActivityReferenceDate({ startDate: '2025-01-01' })).toBe('2026-06-15');
    });

    it('counts distinct participants whose period includes the reference date', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2025-06-15T12:00:00Z'));

      const assignments = [
        assignment({ id: '1', participantId: 'p1' }),
        assignment({ id: '2', participantId: 'p1', roleId: 'r2' }), // same person, second role
        assignment({ id: '3', participantId: 'p2', effectiveTo: '2025-03-31T00:00:00.000Z' }), // left
        assignment({ id: '4', participantId: 'p3', effectiveFrom: '2025-06-01T00:00:00.000Z' }), // joined
      ];

      expect(countCurrentParticipants(assignments, { startDate: '2025-01-01' })).toBe(2);
    });
  });

  describe('formatting', () => {
    it('describes open period bounds in terms of the activity', () => {
      expect(formatJoinedDate(assignment({}))).toBe('Activity start');
      expect(formatLeftDate(assignment({}), { endDate: '2025-12-31' })).toBe('Activity end');
      expect(formatLeftDate(assignment({}), {})).toBe('Ongoing');
      expect(formatLeftDate(assignment({ effectiveTo: '2025-03-31T00:00:00.000Z' }), {})).toBe('2025-03-31');
    });

    it('converts empty form values to null', () => {
      expect(toApiDate('')).toBeNull();
      expect(toApiDate('2025-03-01')).toBe('2025-03-01T00:00:00.000Z');
    });
  });

  describe('validateAssignmentPeriod', () => {
    const activity = { startDate: '2025-01-01', endDate: '2025-12-31' };

    it('accepts an empty period', () => {
      expect(
        validateAssignmentPeriod({ participantId: 'p1', roleId: 'r1', effectiveFrom: '', effectiveTo: '' }, [], activity)
      ).toEqual({});
    });

    it('rejects a left date before the joined date', () => {
      const errors = validateAssignmentPeriod(
        { participantId: 'p1', roleId: 'r1', effectiveFrom: '2025-05-01', effectiveTo: '2025-04-01' },
        [],
        activity
      );
      expect(errors.effectiveTo).toMatch(/on or after the joined date/);
    });

    it('rejects dates outside the activity', () => {
      const errors = validateAssignmentPeriod(
        { participantId: 'p1', roleId: 'r1', effectiveFrom: '2024-12-01', effectiveTo: '2026-01-01' },
        [],
        activity
      );
      expect(errors.effectiveFrom).toMatch(/before the activity start/);
      expect(errors.effectiveTo).toMatch(/after the activity end/);
    });

    it('allows rejoining in the same role for a non-overlapping period', () => {
      const existing = [assignment({ id: 'x', effectiveTo: '2025-03-31T00:00:00.000Z' })];
      const errors = validateAssignmentPeriod(
        { participantId: 'p1', roleId: 'r1', effectiveFrom: '2025-04-01', effectiveTo: '' },
        existing,
        activity
      );
      expect(errors).toEqual({});
    });

    it('rejects overlapping periods for the same participant and role', () => {
      const existing = [assignment({ id: 'x', effectiveTo: '2025-03-31T00:00:00.000Z' })];
      const errors = validateAssignmentPeriod(
        { participantId: 'p1', roleId: 'r1', effectiveFrom: '2025-03-31', effectiveTo: '' },
        existing,
        activity
      );
      expect(errors.duplicate).toMatch(/overlapping period/);
    });

    it('ignores the assignment being edited and other roles', () => {
      const existing = [
        assignment({ id: 'x' }),
        assignment({ id: 'y', roleId: 'r2' }),
      ];
      const errors = validateAssignmentPeriod(
        { participantId: 'p1', roleId: 'r1', effectiveFrom: '2025-02-01', effectiveTo: '' },
        existing,
        activity,
        'x'
      );
      expect(errors).toEqual({});
    });
  });
});
