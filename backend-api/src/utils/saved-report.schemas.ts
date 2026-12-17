import { z } from 'zod';
import { SavedReportAccess, SavedReportType } from '@prisma/client';
import { TimePeriod } from './constants';

const ids = z
  .array(z.string().guid('Invalid ID format'))
  .max(200, 'At most 200 values can be saved per filter')
  .default([])
  .transform((values) => [...new Set(values)]);

/**
 * Absolute ranges are fixed days; relative ones are calculated each time the report runs. Null means today, the
 * current snapshot, and allTime does not limit by date.
 */
const dateRange = z
  .discriminatedUnion('type', [
    z
      .object({ type: z.literal('absolute'), startDate: z.iso.date(), endDate: z.iso.date() })
      .refine((range) => range.startDate <= range.endDate, {
        message: 'Start date must not be after end date',
        path: ['endDate'],
      }),
    z.object({
      type: z.literal('relative'),
      amount: z.number().int().positive().max(10_000),
      unit: z.enum(['day', 'week', 'month', 'year']),
    }),
    z.object({ type: z.literal('allTime') }),
  ])
  .nullable()
  .default(null);

const commonFilter = {
  dateRange,
  activityCategoryIds: ids,
  activityTypeIds: ids,
  venueIds: ids,
  populationIds: ids,
};

export const EngagementReportFilterSchema = z.object({
  ...commonFilter,
  groupBy: z
    .array(z.enum(['activityCategory', 'activityType', 'venue', 'geographicArea']))
    .default([])
    .transform((dimensions) => [...new Set(dimensions)]),
});

export const GrowthReportFilterSchema = z.object({
  ...commonFilter,
  groupBy: z.enum(['all', 'type', 'category', 'ageCohort']).default('all'),
  period: z.nativeEnum(TimePeriod).default(TimePeriod.MONTH),
});

/** What each type of report can be filtered by. */
export const REPORT_FILTER_SCHEMAS = {
  [SavedReportType.ENGAGEMENT]: EngagementReportFilterSchema,
  [SavedReportType.GROWTH]: GrowthReportFilterSchema,
};

export type SavedReportFilter = z.infer<typeof EngagementReportFilterSchema> | z.infer<typeof GrowthReportFilterSchema>;

const name = z.string().trim().min(1, 'Name is required').max(100, 'Name must be at most 100 characters');

const shares = z
  .array(z.object({ userId: z.string().guid('Invalid user ID format'), access: z.nativeEnum(SavedReportAccess) }))
  .max(500)
  .refine((list) => new Set(list.map((share) => share.userId)).size === list.length, 'A person can only be listed once');

// The filter depends on the type of report, so the service validates it
const filter = z.record(z.string(), z.unknown());

export const SavedReportCreateSchema = z.object({
  name,
  reportType: z.nativeEnum(SavedReportType),
  filter,
  isPublic: z.boolean().default(false),
  shares: shares.default([]),
});

export const SavedReportUpdateSchema = z.object({
  name: name.optional(),
  filter: filter.optional(),
  isPublic: z.boolean().optional(),
  shares: shares.optional(),
  version: z.number().int().positive().optional(),
});

export const SavedReportListSchema = z.object({
  reportType: z.nativeEnum(SavedReportType).optional(),
});

export type SavedReportCreateInput = z.infer<typeof SavedReportCreateSchema>;
export type SavedReportUpdateInput = z.infer<typeof SavedReportUpdateSchema>;
