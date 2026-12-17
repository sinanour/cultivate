import type { Assignment } from '../../types';
import { ApiClient } from './api.client';

export interface AssignmentPeriodData {
  /** Joined date (ISO 8601); null = activity start date */
  effectiveFrom?: string | null;
  /** Left date (ISO 8601); null = activity end date (or ongoing) */
  effectiveTo?: string | null;
}

export interface AssignmentUpdateData extends AssignmentPeriodData {
  /** Moves the assignment to another participant, keeping its role, period and notes. */
  participantId?: string;
  roleId?: string;
  notes?: string | null;
}

export class AssignmentService {
  static async getActivityParticipants(activityId: string): Promise<Assignment[]> {
    return ApiClient.get<Assignment[]>(`/activities/${activityId}/participants`);
  }

  static async addParticipant(
    activityId: string,
    participantId: string,
    roleId: string,
    notes?: string,
    period: AssignmentPeriodData = {}
  ): Promise<Assignment> {
    return ApiClient.post<Assignment>(`/activities/${activityId}/participants`, {
      participantId,
      roleId,
      notes,
      effectiveFrom: period.effectiveFrom ?? null,
      effectiveTo: period.effectiveTo ?? null,
    });
  }

  /**
   * Update a specific assignment (participation period) by its ID.
   */
  static async updateAssignmentById(
    activityId: string,
    assignmentId: string,
    data: AssignmentUpdateData
  ): Promise<Assignment> {
    return ApiClient.put<Assignment>(
      `/activities/${activityId}/participants/assignments/${assignmentId}`,
      data
    );
  }

  /**
   * Remove a specific assignment (participation period) by its ID.
   */
  static async removeAssignmentById(activityId: string, assignmentId: string): Promise<void> {
    return ApiClient.delete<void>(`/activities/${activityId}/participants/assignments/${assignmentId}`);
  }

  /**
   * @deprecated Participant-keyed update is ambiguous when a participant has several
   * roles or periods. Use updateAssignmentById.
   */
  static async updateParticipant(
    activityId: string,
    participantId: string,
    roleId?: string,
    notes?: string | null
  ): Promise<Assignment> {
    return ApiClient.put<Assignment>(`/activities/${activityId}/participants/${participantId}`, {
      roleId,
      notes,
    });
  }

  /**
   * @deprecated Participant-keyed update is ambiguous when a participant has several
   * roles or periods. Use updateAssignmentById.
   */
  static async updateAssignment(
    activityId: string,
    participantId: string,
    data: AssignmentUpdateData
  ): Promise<Assignment> {
    return ApiClient.put<Assignment>(`/activities/${activityId}/participants/${participantId}`, data);
  }

  /**
   * Remove a participant from the activity entirely (all roles and periods).
   */
  static async removeParticipant(activityId: string, participantId: string): Promise<void> {
    return ApiClient.delete<void>(`/activities/${activityId}/participants/${participantId}`);
  }
}
