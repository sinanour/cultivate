import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Table,
  Box,
  SpaceBetween,
  Header,
  Link,
  ButtonDropdown,
} from '@cloudscape-design/components';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { PopulationService } from '../../services/api/population.service';
import type { Population } from '../../types';
import { PopulationForm } from './PopulationForm';
import { ResponsiveButton } from '../common/ResponsiveButton';
import { useAuth } from '../../hooks/useAuth';
import { ConfirmationDialog } from '../common/ConfirmationDialog';
import { SingleRowActions } from '../bulk-edit/SingleRowActions';
import { useRowContextMenu } from '../bulk-edit/useRowContextMenu';
import { MergeInitiationModal } from '../merge/MergeInitiationModal';

export function PopulationList() {
  const navigate = useNavigate();
  const [selectedPopulation, setSelectedPopulation] = useState<Population | null>(null);
  const [isFormVisible, setIsFormVisible] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Population | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showMergeModal, setShowMergeModal] = useState(false);
  // The record to merge, and the one to merge it into if two were selected.
  const [[mergeSource, mergeDestination], setMergeItems] = useState<Population[]>([]);
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const isAdmin = user?.role === 'ADMINISTRATOR';

  const { data: populations = [], isLoading } = useQuery({
    queryKey: ['populations'],
    queryFn: PopulationService.getPopulations,
  });

  // Looked up by ID, so that removed and merged records drop out of the selection.
  const selectedItems = populations.filter(({ id }) => selectedIds.includes(id));
  const rowMenu = useRowContextMenu<Population>({
    enabled: isAdmin,
    selectedItems,
    onSelect: (items) => setSelectedIds(items.map(({ id }) => id)),
    getId: (item) => item.id,
  });

  const deleteMutation = useMutation({
    mutationFn: PopulationService.deletePopulation,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['populations'] });
    },
  });

  const handleCreate = () => {
    setSelectedPopulation(null);
    setIsCreating(true);
    setIsFormVisible(true);
  };

  const handleEdit = (population: Population) => {
    setSelectedPopulation(population);
    setIsCreating(false);
    setIsFormVisible(true);
  };

  const handleDelete = (population: Population) => {
    setConfirmDelete(population);
  };

  const handleMerge = (items: Population[]) => {
    setMergeItems(items);
    setShowMergeModal(true);
  };

  const handleConfirmDelete = async () => {
    if (confirmDelete) {
      try {
        await deleteMutation.mutateAsync(confirmDelete.id);
        setConfirmDelete(null);
      } catch (error: any) {
        const errorMessage = error.response?.data?.message || 'Failed to remove population';
        alert(errorMessage);
        setConfirmDelete(null);
      }
    }
  };

  const handleFormClose = () => {
    setIsFormVisible(false);
    setSelectedPopulation(null);
  };

  return (
    <SpaceBetween size="l">
      <div {...rowMenu.areaProps}>
        <Table
          onRowContextMenu={rowMenu.onRowContextMenu}
          resizableColumns
          trackBy="id"
          selectionType={isAdmin ? 'multi' : undefined}
          selectedItems={selectedItems}
          onSelectionChange={({ detail }) => setSelectedIds(detail.selectedItems.map(({ id }) => id))}
          ariaLabels={{
            resizerRoleDescription: 'resize button',
            selectionGroupLabel: 'Population selection',
            allItemsSelectionLabel: () => 'Select all populations',
            itemSelectionLabel: (_data, item) => `Select ${item.name}`,
          }}
          wrapLines={false}
          columnDefinitions={[
            {
              id: 'name',
              header: 'Name',
              width: 320,
              cell: (item) => (
                <Link
                  onFollow={(e) => {
                    e.preventDefault();
                    const encodedName = encodeURIComponent(item.name).replace(/%20/g, '+');
                    navigate(`/participants?filter_population=${encodedName}`);
                  }}
                >
                  {item.name}
                </Link>
              ),
              sortingField: 'name',
            },
            {
              id: 'actions',
              header: 'Actions',
              minWidth: 200,
              cell: (item) => (
                isAdmin ? (
                  <ButtonDropdown
                    variant="normal"
                    expandToViewport
                    mainAction={{
                      text: "Edit",
                      onClick: () => handleEdit(item),
                      iconName: "edit",
                    }}
                    items={[
                      { id: "merge", text: "Merge", iconName: "shrink" },
                      { id: "remove", text: "Remove", iconName: "remove" }
                    ]}
                    onItemClick={({ detail }) => {
                      if (detail.id === "merge") handleMerge([item]);
                      if (detail.id === "remove") handleDelete(item);
                    }}
                    ariaLabel={`Edit ${item.name}`}
                  />
                ) : null
              ),
            },
          ]}
          items={populations}
          loading={isLoading}
          loadingText="Loading populations"
          sortingDisabled={false}
          empty={
            <Box textAlign="center" color="inherit">
              <b>No populations</b>
              <Box padding={{ bottom: 's' }} variant="p" color="inherit">
                No populations to display.
              </Box>
            </Box>
          }
          header={
            <Header
              actions={
                isAdmin && (
                  <SpaceBetween direction="horizontal" size="xs">
                    <SingleRowActions
                      contextMenu={rowMenu.menu}
                      selectedItems={selectedItems}
                      noun={['population', 'populations']}
                      onEdit={handleEdit}
                      onMerge={handleMerge}
                      onDelete={handleDelete}
                    />
                    <ResponsiveButton 
                      onClick={handleCreate}
                      mobileIcon="add-plus"
                      mobileAriaLabel="Create new population"
                    >
                      Create Population
                    </ResponsiveButton>
                  </SpaceBetween>
                )
              }
            >
              Populations
            </Header>
          }
        />
      </div>

      {isFormVisible && (
        <PopulationForm
          population={selectedPopulation}
          isCreating={isCreating}
          onClose={handleFormClose}
        />
      )}

      <ConfirmationDialog
        visible={confirmDelete !== null}
        title="Remove Population"
        message={`Are you sure you want to remove "${confirmDelete?.name}"?`}
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete(null)}
      />

      {/* Merge Initiation Modal */}
      {mergeSource && (
        <MergeInitiationModal
          entityType="population"
          currentEntityId={mergeSource.id}
          currentEntityName={mergeSource.name}
          initialDestinationId={mergeDestination?.id}
          isOpen={showMergeModal}
          onDismiss={() => {
            setShowMergeModal(false);
            setMergeItems([]);
          }}
          onConfirm={() => {
            setShowMergeModal(false);
            setMergeItems([]);
            queryClient.invalidateQueries({ queryKey: ['populations'] });
          }}
        />
      )}
    </SpaceBetween>
  );
}
