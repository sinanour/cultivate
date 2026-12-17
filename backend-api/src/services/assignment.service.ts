import { Assignment } from '@prisma/client';
import { AssignmentRepository } from '../repositories/assignment.repository';
import { ActivityRepository } from '../repositories/activity.repository';
import { ParticipantRepository } from '../repositories/participant.repository';
import { RoleRepository } from '../repositories/role.repository';
import { transformParticipantResponse } from '../utils/participant.utils';
import { ValidationError } from '../types/errors.types';
import { participationPeriodError, participationPeriodsOverlap } from '../utils/assignment-period.utils';

export interface CreateAssignmentInput {
    participantId: string;
    roleId: string;
    notes?: string;
    /** Date the participant joined; null/undefined = activity start date */
    effectiveFrom?: string | Date | null;
    /** Date the participant left; null/undefined = activity end date (or still participating) */
    effectiveTo?: string | Date | null;
}

export interface UpdateAssignmentInput {
    /** Moves the assignment to another participant, keeping its role, period and notes. */
    participantId?: string;
    roleId?: string;
    notes?: string | null;
    effectiveFrom?: string | Date | null;
    effectiveTo?: string | Date | null;
}

const toDate = (value: string | Date | null | undefined): Date | null | undefined =>
    value === undefined ? undefined : value === null ? null : new Date(value);

export class AssignmentService {
    constructor(
        private assignmentRepository: AssignmentRepository,
        private activityRepository: ActivityRepository,
        private participantRepository: ParticipantRepository,
        private roleRepository: RoleRepository
    ) { }

    async getActivityParticipants(activityId: string) {
        const activity = await this.activityRepository.findById(activityId);
        if (!activity) {
            throw new Error('Activity not found');
        }

        const assignments = await this.assignmentRepository.findByActivityId(activityId);

        // Determine reference date for age calculation
        // Use activity's endDate if non-null, otherwise use current date
        const referenceDate = activity.endDate || new Date();

        // Transform participant data to include flattened populations array and contextual ageCohort
        return assignments.map(assignment => ({
            ...assignment,
            participant: transformParticipantResponse(assignment.participant, referenceDate)
        }));
    }

    async assignParticipant(activityId: string, data: CreateAssignmentInput): Promise<Assignment> {
        const activity = await this.activityRepository.findById(activityId);
        if (!activity) {
            throw new Error('Activity not found');
        }

        // Validate participant exists
        const participantExists = await this.participantRepository.exists(data.participantId);
        if (!participantExists) {
            throw new Error('Participant not found');
        }

        // Validate role exists
        const roleExists = await this.roleRepository.exists(data.roleId);
        if (!roleExists) {
            throw new Error('Role not found');
        }

        const effectiveFrom = toDate(data.effectiveFrom) ?? null;
        const effectiveTo = toDate(data.effectiveTo) ?? null;

        this.validatePeriod(activity, effectiveFrom, effectiveTo);
        await this.ensureNoOverlap(activityId, data.participantId, data.roleId, effectiveFrom, effectiveTo, activity);

        return this.assignmentRepository.create({
            activityId,
            participantId: data.participantId,
            roleId: data.roleId,
            notes: data.notes,
            effectiveFrom,
            effectiveTo,
        });
    }

    /**
     * Update a specific assignment (participation period) by its ID.
     */
    async updateAssignmentById(activityId: string, assignmentId: string, data: UpdateAssignmentInput): Promise<Assignment> {
        const activity = await this.activityRepository.findById(activityId);
        if (!activity) {
            throw new Error('Activity not found');
        }

        const existing = await this.assignmentRepository.findById(assignmentId);
        if (!existing || existing.activityId !== activityId) {
            throw new Error('Assignment not found');
        }

        return this.applyUpdate(activity, existing, data);
    }

