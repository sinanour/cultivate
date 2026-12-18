/* eslint-disable no-console -- the one place the server writes to the console */

/**
 * The server's logger. It writes to stdout and stderr, which the deployment collects; keeping every log call here
 * means the destination or format can change in one place.
 */
export const logger = {
    info: (...args: unknown[]): void => console.log(...args),
    warn: (...args: unknown[]): void => console.warn(...args),
    error: (...args: unknown[]): void => console.error(...args),
};
