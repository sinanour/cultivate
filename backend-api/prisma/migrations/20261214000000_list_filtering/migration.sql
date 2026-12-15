-- Filtering the venue, participant and activity lists by any column.

-- The lists match text anywhere in a value, without regard to case: ILIKE '%text%'. A B-tree index cannot find such
-- matches, so without these every filter reads the whole table. Trigram indexes find them, and also serve the
-- other text filters, which Prisma compiles to ILIKE as well: equals ('text'), and starts with ('text%').
-- pg_trgm ships with PostgreSQL and is a trusted extension, so the database owner may create it.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "participants_name_trgm_idx" ON "participants" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "participants_email_trgm_idx" ON "participants" USING GIN ("email" gin_trgm_ops);
CREATE INDEX "participants_phone_trgm_idx" ON "participants" USING GIN ("phone" gin_trgm_ops);
CREATE INDEX "activities_name_trgm_idx" ON "activities" USING GIN ("name" gin_trgm_ops);
-- Also for the home and venue columns of the participant and activity lists, through their current venue
CREATE INDEX "venues_name_trgm_idx" ON "venues" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "venues_address_trgm_idx" ON "venues" USING GIN ("address" gin_trgm_ops);
CREATE INDEX "geographic_areas_name_trgm_idx" ON "geographic_areas" USING GIN ("name" gin_trgm_ops);