    /**
     * Legacy participant-keyed update. When a participant has several assignments
     * (multiple roles or periods), the earliest period is updated.
     * Prefer updateAssignmentById.
     */
    async updateAssignment(activityId: string, participantId: string, data: UpdateAssignmentInput): Promise<Assignment> {
        const activity = await this.activityRepository.findById(activityId);
        if (!activity) {
            throw new Error('Activity not found');
        }

        // Validate participant exists
        const participantExists = await this.participantRepository.exists(participantId);
        if (!participantExists) {
            throw new Error('Participant not found');
        }

        const existing = (await this.assignmentRepository.findByActivityId(activityId))
            .find(a => a.participantId === participantId);
        if (!existing) {
            throw new Error('Assignment not found');
        }

        return this.applyUpdate(activity, existing, data);
    }

    async removeAssignmentById(activityId: string, assignmentId: string): Promise<void> {
        const existing = await this.assignmentRepository.findById(assignmentId);
        if (!existing || existing.activityId !== activityId) {
            throw new Error('Assignment not found');
        }
        await this.assignmentRepository.deleteById(assignmentId);
    }

    /**
     * Remove a participant from an activity entirely (all roles and periods).
     */
    async removeParticipant(activityId: string, participantId: string): Promise<void> {
        const activity = await this.activityRepository.findById(activityId);
        if (!activity) {
            throw new Error('Activity not found');
        }

        const participantExists = await this.participantRepository.exists(participantId);
        if (!participantExists) {
            throw new Error('Participant not found');
        }

        await this.assignmentRepository.delete(activityId, participantId);
    }

    private async applyUpdate(
        activity: { startDate: Date; endDate: Date | null },
        existing: Assignment,
        data: UpdateAssignmentInput
    ): Promise<Assignment> {
        // Validate role exists if provided
        if (data.roleId) {
            const roleExists = await this.roleRepository.exists(data.roleId);
            if (!roleExists) {
                throw new Error('Role not found');
            }
        }

        const changesParticipant = data.participantId !== undefined && data.participantId !== existing.participantId;
        if (changesParticipant) {
            const participantExists = await this.participantRepository.exists(data.participantId!);
            if (!participantExists) {
                throw new Error('Participant not found');
            }
        }

        const nextFrom = data.effectiveFrom !== undefined ? toDate(data.effectiveFrom)! : existing.effectiveFrom;
        const nextTo = data.effectiveTo !== undefined ? toDate(data.effectiveTo)! : existing.effectiveTo;
        const nextRoleId = data.roleId ?? existing.roleId;
        const nextParticipantId = data.participantId ?? existing.participantId;

        this.validatePeriod(activity, nextFrom, nextTo);
        await this.ensureNoOverlap(
            existing.activityId,
            nextParticipantId,
            nextRoleId,
            nextFrom,
            nextTo,
            activity,
            existing.id
        );

        return this.assignmentRepository.updateById(existing.id, {
            participantId: changesParticipant ? data.participantId : undefined,
            roleId: data.roleId,
            notes: data.notes,
            effectiveFrom: data.effectiveFrom !== undefined ? nextFrom : undefined,
            effectiveTo: data.effectiveTo !== undefined ? nextTo : undefined,
        });
    }

    /**
     * Validate a participation period against itself and the activity's lifetime.
     * Comparisons are day-granular, consistent with analytics.
     */
    private validatePeriod(
        activity: { startDate: Date; endDate: Date | null },
        effectiveFrom: Date | null,
        effectiveTo: Date | null
    ): void {
        const error = participationPeriodError(activity, effectiveFrom, effectiveTo);
        if (error) throw new ValidationError(error);
    }

    /**
     * A participant may hold the same role on an activity in multiple periods
     * (leave and rejoin), but those periods must not overlap.
     */
    private async ensureNoOverlap(
        activityId: string,
        participantId: string,
        roleId: string,
        effectiveFrom: Date | null,
        effectiveTo: Date | null,
        activity: { startDate: Date; endDate: Date | null },
        excludeAssignmentId?: string
    ): Promise<void> {
        const periods = await this.assignmentRepository.findPeriods(activityId, participantId, roleId);

        const overlapping = periods.some(p =>
            p.id !== excludeAssignmentId &&
            participationPeriodsOverlap(activity, p, { effectiveFrom, effectiveTo })
        );

        if (overlapping) {
            throw new Error(
                'This participant is already assigned to this activity with this role during an overlapping period'
            );
        }
    }
}
