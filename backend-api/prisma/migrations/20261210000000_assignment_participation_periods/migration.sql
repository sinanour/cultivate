-- Participation periods for activity assignments (slowly changing dimension).
-- Existing rows get NULL effectiveFrom/effectiveTo, which means the participant
-- was associated with the activity for its entire duration (no backfill needed).
-- The unique (activityId, participantId, roleId) constraint is dropped so that a
-- participant can leave and later rejoin an activity in the same role; overlap of
-- periods is prevented at the application layer.

-- DropIndex
DROP INDEX "assignments_activityId_participantId_roleId_key";

-- AlterTable
ALTER TABLE "assignments" ADD COLUMN     "effectiveFrom" TIMESTAMP(3),
ADD COLUMN     "effectiveTo" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "assignments_activityId_participantId_roleId_idx" ON "assignments"("activityId", "participantId", "roleId");

-- CreateIndex
CREATE INDEX "assignments_effectiveFrom_idx" ON "assignments"("effectiveFrom");

-- CreateIndex
CREATE INDEX "assignments_effectiveTo_idx" ON "assignments"("effectiveTo");

