import { useState, useEffect, useRef } from 'react';
import { FormField } from '@cloudscape-design/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ParticipantPopulationService } from '../../services/api/population.service';
import { PopulationPicker } from '../bulk-edit/pickers';
import { EntitySelectorWithActions } from '../common/EntitySelectorWithActions';
import { useAuth } from '../../hooks/useAuth';

interface PopulationMembershipManagerProps {
  participantId: string | null; // null when creating new participant
  value: string[]; // Array of population IDs
  onChange: (populationIds: string[]) => void;
  onInitialLoad?: (populationIds: string[]) => void; // Callback when initial populations are loaded
  disabled?: boolean;
}

export function PopulationMembershipManager({
  participantId,
  value,
  onChange,
  onInitialLoad,
  disabled = false,
}: PopulationMembershipManagerProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const hasInitialized = useRef(false);
  const [isRefreshingPopulations, setIsRefreshingPopulations] = useState(false);

  const canAddPopulation = user?.role === 'ADMINISTRATOR';

  const handleRefreshPopulations = async () => {
    setIsRefreshingPopulations(true);
    try {
      await queryClient.invalidateQueries({ queryKey: ['populations'] });
      await queryClient.refetchQueries({ queryKey: ['populations'] });
    } finally {
      setIsRefreshingPopulations(false);
    }
  };

  // Fetch participant's current populations (only if editing existing participant)
  const { data: participantPopulations = [] } = useQuery({
    queryKey: ['participantPopulations', participantId],
    queryFn: () => participantId ? ParticipantPopulationService.getParticipantPopulations(participantId) : Promise.resolve([]),
    enabled: !!participantId,
  });

  // Initialize value from fetched participant populations (only once when editing)
  useEffect(() => {
    if (participantId && participantPopulations.length > 0 && !hasInitialized.current) {
      hasInitialized.current = true;
      const initialIds = participantPopulations.map(pp => pp.populationId);
      // Call onInitialLoad FIRST to update parent's initial state
      if (onInitialLoad) {
        onInitialLoad(initialIds);
      }
      // Then update current value
      onChange(initialIds);
    }
  }, [participantId, participantPopulations, onChange, onInitialLoad]);

  // Reset initialization flag when participant changes
  useEffect(() => {
    hasInitialized.current = false;
  }, [participantId]);

  return (
    <FormField
      label="Populations"
      constraintText="Select one or more populations for this participant"
    >
      <EntitySelectorWithActions
        onRefresh={handleRefreshPopulations}
        addEntityType="population"
        canAdd={canAddPopulation}
        isRefreshing={isRefreshingPopulations}
        entityTypeName="population"
      >
        <PopulationPicker value={value} onChange={onChange} disabled={disabled} />
      </EntitySelectorWithActions>
    </FormField>
  );
}


