import { NextFunction, Request, Response } from 'express';

const DRAIN_TIMEOUT_MS = 10_000;
const RETRY_AFTER_SECONDS = 15;

/**
 * Refuses requests while a restore replaces the data they would read or change. Mount it before authentication, which
 * reads the database, and after whatever must keep working.
 */
export class MaintenanceMiddleware {
    private active = 0;
    private closed = false;
    private drained: (() => void) | null = null;

    handle() {
        return (_req: Request, res: Response, next: NextFunction) => {
            if (this.closed) {
                res.setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
                return res.status(503).json({
                    code: 'MAINTENANCE',
                    message: 'Cultivate is restoring a backup. Try again in a few minutes.',
                    details: {},
                });
            }
            this.active += 1;
            res.once('close', () => {
                this.active -= 1;
                if (this.active === 0) this.drained?.();
            });
            next();
        };
    }

    /** Runs `work` with requests refused, once those already running have finished or had `drainTimeoutMs` to. */
    async during<T>(work: () => Promise<T>, drainTimeoutMs = DRAIN_TIMEOUT_MS): Promise<T> {
        this.closed = true;
        try {
            if (this.active > 0) {
                await new Promise<void>((resolve) => {
                    const timer = setTimeout(resolve, drainTimeoutMs);
                    this.drained = () => {
                        clearTimeout(timer);
                        resolve();
                    };
                });
                this.drained = null;
            }
            return await work();
        } finally {
            this.closed = false;
        }
    }
}
