import { Response } from 'express';
import { AuthenticatedRequest } from '../types/express.types';
import { extractAuthorizationContext } from '../utils/auth.utils';
import { FilterValuesQuery } from '../utils/validation.schemas';
import { FilterValuesScope } from '../utils/list-filters';


/**
 * Handler for `GET /<list>/filter-values?column=<column>`: the distinct values of a list column, among the rows the user may
 * see, that contain the search text. Run it after validating the query with FilterValuesQuerySchema.
 *
 * @param getValues The values, or undefined if the list has no such column or the column offers none.
 */
export function filterValuesHandler(
    getValues: (column: string, search: string, limit: number, scope: FilterValuesScope) => Promise<string[] | undefined>
) {
    return async (req: AuthenticatedRequest, res: Response) => {
        try {
            const { column, search, limit, geographicAreaId } = req.query as unknown as FilterValuesQuery;
            const { authorizedAreaIds, hasGeographicRestrictions } = extractAuthorizationContext(req);
            if (geographicAreaId && hasGeographicRestrictions && !authorizedAreaIds.includes(geographicAreaId)) {
                return res.status(403).json({
                    code: 'GEOGRAPHIC_AUTHORIZATION_DENIED',
                    message: 'You do not have permission to access this geographic area',
                    details: {},
                });
            }

            const values = await getValues(column, search, limit, {
                geographicAreaId,
                authorizedAreaIds,
                hasGeographicRestrictions,
            });
            if (!values) {
                return res.status(400).json({
                    code: 'VALIDATION_ERROR',
                    message: `The column ${column} offers no values to filter by`,
                    details: {},
                });
            }
            res.status(200).json({ success: true, data: values });
        } catch (error) {
            res.status(500).json({
                code: 'INTERNAL_ERROR',
                message: error instanceof Error ? error.message : 'Failed to load filter values',
                details: {},
            });
        }
    };
}
