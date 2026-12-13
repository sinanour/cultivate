import { useState, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useParams, useNavigate } from "react-router-dom";
import Container from "@cloudscape-design/components/container";
import Header from "@cloudscape-design/components/header";
import SpaceBetween from "@cloudscape-design/components/space-between";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Box from "@cloudscape-design/components/box";
import Table from "@cloudscape-design/components/table";
import Link from "@cloudscape-design/components/link";
import Spinner from "@cloudscape-design/components/spinner";
import Alert from "@cloudscape-design/components/alert";
import Badge from "@cloudscape-design/components/badge";
import Modal from "@cloudscape-design/components/modal";
import { ActivityService } from "../../services/api/activity.service";
import type { Activity, Assignment } from "../../types";
import { AssignmentService } from "../../services/api/assignment.service";
import { AssignmentForm } from "./AssignmentForm";
import { ActivityVenueHistoryTable } from "./ActivityVenueHistoryTable";
import { ActivityVenueHistoryForm } from "./ActivityVenueHistoryForm";
import { usePermissions } from "../../hooks/usePermissions";
import { useAuth } from "../../hooks/useAuth";
import { ParticipantDisplay } from "../common/ParticipantDisplay";
import { formatDate } from "../../utils/date.utils";
import {
  countCurrentParticipants,
  formatJoinedDate,
  formatLeftDate,
  hasLeftActivity,
  isPastParticipant,
} from "../../utils/assignment-period.utils";
import { renderPopulationBadges } from "../../utils/population-badge.utils";
import { ResponsiveButton } from "../common/ResponsiveButton";
import { PullToRefreshWrapper } from "../common/PullToRefreshWrapper";
import {
  invalidatePageCaches,
  getDetailPageQueryKeys,
} from "../../utils/cache-invalidation.utils";
import ButtonDropdown from "@cloudscape-design/components/button-dropdown";
import { ConfirmationDialog } from "../common/ConfirmationDialog";
import { MergeInitiationModal } from "../merge/MergeInitiationModal";
import styles from "./ActivityDetail.module.scss";

