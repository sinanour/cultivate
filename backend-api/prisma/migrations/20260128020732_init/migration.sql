-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMINISTRATOR', 'EDITOR', 'READ_ONLY');

-- CreateEnum
CREATE TYPE "AuthorizationRuleType" AS ENUM ('ALLOW', 'DENY');

-- CreateEnum
CREATE TYPE "AreaType" AS ENUM ('NEIGHBOURHOOD', 'COMMUNITY', 'CITY', 'CLUSTER', 'COUNTY', 'PROVINCE', 'STATE', 'COUNTRY', 'CONTINENT', 'HEMISPHERE', 'WORLD');

-- CreateEnum
CREATE TYPE "VenueType" AS ENUM ('PUBLIC_BUILDING', 'PRIVATE_RESIDENCE');

-- CreateEnum
CREATE TYPE "ActivityStatus" AS ENUM ('PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "displayName" TEXT,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_geographic_authorizations" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "geographicAreaId" TEXT NOT NULL,
    "ruleType" "AuthorizationRuleType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,

    CONSTRAINT "user_geographic_authorizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isPredefined" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "activity_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_types" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "activityCategoryId" TEXT NOT NULL,
    "isPredefined" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "activity_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "populations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "populations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participant_populations" (
    "id" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "populationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "participant_populations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "geographic_areas" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "areaType" "AreaType" NOT NULL,
    "parentGeographicAreaId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "geographic_areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "venues" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "geographicAreaId" TEXT NOT NULL,
    "latitude" DECIMAL(10,8),
    "longitude" DECIMAL(11,8),
    "venueType" "VenueType",
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "venues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participants" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "notes" TEXT,
    "dateOfBirth" TIMESTAMP(3),
    "dateOfRegistration" TIMESTAMP(3),
    "nickname" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participant_address_history" (
    "id" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "venueId" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "participant_address_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activities" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "activityTypeId" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "status" "ActivityStatus" NOT NULL DEFAULT 'PLANNED',
    "additionalParticipantCount" INTEGER,
    "createdBy" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_venue_history" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "venueId" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_venue_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assignments" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "actionType" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "user_geographic_authorizations_userId_idx" ON "user_geographic_authorizations"("userId");

-- CreateIndex
CREATE INDEX "user_geographic_authorizations_geographicAreaId_idx" ON "user_geographic_authorizations"("geographicAreaId");

-- CreateIndex
CREATE UNIQUE INDEX "user_geographic_authorizations_userId_geographicAreaId_key" ON "user_geographic_authorizations"("userId", "geographicAreaId");

-- CreateIndex
CREATE UNIQUE INDEX "activity_categories_name_key" ON "activity_categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "activity_types_name_key" ON "activity_types"("name");

-- CreateIndex
CREATE INDEX "activity_types_activityCategoryId_idx" ON "activity_types"("activityCategoryId");

-- CreateIndex
CREATE UNIQUE INDEX "roles_name_key" ON "roles"("name");

-- CreateIndex
CREATE UNIQUE INDEX "populations_name_key" ON "populations"("name");

-- CreateIndex
CREATE INDEX "participant_populations_participantId_idx" ON "participant_populations"("participantId");

-- CreateIndex
CREATE INDEX "participant_populations_populationId_idx" ON "participant_populations"("populationId");

-- CreateIndex
CREATE UNIQUE INDEX "participant_populations_participantId_populationId_key" ON "participant_populations"("participantId", "populationId");

-- CreateIndex
CREATE INDEX "geographic_areas_parentGeographicAreaId_idx" ON "geographic_areas"("parentGeographicAreaId");

-- CreateIndex
CREATE INDEX "venues_geographicAreaId_idx" ON "venues"("geographicAreaId");

-- CreateIndex
CREATE INDEX "venues_name_idx" ON "venues"("name");

-- CreateIndex
CREATE INDEX "venues_address_idx" ON "venues"("address");

-- CreateIndex
CREATE INDEX "venues_latitude_longitude_idx" ON "venues"("latitude", "longitude");

-- CreateIndex
CREATE UNIQUE INDEX "participants_email_key" ON "participants"("email");

-- CreateIndex
CREATE INDEX "participants_email_idx" ON "participants"("email");

-- CreateIndex
CREATE INDEX "participants_name_idx" ON "participants"("name");

-- CreateIndex
CREATE INDEX "participant_address_history_participantId_idx" ON "participant_address_history"("participantId");

-- CreateIndex
CREATE INDEX "participant_address_history_venueId_idx" ON "participant_address_history"("venueId");

-- CreateIndex
CREATE INDEX "participant_address_history_effectiveFrom_idx" ON "participant_address_history"("effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "participant_address_history_participantId_effectiveFrom_key" ON "participant_address_history"("participantId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "activities_activityTypeId_idx" ON "activities"("activityTypeId");

-- CreateIndex
CREATE INDEX "activities_status_idx" ON "activities"("status");

-- CreateIndex
CREATE INDEX "activities_startDate_idx" ON "activities"("startDate");

-- CreateIndex
CREATE INDEX "activities_endDate_idx" ON "activities"("endDate");

-- CreateIndex
CREATE INDEX "activity_venue_history_activityId_idx" ON "activity_venue_history"("activityId");

-- CreateIndex
CREATE INDEX "activity_venue_history_venueId_idx" ON "activity_venue_history"("venueId");

-- CreateIndex
CREATE INDEX "activity_venue_history_effectiveFrom_idx" ON "activity_venue_history"("effectiveFrom");

-- CreateIndex
CREATE INDEX "activity_venue_history_activityId_effectiveFrom_idx" ON "activity_venue_history"("activityId", "effectiveFrom" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "activity_venue_history_activityId_effectiveFrom_key" ON "activity_venue_history"("activityId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "assignments_activityId_idx" ON "assignments"("activityId");

-- CreateIndex
CREATE INDEX "assignments_participantId_idx" ON "assignments"("participantId");

-- CreateIndex
CREATE INDEX "assignments_roleId_idx" ON "assignments"("roleId");

-- CreateIndex
CREATE UNIQUE INDEX "assignments_activityId_participantId_roleId_key" ON "assignments"("activityId", "participantId", "roleId");

-- CreateIndex
CREATE INDEX "audit_logs_userId_idx" ON "audit_logs"("userId");

-- CreateIndex
CREATE INDEX "audit_logs_timestamp_idx" ON "audit_logs"("timestamp");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_idx" ON "audit_logs"("entityType");

-- AddForeignKey
ALTER TABLE "user_geographic_authorizations" ADD CONSTRAINT "user_geographic_authorizations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_geographic_authorizations" ADD CONSTRAINT "user_geographic_authorizations_geographicAreaId_fkey" FOREIGN KEY ("geographicAreaId") REFERENCES "geographic_areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_geographic_authorizations" ADD CONSTRAINT "user_geographic_authorizations_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_types" ADD CONSTRAINT "activity_types_activityCategoryId_fkey" FOREIGN KEY ("activityCategoryId") REFERENCES "activity_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_populations" ADD CONSTRAINT "participant_populations_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "participants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_populations" ADD CONSTRAINT "participant_populations_populationId_fkey" FOREIGN KEY ("populationId") REFERENCES "populations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "geographic_areas" ADD CONSTRAINT "geographic_areas_parentGeographicAreaId_fkey" FOREIGN KEY ("parentGeographicAreaId") REFERENCES "geographic_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "venues" ADD CONSTRAINT "venues_geographicAreaId_fkey" FOREIGN KEY ("geographicAreaId") REFERENCES "geographic_areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_address_history" ADD CONSTRAINT "participant_address_history_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "participants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_address_history" ADD CONSTRAINT "participant_address_history_venueId_fkey" FOREIGN KEY ("venueId") REFERENCES "venues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_activityTypeId_fkey" FOREIGN KEY ("activityTypeId") REFERENCES "activity_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_venue_history" ADD CONSTRAINT "activity_venue_history_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "activities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_venue_history" ADD CONSTRAINT "activity_venue_history_venueId_fkey" FOREIGN KEY ("venueId") REFERENCES "venues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "activities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "participants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
