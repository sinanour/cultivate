import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Table from '@cloudscape-design/components/table';
import Box from '@cloudscape-design/components/box';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Header from '@cloudscape-design/components/header';
import Badge from '@cloudscape-design/components/badge';
import Modal from '@cloudscape-design/components/modal';
import Alert from '@cloudscape-design/components/alert';
import Link from '@cloudscape-design/components/link';
import ButtonDropdown, { type ButtonDropdownProps } from '@cloudscape-design/components/button-dropdown';
import type { ActivityType } from '../../types';
import { ActivityTypeService } from '../../services/api/activity-type.service';
import { ActivityTypeForm } from './ActivityTypeForm';
import { ResponsiveButton } from '../common/ResponsiveButton';
import { usePermissions } from '../../hooks/usePermissions';
import { ConfirmationDialog } from '../common/ConfirmationDialog';
import { SingleRowActions } from '../bulk-edit/SingleRowActions';
import { useRowContextMenu } from '../bulk-edit/useRowContextMenu';
import { MergeInitiationModal } from '../merge/MergeInitiationModal';
import { NoWrap } from '../common/NoWrap';

export function ActivityTypeList() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { canCreate, canEdit } = usePermissions();
  const [selectedType, setSelectedType] = useState<ActivityType | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<ActivityType | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showMergeModal, setShowMergeModal] = useState(false);
  // The record to merge, and the one to merge it into if two were selected.
  const [[mergeSource, mergeDestination], setMergeItems] = useState<ActivityType[]>([]);

  const { data: activityTypes = [], isLoading } = useQuery({
    queryKey: ['activityTypes'],
    queryFn: () => ActivityTypeService.getActivityTypes(),
  });

  // Group activity types by category
  // const groupedTypes = activityTypes.reduce((acc, type) => {
  //   const categoryName = type.activityCategory?.name || 'Uncategorized';
  //   if (!acc[categoryName]) {
  //     acc[categoryName] = [];
  //   }
  //   acc[categoryName].push(type);
  //   return acc;
  // }, {} as Record<string, ActivityType[]>);

  // Looked up by ID, so that removed and merged records drop out of the selection.
  const selectedItems = activityTypes.filter(({ id }) => selectedIds.includes(id));
  const rowMenu = useRowContextMenu<ActivityType>({
    enabled: canEdit() && canCreate(),
    selectedItems,
    onSelect: (items) => setSelectedIds(items.map(({ id }) => id)),
    getId: (item) => item.id,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => ActivityTypeService.deleteActivityType(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['activityTypes'] });
      setDeleteError('');
    },
    onError: (error: Error) => {
      setDeleteError(error.message || 'Failed to remove activity type. It may be referenced by activities.');
    },
  });

  const handleEdit = (type: ActivityType) => {
    setSelectedType(type);
    setIsFormOpen(true);
  };

  const handleCreate = () => {
    setSelectedType(null);
    setIsFormOpen(true);
  };

  const handleDelete = (type: ActivityType) => {
    setConfirmDelete(type);
  };

  const handleMerge = (items: ActivityType[]) => {
    setMergeItems(items);
    setShowMergeModal(true);
  };

  const handleConfirmDelete = () => {
    if (confirmDelete) {
      deleteMutation.mutate(confirmDelete.id);
      setConfirmDelete(null);
    }
  };

  const handleFormClose = () => {
    setIsFormOpen(false);
    setSelectedType(null);
  };

  return (
    <SpaceBetween size="l">
      {deleteError && (
        <Alert
          type="error"
          dismissible
          onDismiss={() => setDeleteError('')}
        >
          {deleteError}
        </Alert>
      )}
      <div {...rowMenu.areaProps}>
        <Table
          onRowContextMenu={rowMenu.onRowContextMenu}
          resizableColumns
          trackBy="id"
          selectionType={canEdit() ? 'multi' : undefined}
          selectedItems={selectedItems}
          onSelectionChange={({ detail }) => setSelectedIds(detail.selectedItems.map(({ id }) => id))}
          ariaLabels={{
            resizerRoleDescription: 'resize button',
            selectionGroupLabel: 'Activity type selection',
            allItemsSelectionLabel: () => 'Select all activity types',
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
                    navigate(`/activities?filter_activityType=${encodedName}`);
                  }}
                >
                  {item.name}
                </Link>
              ),
              sortingField: 'name',
            },
            {
              id: 'category',
              header: 'Category',
              width: 240,
              cell: (item) => item.activityCategory?.name || 'Uncategorized',
              sortingField: 'activityCategory.name',
            },
            {
              id: 'type',
              header: 'Type',
              width: 160,
              cell: (item) => (
                <NoWrap>
                  <Badge color={item.isPredefined ? 'blue' : 'grey'}>
                    {item.isPredefined ? 'Predefined' : 'Custom'}
                  </Badge>
                </NoWrap>
              ),
            },
            {
              id: 'actions',
              header: 'Actions',
              minWidth: 200,
              cell: (item) => {
                if (!canEdit()) return null;

                // Build items array based on whether item is predefined
                const items: ButtonDropdownProps.Items = item.isPredefined
                  ? [{ id: "merge", text: "Merge", iconName: "shrink" }]
                  : [
                    { id: "merge", text: "Merge", iconName: "shrink" },
                    { id: "remove", text: "Remove", iconName: "remove" }
                  ];

                // Always show ButtonDropdown since Merge is always available
                return (
                  <ButtonDropdown
                    variant="normal"
                    expandToViewport
                    mainAction={{
                      text: "Edit",
                      onClick: () => handleEdit(item),
                      iconName: "edit"
                    }}
                    items={items}
                    onItemClick={({ detail }) => {
                      if (detail.id === "merge") handleMerge([item]);
                      if (detail.id === "remove") handleDelete(item);
                    }}
                    ariaLabel={`Edit ${item.name}`}
                  />
                );
              },
            },
          ]}
          items={activityTypes}
          loading={isLoading}
          loadingText="Loading activity types"
          empty={
            <Box textAlign="center" color="inherit">
              <b>No activity types</b>
              <Box padding={{ bottom: 's' }} variant="p" color="inherit">
                No activity types to display.
              </Box>
              {canCreate() && (
                <ResponsiveButton 
                  onClick={handleCreate}
                  mobileIcon="add-plus"
                  mobileAriaLabel="Create new activity type"
                >
                  Create activity type
                </ResponsiveButton>
              )}
            </Box>
          }
          header={
            <Header
              counter={`(${activityTypes.length})`}
              actions={
                canCreate() && (
                  <SpaceBetween direction="horizontal" size="xs">
                    <SingleRowActions
                      contextMenu={rowMenu.menu}
                      selectedItems={selectedItems}
                      noun={['activity type', 'activity types']}
                      onEdit={handleEdit}
                      onMerge={handleMerge}
                      onDelete={handleDelete}
                      deleteDisabledReason={(type) => (type.isPredefined ? 'Predefined activity types cannot be removed' : undefined)}
                    />
                    <ResponsiveButton 
                      onClick={handleCreate}
                      mobileIcon="add-plus"
                      mobileAriaLabel="Create new activity type"
                    >
                      Create activity type
                    </ResponsiveButton>
                  </SpaceBetween>
                )
              }
            >
              Activity Types
            </Header>
          }
        />
      </div>
      <Modal
        visible={isFormOpen}
        onDismiss={handleFormClose}
        header={selectedType ? 'Edit Activity Type' : 'Create Activity Type'}
      >
        {isFormOpen && (
          <ActivityTypeForm
            activityType={selectedType}
            onSuccess={handleFormClose}
            onCancel={handleFormClose}
          />
        )}
      </Modal>
      <ConfirmationDialog
        visible={confirmDelete !== null}
        title="Remove Activity Type"
        message={`Are you sure you want to remove "${confirmDelete?.name}"?`}
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete(null)}
      />

      {/* Merge Initiation Modal */}
      {mergeSource && (
        <MergeInitiationModal
          entityType="activityType"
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
            queryClient.invalidateQueries({ queryKey: ['activityTypes'] });
          }}
        />
      )}
    </SpaceBetween>
  );
}
