import { Request, Response, NextFunction } from 'express';
import { ListSort, parseSort, SortDefinition } from '../utils/list-sort';

export interface ParsedSortRequest {
    parsedSort?: ListSort;
}

/**
 * Middleware to validate the `sortBy` and `sortOrder` query parameters of a list and make them available as
 * `req.parsedSort`.
 */
export function parseSortParameters<OrderBy>(definition: SortDefinition<OrderBy>) {
    return (req: Request & ParsedSortRequest, res: Response, next: NextFunction): void => {
        const { sort, error } = parseSort(req.query, definition);
        if (error) {
            res.status(400).json({
                code: 'VALIDATION_ERROR',
                message: 'Invalid sort parameters',
                details: { errors: [error] },
            });
            return;
        }
        req.parsedSort = sort;
        next();
    };
}
