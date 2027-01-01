import { parse } from 'qs';

/** The most parameters of a query string that are read. */
const PARAMETER_LIMIT = 1000;

/**
 * Parses a query string, in which filters are nested parameters, such as filter[name]=value, and lists are repeated
 * ones. Express's own extended parser turns a list of more than 20 values into an object, so this one allows as many as
 * there can be parameters.
 */
export function parseQueryString(query: string) {
    return parse(query, { allowPrototypes: true, parameterLimit: PARAMETER_LIMIT, arrayLimit: PARAMETER_LIMIT });
}
