-- CreateEnum
CREATE TYPE "SavedReportType" AS ENUM ('ENGAGEMENT', 'GROWTH');

-- CreateEnum
CREATE TYPE "SavedReportAccess" AS ENUM ('VIEW', 'EDIT');

-- CreateTable
CREATE TABLE "saved_reports" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "reportType" "SavedReportType" NOT NULL,
    "ownerId" TEXT NOT NULL,
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "filter" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_report_shares" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "access" "SavedReportAccess" NOT NULL DEFAULT 'VIEW',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_report_shares_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_reports_reportType_isPublic_idx" ON "saved_reports"("reportType", "isPublic");

-- CreateIndex
CREATE UNIQUE INDEX "saved_reports_ownerId_reportType_name_key" ON "saved_reports"("ownerId", "reportType", "name");

-- CreateIndex
CREATE INDEX "saved_report_shares_userId_idx" ON "saved_report_shares"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "saved_report_shares_reportId_userId_key" ON "saved_report_shares"("reportId", "userId");

-- AddForeignKey
ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_report_shares" ADD CONSTRAINT "saved_report_shares_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "saved_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_report_shares" ADD CONSTRAINT "saved_report_shares_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