export function ActivityDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { canEdit } = usePermissions();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [isAssignmentFormOpen, setIsAssignmentFormOpen] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState<Assignment | null>(null);
  const [isVenueFormOpen, setIsVenueFormOpen] = useState(false);
  const [editingVenueHistory, setEditingVenueHistory] = useState<{
    id: string;
    venueId: string;
    effectiveFrom: string | null;
  } | null>(null);
  const [error, setError] = useState("");
  const [confirmUpdateStatus, setConfirmUpdateStatus] = useState<string | null>(
    null,
  );
  const [confirmRemoveAssignment, setConfirmRemoveAssignment] = useState<
    string | null
  >(null);
  const [confirmDeleteVenue, setConfirmDeleteVenue] = useState<string | null>(
    null,
  );
  const [confirmDeleteActivity, setConfirmDeleteActivity] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);

  const {
    data: activity,
    isLoading,
    error: loadError,
    refetch,
  } = useQuery({
    queryKey: ["activity", id],
    queryFn: () => ActivityService.getActivity(id!),
    enabled: !!id,
  });

  const { data: assignments = [], refetch: refetchAssignments } = useQuery({
    queryKey: ["activity-participants", id],
    queryFn: () => ActivityService.getActivityParticipants(id!),
    enabled: !!id,
  });

  const {
    data: venueHistory = [],
    isLoading: isLoadingVenues,
    refetch: refetchVenueHistory,
  } = useQuery({
    queryKey: ["activity-venues", id],
    queryFn: () => ActivityService.getActivityVenues(id!),
    enabled: !!id,
  });

  const updateStatusMutation = useMutation({
    mutationFn: (data: {
      id: string;
      status: string;
      startDate?: string;
      endDate?: string | null;
      version: number;
    }) =>
      ActivityService.updateActivity(data.id, {
        status: data.status as Activity["status"],
        startDate: data.startDate,
        endDate: data.endDate,
        version: data.version,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activity", id] });
      queryClient.invalidateQueries({ queryKey: ["activities"] });
      setError("");
    },
    onError: (err: Error) => {
      setError(err.message || "Failed to update activity status");
    },
  });

  const removeAssignmentMutation = useMutation({
    mutationFn: (assignmentId: string) =>
      AssignmentService.removeAssignmentById(id!, assignmentId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["activity-participants", id],
      });
      setError("");
    },
    onError: (err: Error) => {
      setError(err.message || "Failed to remove assignment");
    },
  });

  const addVenueMutation = useMutation({
    mutationFn: (data: { venueId: string; effectiveFrom: string | null }) =>
      ActivityService.addActivityVenue(id!, data.venueId, data.effectiveFrom),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activity-venues", id] });
      setIsVenueFormOpen(false);
      setError("");
    },
    onError: (err: Error) => {
      setError(err.message || "Failed to add venue association");
    },
  });

  const updateVenueMutation = useMutation({
    mutationFn: (data: {
      venueHistoryId: string;
      venueId?: string;
      effectiveFrom?: string | null;
    }) =>
      ActivityService.updateActivityVenue(
        id!,
        data.venueHistoryId,
        data.venueId,
        data.effectiveFrom,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activity-venues", id] });
      setEditingVenueHistory(null);
      setError("");
    },
    onError: (err: Error) => {
      setError(err.message || "Failed to update venue association");
    },
  });

  const deleteVenueMutation = useMutation({
    mutationFn: (venueHistoryId: string) =>
      ActivityService.deleteActivityVenue(id!, venueHistoryId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activity-venues", id] });
      setError("");
    },
    onError: (err: Error) => {
      setError(err.message || "Failed to remove venue association");
    },
  });

  const handleUpdateStatus = (newStatus: string) => {
    setConfirmUpdateStatus(newStatus);
  };

  const handleConfirmUpdateStatus = () => {
    if (confirmUpdateStatus) {
      const updateData: {
        id: string;
        status: string;
        startDate?: string;
        endDate?: string | null;
        version: number;
      } = {
        id: activity!.id,
        status: confirmUpdateStatus,
        version: activity!.version,
      };

      // When marking as COMPLETED or CANCELLED, implicitly set endDate to today if null
      if (
        confirmUpdateStatus === "COMPLETED" ||
        confirmUpdateStatus === "CANCELLED"
      ) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const todayISO = today.toISOString();

        // Set endDate to today if null (converts ongoing to finite)
        if (!activity!.endDate) {
          updateData.endDate = todayISO;
        }

        // For CANCELLED status, also set startDate to today if it's in the future
        if (confirmUpdateStatus === "CANCELLED") {
          const activityStartDate = new Date(activity!.startDate);
          if (activityStartDate > today) {
            updateData.startDate = todayISO;
          }
        }
      }

      updateStatusMutation.mutate(updateData);
      setConfirmUpdateStatus(null);
    }
  };

  const handleRemoveAssignment = (assignmentId: string) => {
    setConfirmRemoveAssignment(assignmentId);
  };

  const handleEditAssignment = (assignmentId: string) => {
    const assignment = assignments.find((a) => a.id === assignmentId);
    if (assignment) {
      setEditingAssignment(assignment);
    }
  };

  const handleConfirmRemoveAssignment = () => {
    if (confirmRemoveAssignment) {
      removeAssignmentMutation.mutate(confirmRemoveAssignment);
      setConfirmRemoveAssignment(null);
    }
  };

  const handleAddVenue = () => {
    setIsVenueFormOpen(true);
  };

  const handleEditVenue = (venueHistoryId: string) => {
    const venueRecord = venueHistory.find((v) => v.id === venueHistoryId);
    if (venueRecord) {
      setEditingVenueHistory({
        id: venueRecord.id,
        venueId: venueRecord.venueId,
        effectiveFrom: venueRecord.effectiveFrom,
      });
    }
  };

  const handleDeleteVenue = (venueHistoryId: string) => {
    setConfirmDeleteVenue(venueHistoryId);
  };

  const handleConfirmDeleteVenue = () => {
    if (confirmDeleteVenue) {
      deleteVenueMutation.mutate(confirmDeleteVenue);
      setConfirmDeleteVenue(null);
    }
  };

  const handleConfirmDeleteActivity = () => {
    ActivityService.deleteActivity(id!)
      .then(() => {
        navigate("/activities");
      })
      .catch((err) => {
        setError(err.message || "Failed to remove activity");
      });
    setConfirmDeleteActivity(false);
  };

  const handleSubmitVenue = async (data: {
    venueId: string;
    effectiveFrom: string | null;
  }) => {
    if (editingVenueHistory) {
      // Update existing venue history
      await updateVenueMutation.mutateAsync({
        venueHistoryId: editingVenueHistory.id,
        venueId: data.venueId,
        effectiveFrom: data.effectiveFrom,
      });
    } else {
    // Add new venue history
      await addVenueMutation.mutateAsync(data);
    }
  };

  // Build dropdown items based on activity status
  const buildDropdownItems = () => {
    if (!activity) return [];

    const items = [];

    // Add lifecycle actions based on current status
    if (activity.status !== "COMPLETED") {
      items.push({
        id: "complete",
        text: "Mark Complete",
        iconName: "status-positive" as const,
      });
    }
    if (activity.status !== "CANCELLED") {
      items.push({
        id: "cancel",
        text: "Cancel Activity",
        iconName: "status-negative" as const,
      });
    }
    if (activity.status !== "ACTIVE") {
      items.push({
        id: "active",
        text: "Set Active",
        iconName: "status-in-progress" as const,
      });
    }

    // Add standard actions
    items.push({ id: "merge", text: "Merge", iconName: "shrink" as const });
    items.push({ id: "delete", text: "Remove", iconName: "remove" as const });

    return items;
  };

  // Handle dropdown item clicks
  const handleItemClick = (itemId: string) => {
    switch (itemId) {
      case "complete":
        handleUpdateStatus("COMPLETED");
        break;
      case "cancel":
        handleUpdateStatus("CANCELLED");
        break;
      case "active":
        handleUpdateStatus("ACTIVE");
        break;
      case "merge":
        setShowMergeModal(true);
        break;
      case "delete":
        setConfirmDeleteActivity(true);
        break;
      default:
        console.warn(`Unknown action: ${itemId}`);
    }
  };

  // Pull-to-refresh handler
  const handlePullToRefresh = useCallback(async () => {
    if (!id) return;

    // Invalidate caches
    await invalidatePageCaches(queryClient, {
      queryKeys: getDetailPageQueryKeys("activity", id),
      clearLocalStorage: false,
    });

    // Trigger refetch of all queries
    await Promise.all([refetch(), refetchAssignments(), refetchVenueHistory()]);
  }, [id, queryClient, refetch, refetchAssignments, refetchVenueHistory]);

  if (isLoading) {
    return (
      <Box textAlign="center" padding="xxl">
        <Spinner size="large" />
      </Box>
    );
  }

  if (loadError || !activity) {
    return (
      <Alert type="error">
        Failed to load activity details.{" "}
        {loadError instanceof Error ? loadError.message : ""}
      </Alert>
    );
  }

  const existingDates = venueHistory.map((v) => v.effectiveFrom);

  // Participants who have left the activity or died are greyed out
  const pastLinkClassNames = (item: Assignment) =>
    isPastParticipant(item, activity) ? { root: styles.pastLink } : undefined;
  const renderText = (item: Assignment, text: string) =>
    isPastParticipant(item, activity) ? (
      <span className={styles.pastText}>{text}</span>
    ) : (
      text
    );

  return (
    <PullToRefreshWrapper onRefresh={handlePullToRefresh}>
      <SpaceBetween size="l">
        {error && (
          <Alert type="error" dismissible onDismiss={() => setError("")}>
            {error}
          </Alert>
        )}

        <Container
          header={
            <Header
              variant="h2"
              actions={
                <SpaceBetween direction="horizontal" size="xs">
                  <ResponsiveButton
                    onClick={() => navigate("/activities")}
                    iconName="arrow-left"
                    mobileIcon="arrow-left"
                    mobileAriaLabel="Back to activities list"
                  >
                    Back to Activities
                  </ResponsiveButton>
                  {canEdit() && (
                    <ButtonDropdown
                      variant="primary"
                      mainAction={{
                        text: "Edit",
                        onClick: () => navigate(`/activities/${id}/edit`),
                      }}
                      items={buildDropdownItems()}
                      onItemClick={({ detail }) => handleItemClick(detail.id)}
                      ariaLabel="Activity actions"
                    />
                  )}
                </SpaceBetween>
              }
            >
              {activity.name}
            </Header>
          }
        >
          <ColumnLayout columns={2} variant="text-grid">
            <div>
              <Box variant="awsui-key-label">Activity Type</Box>
              <div>{activity.activityType?.name || "-"}</div>
            </div>
            <div>
              <Box variant="awsui-key-label">Status</Box>
              <div>
                <SpaceBetween direction="horizontal" size="xs">
                  <Badge
                    color={
                      activity.status === "PLANNED"
                        ? "blue"
                        : activity.status === "ACTIVE"
                          ? "green"
                          : activity.status === "CANCELLED"
                            ? "red"
                            : "grey"
                    }
                  >
                    {activity.status}
                  </Badge>
                  {activity.isOngoing && <Badge color="blue">Ongoing</Badge>}
                </SpaceBetween>
              </div>
            </div>
            <div>
              <Box variant="awsui-key-label">Start Date</Box>
              <div>{formatDate(activity.startDate)}</div>
            </div>
            {activity.endDate && (
              <div>
                <Box variant="awsui-key-label">End Date</Box>
                <div>{formatDate(activity.endDate)}</div>
              </div>
            )}
            <div>
              <Box variant="awsui-key-label">Participants</Box>
              <div>
                {(() => {
                  // Individuals whose participation period includes today
                  // (clamped to the activity's start/end dates)
                  const individualCount = countCurrentParticipants(
                    assignments,
                    activity,
                  );
                  const everCount = new Set(
                    assignments.map((a) => a.participantId),
                  ).size;
                  const additionalCount =
                    (activity as any).additionalParticipantCount ?? 0;
                  const totalCount = individualCount + additionalCount;
                  const pastNote =
                    everCount > individualCount ? (
                      <Box variant="small" color="text-body-secondary">
                        {everCount} over the activity's lifetime
                      </Box>
                    ) : null;

                  if (additionalCount > 0) {
                    return (
                      <SpaceBetween direction="vertical" size="xxs">
                        <div>{individualCount} individually tracked</div>
                        <div>{additionalCount} additional</div>
                        <div>
                          <strong>{totalCount} total</strong>
                        </div>
                        {pastNote}
                      </SpaceBetween>
                    );
                  } else {
                    return (
                      <SpaceBetween direction="vertical" size="xxs">
                        <div>{individualCount}</div>
                        {pastNote}
                      </SpaceBetween>
                    );
                  }
                })()}
              </div>
            </div>
            <div>
              <Box variant="awsui-key-label">Last Updated</Box>
              <div>{formatDate(activity.updatedAt)}</div>
            </div>
          </ColumnLayout>
        </Container>

        {(activity as any).notes && (
          <Container header={<Header variant="h3">Notes</Header>}>
            <div style={{ whiteSpace: "pre-wrap" }}>
              {(activity as any).notes}
            </div>
          </Container>
        )}

        <ActivityVenueHistoryTable
          venueHistory={venueHistory}
          activityStartDate={activity.startDate}
          onEdit={handleEditVenue}
          onDelete={handleDeleteVenue}
          loading={isLoadingVenues}
          header={
            <Header
              variant="h3"
              actions={
                canEdit() && (
                  <ResponsiveButton
                    mobileIcon="add-plus"
                    onClick={handleAddVenue}
                  >
                    Add Venue
                  </ResponsiveButton>
                )
              }
            >
              Venue History
            </Header>
          }
        />

        <Table
          wrapLines={false}
          header={
            <Header
              variant="h3"
              actions={
                canEdit() && (
                  <ResponsiveButton
                    mobileIcon="add-plus"
                    onClick={() => setIsAssignmentFormOpen(true)}
                  >
                    Assign Participant
                  </ResponsiveButton>
                )
              }
            >
              Assigned Participants
            </Header>
          }
          columnDefinitions={[
            {
              id: "participant",
              header: "Participant",
              cell: (item) => {
                // For PII_RESTRICTED users, show participant ID if name is null
                const displayContent = item.participant ? (
                  <ParticipantDisplay
                    participant={item.participant}
                    currentUserRole={user?.role || "READ_ONLY"}
                  />
                ) : user?.role === "PII_RESTRICTED" ? (
                  item.participantId
                ) : (
                  "Unknown"
                );

                return (
                  <>
                    <Link
                      href={`/participants/${item.participantId}`}
                      styleClassNames={pastLinkClassNames(item)}
                    >
                      {isPastParticipant(item, activity) ? (
                        <span className={styles.pastName}>
                          {displayContent}
                        </span>
                      ) : (
                        displayContent
                      )}
                    </Link>
                    {item.participant &&
                      renderPopulationBadges(item.participant.populations)}
                  </>
                );
              },
            },
            {
              id: "ageCohort",
              header: "Age Cohort",
              cell: (item) =>
                renderText(item, item.participant?.ageCohort || "Unknown"),
            },
            {
              id: "email",
              header: "Email",
              cell: (item) =>
                item.participant?.email ? (
                  <Link
                    href={`mailto:${item.participant.email}`}
                    external
                    styleClassNames={pastLinkClassNames(item)}
                  >
                    {item.participant.email}
                  </Link>
                ) : (
                  renderText(item, "-")
                ),
            },
            {
              id: "phone",
              header: "Phone",
              cell: (item) =>
                item.participant?.phone ? (
                  <Link
                    href={`tel:${item.participant.phone}`}
                    external
                    styleClassNames={pastLinkClassNames(item)}
                  >
                    {item.participant.phone}
                  </Link>
                ) : (
                  renderText(item, "-")
                ),
            },
            {
              id: "role",
              header: "Role",
              cell: (item) => renderText(item, item.role?.name || "-"),
            },
            {
              id: "joined",
              header: "Joined",
              cell: (item) => renderText(item, formatJoinedDate(item)),
            },
            {
              id: "left",
              header: "Left",
              cell: (item) => {
                const text = formatLeftDate(item, activity);
                return hasLeftActivity(item, activity) ? (
                  <Badge color="grey">{text}</Badge>
                ) : (
                  renderText(item, text)
                );
              },
            },
            {
              id: "actions",
              header: "Actions",
              minWidth: 160,
              cell: (item) =>
                canEdit() && (
                  <ButtonDropdown
                    variant="normal"
                    expandToViewport
                    mainAction={{
                      text: "Edit",
                      onClick: () => handleEditAssignment(item.id),
                    }}
                    items={[
                      {
                        id: "delete",
                        text: "Remove",
                        iconName: "remove",
                      },
                    ]}
                    onItemClick={() => handleRemoveAssignment(item.id)}
                    ariaLabel="Assignment actions"
                  />
                ),
            },
          ]}
          items={assignments}
          empty={
            <Box textAlign="center" color="inherit">
              <b>No assignments</b>
              <Box padding={{ bottom: "s" }} variant="p" color="inherit">
                No participants are assigned to this activity.
              </Box>
            </Box>
          }
        />

        <Modal
          visible={isAssignmentFormOpen || editingAssignment !== null}
          onDismiss={() => {
            setIsAssignmentFormOpen(false);
            setEditingAssignment(null);
          }}
          header={editingAssignment ? "Edit Assignment" : "Assign Participant"}
        >
          {(isAssignmentFormOpen || editingAssignment) && (
            <AssignmentForm
              activityId={activity.id}
              existingAssignments={assignments}
              onSuccess={() => {
                setIsAssignmentFormOpen(false);
                setEditingAssignment(null);
              }}
              onCancel={() => {
                setIsAssignmentFormOpen(false);
                setEditingAssignment(null);
              }}
              editMode={editingAssignment !== null}
              initialAssignment={editingAssignment}
              activityStartDate={activity.startDate}
              activityEndDate={activity.endDate}
            />
          )}
        </Modal>

        <ActivityVenueHistoryForm
          visible={isVenueFormOpen || editingVenueHistory !== null}
          onDismiss={() => {
            setIsVenueFormOpen(false);
            setEditingVenueHistory(null);
          }}
          onSubmit={handleSubmitVenue}
          existingDates={existingDates}
          loading={addVenueMutation.isPending || updateVenueMutation.isPending}
          editMode={editingVenueHistory !== null}
          initialVenueId={editingVenueHistory?.venueId}
          initialEffectiveFrom={editingVenueHistory?.effectiveFrom}
        />

        {/* Update Status Confirmation */}
        <ConfirmationDialog
          visible={confirmUpdateStatus !== null}
          title="Update Activity Status"
          message={`Update activity status to ${confirmUpdateStatus}?`}
          confirmLabel="Update"
          cancelLabel="Cancel"
          variant="normal"
          onConfirm={handleConfirmUpdateStatus}
          onCancel={() => setConfirmUpdateStatus(null)}
        />

        {/* Remove Assignment Confirmation */}
        <ConfirmationDialog
          visible={confirmRemoveAssignment !== null}
          title="Remove Assignment"
          message="Remove this participant assignment? To record that the participant left the activity instead, edit the assignment and set a Left date."
          confirmLabel="Remove"
          cancelLabel="Cancel"
          variant="destructive"
          onConfirm={handleConfirmRemoveAssignment}
          onCancel={() => setConfirmRemoveAssignment(null)}
        />

        {/* Remove Venue Association Confirmation */}
        <ConfirmationDialog
          visible={confirmDeleteVenue !== null}
          title="Remove Venue Association"
          message="Are you sure you want to remove this venue association?"
          confirmLabel="Remove"
          cancelLabel="Cancel"
          variant="destructive"
          onConfirm={handleConfirmDeleteVenue}
          onCancel={() => setConfirmDeleteVenue(null)}
        />

        {/* Remove Activity Confirmation */}
        <ConfirmationDialog
          visible={confirmDeleteActivity}
          title="Remove Activity"
          message="Are you sure you want to remove this activity? This action cannot be undone."
          confirmLabel="Remove"
          cancelLabel="Cancel"
          variant="destructive"
          onConfirm={handleConfirmDeleteActivity}
          onCancel={() => setConfirmDeleteActivity(false)}
        />

        {/* Merge Initiation Modal */}
        {activity && showMergeModal && (
          <MergeInitiationModal
            entityType="activity"
            currentEntityId={activity.id}
            currentEntityName={activity.name}
            isOpen={showMergeModal}
            onDismiss={() => setShowMergeModal(false)}
            onConfirm={() => {
              setShowMergeModal(false);
              refetch();
            }}
          />
        )}
      </SpaceBetween>
    </PullToRefreshWrapper>
  );
}
