import { useState, useEffect, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Form from '@cloudscape-design/components/form';
import FormField from '@cloudscape-design/components/form-field';
import Select from '@cloudscape-design/components/select';
import Textarea from '@cloudscape-design/components/textarea';
import Button from '@cloudscape-design/components/button';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Alert from '@cloudscape-design/components/alert';
import type { Assignment } from '../../types';
import { AssignmentService } from '../../services/api/assignment.service';
import { ParticipantService } from '../../services/api/participant.service';
import { ParticipantRoleService } from '../../services/api/participant-role.service';
import { AsyncEntitySelect } from '../common/AsyncEntitySelect';
import { EntitySelectorWithActions } from '../common/EntitySelectorWithActions';
import { useAuth } from '../../hooks/useAuth';
import { AssignmentPeriodFields } from './AssignmentPeriodFields';
import { formatDate } from '../../utils/date.utils';
import { validateAssignmentPeriod, toApiDate } from '../../utils/assignment-period.utils';

interface AssignmentFormProps {
  activityId: string;
  existingAssignments: Assignment[];
  onSuccess: () => void;
  onCancel: () => void;
  editMode?: boolean;
  /** The assignment (participation period) being edited, when editMode is true */
  initialAssignment?: Assignment | null;
  activityStartDate?: string | null;
  activityEndDate?: string | null;
}

export function AssignmentForm({
  activityId,
  existingAssignments,
  onSuccess,
  onCancel,
  editMode = false,
  initialAssignment,
  activityStartDate,
  activityEndDate,
}: AssignmentFormProps) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [participantId, setParticipantId] = useState('');
  const [roleId, setRoleId] = useState('');
  const [notes, setNotes] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [effectiveTo, setEffectiveTo] = useState('');
  const [effectiveFromError, setEffectiveFromError] = useState('');
  const [effectiveToError, setEffectiveToError] = useState('');
  
  const [participantError, setParticipantError] = useState('');
  const [roleError, setRoleError] = useState('');
  const [error, setError] = useState('');
  const [isRefreshingParticipants, setIsRefreshingParticipants] = useState(false);
  const [isRefreshingRoles, setIsRefreshingRoles] = useState(false);

  const { data: roles = [], refetch: refetchRoles } = useQuery({
    queryKey: ['participantRoles'],
    queryFn: () => ParticipantRoleService.getRoles(),
  });

  const roleOptions = roles.map((r) => ({
    label: r.name,
    value: r.id,
  }));

  // Initialize form with edit values
  useEffect(() => {
    if (editMode && initialAssignment) {
      setParticipantId(initialAssignment.participantId);
      setRoleId(initialAssignment.roleId);
      setNotes(initialAssignment.notes || '');
      setEffectiveFrom(formatDate(initialAssignment.effectiveFrom));
      setEffectiveTo(formatDate(initialAssignment.effectiveTo));
    } else {
      setParticipantId('');
      setRoleId('');
      setNotes('');
      setEffectiveFrom('');
      setEffectiveTo('');
    }
    setError('');
    setParticipantError('');
    setRoleError('');
    setEffectiveFromError('');
    setEffectiveToError('');
  }, [editMode, initialAssignment]);

  const handleRefreshParticipants = async () => {
    setIsRefreshingParticipants(true);
    try {
      await queryClient.invalidateQueries({ queryKey: ['participants'] });
    } finally {
      setIsRefreshingParticipants(false);
    }
  };

  const handleRefreshRoles = async () => {
    setIsRefreshingRoles(true);
    try {
      await refetchRoles();
    } finally {
      setIsRefreshingRoles(false);
    }
  };

  const canAddParticipant = user?.role === 'ADMINISTRATOR' || user?.role === 'EDITOR';
  const canAddRole = user?.role === 'ADMINISTRATOR';

  const assignMutation = useMutation({
    mutationFn: (data: {
      activityId: string;
      participantId: string;
      roleId: string;
      notes?: string;
      effectiveFrom: string | null;
      effectiveTo: string | null;
    }) => AssignmentService.addParticipant(data.activityId, data.participantId, data.roleId, data.notes, {
      effectiveFrom: data.effectiveFrom,
      effectiveTo: data.effectiveTo,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['activity-participants', activityId] });
      onSuccess();
    },
    onError: (err: Error) => {
      setError(err.message || 'Failed to assign participant');
    },
  });

  const updateMutation = useMutation({
    mutationFn: (data: {
      activityId: string;
      assignmentId: string;
      roleId?: string;
      notes?: string | null;
      effectiveFrom: string | null;
      effectiveTo: string | null;
    }) => AssignmentService.updateAssignmentById(data.activityId, data.assignmentId, {
      roleId: data.roleId,
      notes: data.notes,
      effectiveFrom: data.effectiveFrom,
      effectiveTo: data.effectiveTo,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['activity-participants', activityId] });
      onSuccess();
    },
    onError: (err: Error) => {
      setError(err.message || 'Failed to update assignment');
    },
  });

  const validateParticipant = (value: string): boolean => {
    if (!value) {
      setParticipantError('Participant is required');
      return false;
    }
    setParticipantError('');
    return true;
  };

  const validateRole = (value: string): boolean => {
    if (!value) {
      setRoleError('Role is required');
      return false;
    }
    setRoleError('');
    return true;
  };

  const checkPeriod = (): boolean => {
    const periodErrors = validateAssignmentPeriod(
      { participantId, roleId, effectiveFrom, effectiveTo },
      existingAssignments,
      { startDate: activityStartDate, endDate: activityEndDate },
      editMode ? initialAssignment?.id : null
    );
    setEffectiveFromError(periodErrors.effectiveFrom || '');
    setEffectiveToError(periodErrors.effectiveTo || '');
    if (periodErrors.duplicate) {
      setError(periodErrors.duplicate);
    }
    return !periodErrors.effectiveFrom && !periodErrors.effectiveTo && !periodErrors.duplicate;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    const isParticipantValid = validateParticipant(participantId);
    const isRoleValid = validateRole(roleId);

    if (!isParticipantValid || !isRoleValid) {
      return;
    }

    if (!checkPeriod()) {
      return;
    }

    if (editMode && initialAssignment) {
      // Update this specific assignment (participation period)
      updateMutation.mutate({
        activityId,
        assignmentId: initialAssignment.id,
        roleId,
        notes: notes.trim() || null,
        effectiveFrom: toApiDate(effectiveFrom),
        effectiveTo: toApiDate(effectiveTo),
      });
    } else {
      // Create new assignment
      assignMutation.mutate({
        activityId,
        participantId,
        roleId,
        notes: notes.trim() || undefined,
        effectiveFrom: toApiDate(effectiveFrom),
        effectiveTo: toApiDate(effectiveTo),
      });
    }
  };

  const isSubmitting = assignMutation.isPending || updateMutation.isPending;

  return (
    <form onSubmit={handleSubmit}>
      <Form
        actions={
          <SpaceBetween direction="horizontal" size="xs">
            <Button variant="link" onClick={onCancel} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button variant="primary" loading={isSubmitting} disabled={isSubmitting} formAction="submit">
              {editMode ? "Save" : "Assign"}
            </Button>
          </SpaceBetween>
        }
      >
        <SpaceBetween size="l">
          {error && (
            <Alert type="error" dismissible onDismiss={() => setError('')}>
              {error}
            </Alert>
          )}
          <FormField label="Participant" errorText={participantError} constraintText="Required">
            <EntitySelectorWithActions
              onRefresh={handleRefreshParticipants}
              addEntityUrl="/participants/new"
              canAdd={canAddParticipant}
              isRefreshing={isRefreshingParticipants}
              entityTypeName="participant"
            >
              <AsyncEntitySelect
                value={participantId}
                onChange={(value) => {
                  setParticipantId(value);
                  if (participantError) validateParticipant(value);
                }}
                entityType="participant"
                fetchFunction={async (params) => {
                  return await ParticipantService.getParticipantsFlexible({
                    page: params.page,
                    limit: params.limit,
                    geographicAreaId: params.geographicAreaId,
                    filter: params.filter,
                    fields: params.fields
                  });
                }}
                fetchByIdFunction={async (id: string) => {
                  return await ParticipantService.getParticipantById(id);
                }}
                formatOption={(p) => ({
                  value: p.id,
                  label: p.name,
                  description: p.email || undefined,
                })}
                placeholder="Search for a participant"
                disabled={isSubmitting || editMode} // Disable in edit mode - can't change participant
                invalid={!!participantError}
                ariaLabel="Select participant"
              />
            </EntitySelectorWithActions>
          </FormField>
          <FormField label="Role" errorText={roleError} constraintText="Required">
            <EntitySelectorWithActions
              onRefresh={handleRefreshRoles}
              addEntityType="participantRole"
              canAdd={canAddRole}
              isRefreshing={isRefreshingRoles}
              entityTypeName="role"
            >
              <Select
                selectedOption={roleOptions.find((o) => o.value === roleId) || null}
                onChange={({ detail }) => {
                  setRoleId(detail.selectedOption.value || '');
                  if (roleError) validateRole(detail.selectedOption.value || '');
                }}
                options={roleOptions}
                placeholder="Select a role"
                disabled={isSubmitting}
                empty="No roles available"
              />
            </EntitySelectorWithActions>
          </FormField>
          <AssignmentPeriodFields
            effectiveFrom={effectiveFrom}
            effectiveTo={effectiveTo}
            onEffectiveFromChange={(value) => {
              setEffectiveFrom(value);
              setEffectiveFromError('');
            }}
            onEffectiveToChange={(value) => {
              setEffectiveTo(value);
              setEffectiveToError('');
            }}
            activityStartDate={activityStartDate}
            activityEndDate={activityEndDate}
            effectiveFromError={effectiveFromError}
            effectiveToError={effectiveToError}
            disabled={isSubmitting}
          />
          <FormField label="Notes" constraintText="Optional">
            <Textarea
              value={notes}
              onChange={({ detail }) => setNotes(detail.value)}
              placeholder="Enter any notes about this assignment"
              disabled={isSubmitting}
              rows={3}
            />
          </FormField>
        </SpaceBetween>
      </Form>
    </form>
  );
}
