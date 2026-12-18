import { AssignmentService } from '../../services/assignment.service';
import { AssignmentRepository } from '../../repositories/assignment.repository';
import { ActivityRepository } from '../../repositories/activity.repository';
import { ParticipantRepository } from '../../repositories/participant.repository';
import { RoleRepository } from '../../repositories/role.repository';
import { stub } from '../utils/stub';

jest.mock('../../repositories/assignment.repository');
jest.mock('../../repositories/activity.repository');
jest.mock('../../repositories/participant.repository');
jest.mock('../../repositories/role.repository');

describe('AssignmentService', () => {
    let service: AssignmentService;
    let mockAssignmentRepo: jest.Mocked<AssignmentRepository>;
    let mockActivityRepo: jest.Mocked<ActivityRepository>;
    let mockParticipantRepo: jest.Mocked<ParticipantRepository>;
    let mockRoleRepo: jest.Mocked<RoleRepository>;

    beforeEach(() => {
        mockAssignmentRepo = new AssignmentRepository(stub()) as jest.Mocked<AssignmentRepository>;
        mockActivityRepo = new ActivityRepository(stub()) as jest.Mocked<ActivityRepository>;
        mockParticipantRepo = new ParticipantRepository(stub()) as jest.Mocked<ParticipantRepository>;
        mockRoleRepo = new RoleRepository(stub()) as jest.Mocked<RoleRepository>;

        service = new AssignmentService(mockAssignmentRepo, mockActivityRepo, mockParticipantRepo, mockRoleRepo);
        jest.clearAllMocks();
    });

    describe('getActivityParticipants', () => {
        it('should return participants for activity', async () => {
            const activityId = 'activity-1';
            const mockActivity = { id: activityId, name: 'Workshop', activityTypeId: 'type-1', startDate: new Date(), endDate: null, status: 'ACTIVE', createdAt: new Date(), updatedAt: new Date() };
            const mockAssignments = [
                {
                    id: '1',
                    activityId,
                    participantId: 'p1',
                    roleId: 'role-1',
                    participant: { id: 'p1', name: 'John Doe', email: 'john@example.com', dateOfBirth: null, populations: [] },
                    role: { id: 'role-1', name: 'Participant' },
                    createdAt: new Date(),
                },
            ];

            mockActivityRepo.findById = jest.fn().mockResolvedValue(mockActivity);
            mockAssignmentRepo.findByActivityId = jest.fn().mockResolvedValue(mockAssignments);

            const result = await service.getActivityParticipants(activityId);

            // Expect ageCohort to be added by transformParticipantResponse
            expect(result).toEqual([
                {
                    ...mockAssignments[0],
                    participant: {
                        ...mockAssignments[0].participant,
                        ageCohort: 'Unknown' // null dateOfBirth results in Unknown cohort
                    }
                }
            ]);
        });

        it('should throw error for non-existent activity', async () => {
            mockActivityRepo.findById = jest.fn().mockResolvedValue(null);

            await expect(service.getActivityParticipants('invalid-id')).rejects.toThrow('not found');
        });
    });

    describe('assignParticipant', () => {
        it('should assign participant to activity', async () => {
            const activityId = 'activity-1';
            const input = { participantId: 'p1', roleId: 'role-1' };
            const mockAssignment = { id: '1', activityId, ...input, createdAt: new Date() };
            const mockActivity = { id: activityId, name: 'Workshop', activityTypeId: 'type-1', startDate: new Date('2025-01-01'), endDate: null, status: 'ACTIVE', createdAt: new Date(), updatedAt: new Date() };

            mockActivityRepo.findById = jest.fn().mockResolvedValue(mockActivity);
            mockParticipantRepo.exists = jest.fn().mockResolvedValue(true);
            mockRoleRepo.exists = jest.fn().mockResolvedValue(true);
            mockAssignmentRepo.findPeriods = jest.fn().mockResolvedValue([]);
            mockAssignmentRepo.create = jest.fn().mockResolvedValue(mockAssignment);

            const result = await service.assignParticipant(activityId, input);

            expect(result).toEqual(mockAssignment);
        });

        it('should throw error for non-existent activity', async () => {
            const input = { participantId: 'p1', roleId: 'role-1' };

            mockActivityRepo.findById = jest.fn().mockResolvedValue(null);

            await expect(service.assignParticipant('invalid-activity', input)).rejects.toThrow('Activity not found');
        });

        it('should throw error for non-existent participant', async () => {
            const input = { participantId: 'invalid-p', roleId: 'role-1' };

            mockActivityRepo.findById = jest.fn().mockResolvedValue({ id: 'activity-1', startDate: new Date('2025-01-01'), endDate: null });
            mockParticipantRepo.exists = jest.fn().mockResolvedValue(false);

            await expect(service.assignParticipant('activity-1', input)).rejects.toThrow('Participant not found');
        });

        it('should throw error for non-existent role', async () => {
            const input = { participantId: 'p1', roleId: 'invalid-role' };

            mockActivityRepo.findById = jest.fn().mockResolvedValue({ id: 'activity-1', startDate: new Date('2025-01-01'), endDate: null });
            mockParticipantRepo.exists = jest.fn().mockResolvedValue(true);
            mockRoleRepo.exists = jest.fn().mockResolvedValue(false);

            await expect(service.assignParticipant('activity-1', input)).rejects.toThrow('Role not found');
        });

        it('should throw error for duplicate assignment (both periods span the whole activity)', async () => {
            const activityId = 'activity-1';
            const input = { participantId: 'p1', roleId: 'role-1' };
            const existingAssignment = { id: '1', activityId, ...input, effectiveFrom: null, effectiveTo: null, createdAt: new Date() };
            const mockActivity = { id: activityId, name: 'Workshop', activityTypeId: 'type-1', startDate: new Date('2025-01-01'), endDate: null, status: 'ACTIVE', createdAt: new Date(), updatedAt: new Date() };

            mockActivityRepo.findById = jest.fn().mockResolvedValue(mockActivity);
            mockParticipantRepo.exists = jest.fn().mockResolvedValue(true);
            mockRoleRepo.exists = jest.fn().mockResolvedValue(true);
            mockAssignmentRepo.findPeriods = jest.fn().mockResolvedValue([existingAssignment]);

            await expect(service.assignParticipant(activityId, input)).rejects.toThrow('already assigned');
        });
    });

    describe('participation periods', () => {
        const activityId = 'activity-1';
        const activity = { id: activityId, startDate: new Date('2025-01-01T00:00:00Z'), endDate: new Date('2025-12-31T00:00:00Z') };

        beforeEach(() => {
            mockActivityRepo.findById = jest.fn().mockResolvedValue(activity);
            mockParticipantRepo.exists = jest.fn().mockResolvedValue(true);
            mockRoleRepo.exists = jest.fn().mockResolvedValue(true);
            mockAssignmentRepo.create = jest.fn().mockImplementation(async (data) => ({ id: 'new', ...data }));
            mockAssignmentRepo.updateById = jest.fn().mockImplementation(async (id, data) => ({ id, ...data }));
        });

        it('stores null period bounds by default (whole activity duration)', async () => {
            mockAssignmentRepo.findPeriods = jest.fn().mockResolvedValue([]);

            await service.assignParticipant(activityId, { participantId: 'p1', roleId: 'role-1' });

            expect(mockAssignmentRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({ effectiveFrom: null, effectiveTo: null })
            );
        });

        it('allows rejoining in the same role for a non-overlapping period', async () => {
            mockAssignmentRepo.findPeriods = jest.fn().mockResolvedValue([
                { id: 'a1', effectiveFrom: null, effectiveTo: new Date('2025-03-31T00:00:00Z') },
            ]);

            await service.assignParticipant(activityId, {
                participantId: 'p1',
                roleId: 'role-1',
                effectiveFrom: '2025-06-01T00:00:00.000Z',
            });

            expect(mockAssignmentRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({ effectiveFrom: new Date('2025-06-01T00:00:00Z'), effectiveTo: null })
            );
        });

        it('rejects an overlapping period for the same participant and role', async () => {
            mockAssignmentRepo.findPeriods = jest.fn().mockResolvedValue([
                { id: 'a1', effectiveFrom: null, effectiveTo: new Date('2025-03-31T00:00:00Z') },
            ]);

            await expect(service.assignParticipant(activityId, {
                participantId: 'p1',
                roleId: 'role-1',
                effectiveFrom: '2025-03-31T00:00:00.000Z',
            })).rejects.toThrow('overlapping period');
        });

        it('rejects a joined date after the left date', async () => {
            mockAssignmentRepo.findPeriods = jest.fn().mockResolvedValue([]);

            await expect(service.assignParticipant(activityId, {
                participantId: 'p1',
                roleId: 'role-1',
                effectiveFrom: '2025-05-01T00:00:00.000Z',
                effectiveTo: '2025-04-01T00:00:00.000Z',
            })).rejects.toThrow('on or before the left date');
        });

        it('rejects dates outside the activity lifetime', async () => {
            mockAssignmentRepo.findPeriods = jest.fn().mockResolvedValue([]);

            await expect(service.assignParticipant(activityId, {
                participantId: 'p1',
                roleId: 'role-1',
                effectiveFrom: '2024-12-01T00:00:00.000Z',
            })).rejects.toThrow('before the activity start date');

            await expect(service.assignParticipant(activityId, {
                participantId: 'p1',
                roleId: 'role-1',
                effectiveTo: '2026-01-15T00:00:00.000Z',
            })).rejects.toThrow('after the activity end date');
        });

        it('updates a specific assignment by ID, ignoring its own period in the overlap check', async () => {
            const existing = { id: 'a1', activityId, participantId: 'p1', roleId: 'role-1', effectiveFrom: null, effectiveTo: null };
            mockAssignmentRepo.findById = jest.fn().mockResolvedValue(existing);
            mockAssignmentRepo.findPeriods = jest.fn().mockResolvedValue([existing]);

            await service.updateAssignmentById(activityId, 'a1', { effectiveTo: '2025-06-30T00:00:00.000Z' });

            expect(mockAssignmentRepo.updateById).toHaveBeenCalledWith('a1', expect.objectContaining({
                effectiveTo: new Date('2025-06-30T00:00:00Z'),
                effectiveFrom: undefined,
            }));
        });

        describe('changing the participant', () => {
            const existing = { id: 'a1', activityId, participantId: 'p1', roleId: 'role-1', effectiveFrom: null, effectiveTo: null };
            beforeEach(() => {
                mockAssignmentRepo.findById = jest.fn().mockResolvedValue(existing);
                mockParticipantRepo.exists = jest.fn().mockResolvedValue(true);
            });

            it('moves the assignment to the new participant, checking overlaps against their periods', async () => {
                mockAssignmentRepo.findPeriods = jest.fn().mockResolvedValue([]);

                await service.updateAssignmentById(activityId, 'a1', { participantId: 'p2' });

                expect(mockParticipantRepo.exists).toHaveBeenCalledWith('p2');
                expect(mockAssignmentRepo.findPeriods).toHaveBeenCalledWith(activityId, 'p2', 'role-1');
                expect(mockAssignmentRepo.updateById).toHaveBeenCalledWith('a1', expect.objectContaining({ participantId: 'p2', roleId: undefined }));
            });

            it('rejects a participant who does not exist', async () => {
                mockParticipantRepo.exists = jest.fn().mockResolvedValue(false);

                await expect(service.updateAssignmentById(activityId, 'a1', { participantId: 'missing' })).rejects.toThrow('Participant not found');
                expect(mockAssignmentRepo.updateById).not.toHaveBeenCalled();
            });

            it('rejects a participant who already has an overlapping period in the role', async () => {
                mockAssignmentRepo.findPeriods = jest.fn().mockResolvedValue([
                    { id: 'a2', activityId, participantId: 'p2', roleId: 'role-1', effectiveFrom: null, effectiveTo: null },
                ]);

                await expect(service.updateAssignmentById(activityId, 'a1', { participantId: 'p2' })).rejects.toThrow('already assigned');
                expect(mockAssignmentRepo.updateById).not.toHaveBeenCalled();
            });

            it('does not look up the participant when it stays the same', async () => {
                mockAssignmentRepo.findPeriods = jest.fn().mockResolvedValue([existing]);

                await service.updateAssignmentById(activityId, 'a1', { participantId: 'p1', notes: 'x' });

                expect(mockParticipantRepo.exists).not.toHaveBeenCalled();
                expect(mockAssignmentRepo.updateById).toHaveBeenCalledWith('a1', expect.objectContaining({ participantId: undefined, notes: 'x' }));
            });
        });

        it('rejects updating an assignment that belongs to another activity', async () => {
            mockAssignmentRepo.findById = jest.fn().mockResolvedValue({ id: 'a1', activityId: 'other' });

            await expect(service.updateAssignmentById(activityId, 'a1', { notes: 'x' })).rejects.toThrow('Assignment not found');
        });

        it('removes a specific assignment by ID', async () => {
            mockAssignmentRepo.findById = jest.fn().mockResolvedValue({ id: 'a1', activityId });
            mockAssignmentRepo.deleteById = jest.fn().mockResolvedValue(undefined);

            await service.removeAssignmentById(activityId, 'a1');

            expect(mockAssignmentRepo.deleteById).toHaveBeenCalledWith('a1');
        });
    });

    describe('removeParticipant', () => {
        it('should remove participant from activity', async () => {
            const activityId = 'activity-1';
            const participantId = 'p1';
            const mockActivity = { id: activityId, name: 'Workshop', activityTypeId: 'type-1', startDate: new Date(), endDate: null, status: 'ACTIVE', createdAt: new Date(), updatedAt: new Date() };

            mockActivityRepo.findById = jest.fn().mockResolvedValue(mockActivity);
            mockParticipantRepo.exists = jest.fn().mockResolvedValue(true);
            mockAssignmentRepo.delete = jest.fn().mockResolvedValue(undefined);

            await service.removeParticipant(activityId, participantId);

            expect(mockAssignmentRepo.delete).toHaveBeenCalledWith(activityId, participantId);
        });

        it('should throw error for non-existent activity', async () => {
            mockActivityRepo.findById = jest.fn().mockResolvedValue(null);

            await expect(service.removeParticipant('invalid-activity', 'p1')).rejects.toThrow('not found');
        });

        it('should throw error for non-existent participant', async () => {
            const mockActivity = { id: 'activity-1', name: 'Workshop', activityTypeId: 'type-1', startDate: new Date(), endDate: null, status: 'ACTIVE', createdAt: new Date(), updatedAt: new Date() };

            mockActivityRepo.findById = jest.fn().mockResolvedValue(mockActivity);
            mockParticipantRepo.exists = jest.fn().mockResolvedValue(false);

            await expect(service.removeParticipant('activity-1', 'invalid-p')).rejects.toThrow('not found');
        });
    });
});
