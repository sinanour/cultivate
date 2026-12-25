import { EventEmitter } from 'events';
import { Request, Response } from 'express';
import { MaintenanceMiddleware } from '../../middleware/maintenance.middleware';

function request(maintenance: MaintenanceMiddleware) {
    const res = Object.assign(new EventEmitter(), {
        setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(),
    });
    const next = jest.fn();
    maintenance.handle()({} as Request, res as unknown as Response, next);
    return { res, next };
}

describe('MaintenanceMiddleware', () => {
    it('refuses requests only while the work runs, even if it fails', async () => {
        const maintenance = new MaintenanceMiddleware();
        const work = maintenance.during(async () => {
            const { res, next } = request(maintenance);
            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(503);
            expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '15');
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'MAINTENANCE' }));
            throw new Error('failed');
        });
        await expect(work).rejects.toThrow('failed');
        expect(request(maintenance).next).toHaveBeenCalled();
    });

    it('waits for running requests to finish', async () => {
        const maintenance = new MaintenanceMiddleware();
        const [first, second] = [request(maintenance), request(maintenance)];
        const work = jest.fn().mockResolvedValue('done');
        const result = maintenance.during(work);
        first.res.emit('close');
        await new Promise((resolve) => setImmediate(resolve));
        expect(work).not.toHaveBeenCalled();
        second.res.emit('close');
        expect(await result).toBe('done');
    });

    it('does not wait forever', async () => {
        const maintenance = new MaintenanceMiddleware();
        request(maintenance);
        expect(await maintenance.during(async () => 'done', 10)).toBe('done');
    });
});
