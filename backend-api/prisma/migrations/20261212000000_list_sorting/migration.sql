-- Sorting the venue, participant and activity lists by any column.

-- 1. Alphabetical order.
-- The postgres:alpine images compare text byte by byte whatever the database's locale, which puts "apple" after "Zebra"
-- and "É" after both. Give the text that lists are sorted by a Unicode collation. Indexes on it are rebuilt to match.
ALTER TABLE "venues"
    ALTER COLUMN "name" SET DATA TYPE TEXT COLLATE "und-x-icu",
    ALTER COLUMN "address" SET DATA TYPE TEXT COLLATE "und-x-icu";
ALTER TABLE "geographic_areas"
    ALTER COLUMN "name" SET DATA TYPE TEXT COLLATE "und-x-icu";
ALTER TABLE "participants"
    ALTER COLUMN "name" SET DATA TYPE TEXT COLLATE "und-x-icu",
    ALTER COLUMN "email" SET DATA TYPE TEXT COLLATE "und-x-icu",
    ALTER COLUMN "phone" SET DATA TYPE TEXT COLLATE "und-x-icu";
ALTER TABLE "activities"
    ALTER COLUMN "name" SET DATA TYPE TEXT COLLATE "und-x-icu";
ALTER TABLE "activity_types"
    ALTER COLUMN "name" SET DATA TYPE TEXT COLLATE "und-x-icu";
ALTER TABLE "populations"
    ALTER COLUMN "name" SET DATA TYPE TEXT COLLATE "und-x-icu";

-- 2. Indexes.
-- Duplicates the unique index participants_email_key.
DROP INDEX "participants_email_idx";

CREATE INDEX "activities_name_idx" ON "activities"("name");

-- Lets the views below find each owner's current record with an index-only scan. DESC alone sorts NULLs first, but an
-- undated record is the initial one, so the index it replaces could not be used for this.
DROP INDEX "activity_venue_history_activityId_effectiveFrom_idx";
CREATE INDEX "activity_venue_history_current_idx"
    ON "activity_venue_history"("activityId", "effectiveFrom" DESC NULLS LAST, "venueId");
CREATE INDEX "participant_address_history_current_idx"
    ON "participant_address_history"("participantId", "effectiveFrom" DESC NULLS LAST, "venueId");

-- 3. Views.
-- The current record is the latest dated one, otherwise the undated one: the same rule as pickCurrentHistory.
CREATE VIEW "participant_current_venues" AS
SELECT
    current."participantId",
    current."venueId",
    venue."name",
    venue."address",
    (venue."latitude" IS NOT NULL AND venue."longitude" IS NOT NULL) AS "hasLocation",
    venue."venueType",
    venue."geographicAreaId",
    area."name" AS "geographicAreaName"
FROM (
    SELECT DISTINCT ON ("participantId") "participantId", "venueId"
    FROM "participant_address_history"
    ORDER BY "participantId", "effectiveFrom" DESC NULLS LAST
) current
JOIN "venues" venue ON venue."id" = current."venueId"
JOIN "geographic_areas" area ON area."id" = venue."geographicAreaId";

CREATE VIEW "activity_current_venues" AS
SELECT
    current."activityId",
    current."venueId",
    venue."name",
    venue."address",
    (venue."latitude" IS NOT NULL AND venue."longitude" IS NOT NULL) AS "hasLocation",
    venue."venueType",
    venue."geographicAreaId",
    area."name" AS "geographicAreaName"
FROM (
    SELECT DISTINCT ON ("activityId") "activityId", "venueId"
    FROM "activity_venue_history"
    ORDER BY "activityId", "effectiveFrom" DESC NULLS LAST
) current
JOIN "venues" venue ON venue."id" = current."venueId"
JOIN "geographic_areas" area ON area."id" = venue."geographicAreaId";

CREATE VIEW "participant_population_names" AS
SELECT membership."participantId", string_agg(population."name", ', ' ORDER BY population."name") AS "names"
FROM "participant_populations" membership
JOIN "populations" population ON population."id" = membership."populationId"
GROUP BY membership."participantId";
