-- AlterTable
ALTER TABLE "activities" ADD COLUMN     "notes" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "lastInvalidationTimestamp" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "activities_updatedAt_idx" ON "activities"("updatedAt");

-- CreateIndex
CREATE INDEX "assignments_participantId_roleId_idx" ON "assignments"("participantId", "roleId");

-- CreateIndex
CREATE INDEX "users_lastInvalidationTimestamp_idx" ON "users"("lastInvalidationTimestamp");
