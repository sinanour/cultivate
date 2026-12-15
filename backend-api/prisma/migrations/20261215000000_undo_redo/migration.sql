-- Whether the user's most recent change was undone, so that it can be redone.

-- AlterTable
ALTER TABLE "undo_records" ADD COLUMN "undone" BOOLEAN NOT NULL DEFAULT false;
