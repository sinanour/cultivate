import { FlexibleFilter } from '../utils/query-builder.util';
import { Request, Response, NextFunction } from 'express';
import { FilterDefinition, parseColumnFilters } from '../utils/list-filters';

/**
 * Middleware to parse filter[fieldName] query parameters into a structured filter object
 * and parse the fields parameter into an array of field names.
 * 
 * Express's query parser (qs library) converts filter[name]=value to { filter: { name: value } }
 * This middleware extracts that nested object and makes it available as req.parsedFilter
 * 
 * Example:
 * URL: ?filter[name]=john&filter[email]=gmail&fields=id,name,email
 * Express parses to: { filter: { name: "john", email: "gmail" }, fields: "id,name,email" }
 * Middleware sets: req.parsedFilter = { name: "john", email: "gmail" }
 *                  req.parsedFields = ["id", "name", "email"]
 */

export interface ParsedFilterRequest extends Request<Record<string, string>> {
  parsedFilter?: FlexibleFilter;
  parsedFields?: string[];
}

export function parseFilterParameters(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const parsedReq = req as ParsedFilterRequest;

  // Parse filter parameters
  // Express's query parser converts filter[name]=value to { filter: { name: value } }
  if (req.query.filter && typeof req.query.filter === 'object' && !Array.isArray(req.query.filter)) {
    parsedReq.parsedFilter = req.query.filter as FlexibleFilter;
  }

  // Parse fields parameter
  if (req.query.fields && typeof req.query.fields === 'string') {
    const fieldsStr = req.query.fields as string;
    parsedReq.parsedFields = fieldsStr
      .split(',')
      .map(f => f.trim())
      .filter(f => f.length > 0);
  }

  next();
}

export interface ParsedColumnFilterRequest {
  /** The rows that meet the column filters, and the columns filtered by. */
  columnFilters?: { where?: unknown; columns: string[] };
}

/**
 * Middleware to read the column filters of a list, `filter[<column>][<operator>]=<value>`, into `req.columnFilters`.
 * The other entries of the filter parameter stay in `req.parsedFilter`. Run it after `parseFilterParameters`.
 *
 * @param plainNames The names the list takes without an operator. If given, any other name is a 400.
 */
export function parseColumnFilterParameters<Where>(definition: FilterDefinition<Where>, plainNames?: readonly string[]) {
  return (req: Request & ParsedFilterRequest & ParsedColumnFilterRequest, res: Response, next: NextFunction): void => {
    const { where, columns, rest, errors } = parseColumnFilters(req.parsedFilter, definition, plainNames);
    if (errors.length > 0) {
      res.status(400).json({
        code: 'VALIDATION_ERROR',
        message: 'Invalid filter parameters',
        details: { errors },
      });
      return;
    }
    req.parsedFilter = req.parsedFilter && rest;
    req.columnFilters = { where, columns };
    next();
  };
}
