-- Which days each participant and activity was at which venue, for listing the venues in use in a period.
--
-- A history record applies until the day before the next one of the same owner takes effect. The frame is the next
-- group of records rather than the next record, since an owner may have several undated ones.
CREATE VIEW "venue_occupancies" AS
WITH "activity_stays" AS (
    SELECT
        history."id",
        history."venueId",
        -- GREATEST and LEAST ignore nulls
        GREATEST(history."effectiveFrom"::date, activity."startDate"::date) AS "firstDay",
        LEAST(history."nextFrom"::date - 1, activity."endDate"::date) AS "lastDay",
        activity."status" IN ('COMPLETED', 'CANCELLED') AS "isOver"
    FROM (
        SELECT
            "id", "activityId", "venueId", "effectiveFrom",
            FIRST_VALUE("effectiveFrom") OVER (
                PARTITION BY "activityId" ORDER BY "effectiveFrom" NULLS FIRST
                GROUPS BETWEEN 1 FOLLOWING AND 1 FOLLOWING
            ) AS "nextFrom"
        FROM "activity_venue_history"
    ) history
    JOIN "activities" activity ON activity."id" = history."activityId"
),
"stays" AS (
    SELECT
        "id",
        "venueId",
        "firstDay",
        -- When an activity ended that is over but has no end date is unknown, so only its first day there is certain
        CASE WHEN "lastDay" IS NULL AND "isOver" THEN "firstDay" ELSE "lastDay" END AS "lastDay"
    FROM "activity_stays"
    UNION ALL
    SELECT
        history."id",
        history."venueId",
        history."effectiveFrom"::date,
        LEAST(history."nextFrom"::date - 1, participant."dateOfDeath"::date)
    FROM (
        SELECT
            "id", "participantId", "venueId", "effectiveFrom",
            FIRST_VALUE("effectiveFrom") OVER (
                PARTITION BY "participantId" ORDER BY "effectiveFrom" NULLS FIRST
                GROUPS BETWEEN 1 FOLLOWING AND 1 FOLLOWING
            ) AS "nextFrom"
        FROM "participant_address_history"
    ) history
    JOIN "participants" participant ON participant."id" = history."participantId"
)
SELECT "id" AS "historyId", "venueId", "firstDay", "lastDay"
FROM "stays"
-- Leaves out stays that were over before they began, such as a venue replaced before the activity started
WHERE "firstDay" IS NULL OR "lastDay" IS NULL OR "firstDay" <= "lastDay";
