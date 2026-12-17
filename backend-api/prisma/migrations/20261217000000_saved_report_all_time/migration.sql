-- A saved report without a date range now shows today, the current snapshot, and all time has a range of its own.
-- Growth reports without one showed all time, so they keep doing so. Engagement reports without one already showed
-- today.
UPDATE "saved_reports"
SET "filter" = jsonb_set("filter", '{dateRange}', '{"type": "allTime"}'::jsonb)
WHERE "reportType" = 'GROWTH'
  AND ("filter"->'dateRange' IS NULL OR "filter"->'dateRange' = 'null'::jsonb);
