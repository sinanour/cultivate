import { z } from 'zod';
import { IMPORT_MAX_COLUMNS, IMPORT_MAX_ROWS } from '../services/import/import.service';

export const ImportRunSchema = z.object({
    rowType: z.enum(['venues', 'participants', 'activities', 'participation']),
    headers: z.array(z.string().max(500)).min(1).max(IMPORT_MAX_COLUMNS),
    rows: z
        .array(z.array(z.string().max(10_000)).max(IMPORT_MAX_COLUMNS))
        .min(1, 'The file has no data rows')
        .max(IMPORT_MAX_ROWS, `One import can take at most ${IMPORT_MAX_ROWS.toLocaleString()} rows`),
    mapping: z.record(z.string().regex(/^\d+$/), z.string()),
    /** Field key → one value for the whole import, used where a row has none. */
    fixed: z.record(z.string(), z.string().max(10_000)).optional(),
    options: z
        .object({
            updateExisting: z.boolean().default(true),
            createMissing: z.boolean().default(true),
            dateOrder: z.enum(['MDY', 'DMY']).default('MDY'),
        })
        .prefault({}),
    skipRows: z.array(z.number().int().min(2)).max(IMPORT_MAX_ROWS).optional(),
    /** The global geographic area filter in force in the client. */
    geographicAreaId: z.string().guid().nullable().optional(),
});

export type ImportRunRequest = z.infer<typeof ImportRunSchema>;
