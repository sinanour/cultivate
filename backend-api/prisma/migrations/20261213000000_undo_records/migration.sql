-- What it takes to undo each user's most recent change (one row per user).

-- CreateTable
CREATE TABLE "undo_records" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "groupId" TEXT,
    "label" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "undo_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "undo_records_userId_key" ON "undo_records"("userId");

-- AddForeignKey
ALTER TABLE "undo_records" ADD CONSTRAINT "undo_records_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
