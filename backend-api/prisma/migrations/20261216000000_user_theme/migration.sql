-- Each user's choice of light or dark colours for the web app. SYSTEM follows the device's setting.

-- CreateEnum
CREATE TYPE "ThemePreference" AS ENUM ('SYSTEM', 'LIGHT', 'DARK');

-- AlterTable
ALTER TABLE "users" ADD COLUMN "theme" "ThemePreference" NOT NULL DEFAULT 'SYSTEM';
