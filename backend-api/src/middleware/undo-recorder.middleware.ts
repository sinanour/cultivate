import { NextFunction, Response } from 'express';
import { UserRole } from '@prisma/client';
import { Snapshot, UndoEntity, UndoService } from '../services/undo.service';
import { AuthenticatedRequest } from '../types/express.types';
import { logger } from '../utils/logger';

/** Requests with the same value in this header are one change to the user, such as everything one form saves. */
export const CHANGE_GROUP_HEADER = 'x-change-group';

type Params = Record<string, string>;

/** The request body fields the routes below read. They come from the client, so any of them may be missing. */
interface RequestBody {
    ids?: unknown;
    sourceId?: unknown;
    destinationVenueId?: unknown;
    activities?: unknown;
}

/** A JSON response, of which only the fields read here are typed. */
interface ResponseBody {
    data?: { id?: unknown; committed?: unknown };
}

/** A request that changes data and can be undone. */
interface UndoableRoute {
    entity: UndoEntity;
    /** Describes the change; "%" stands for the records, e.g. `venue “Town Hall”` or `12 venues`. */
    label: string;
    /** The records the request changes. Omitted when it creates one, whose ID is in the response. */
    ids?: (params: Params, body: RequestBody | undefined) => unknown;
    /** Also restore the rows that refer to the records (merges move them). */
    withReferring?: boolean;
    /** Records of other kinds that the request may change too, such as activities a venue move completes. */
    related?: (params: Params, body: RequestBody | undefined) => Array<[UndoEntity, unknown]>;
}

/** A request that cannot be undone. It leaves the user nothing to undo, as it is their most recent change now. */
interface FinalRoute {
    final: true;
    /** Another user whose role or areas change, who may no longer undo their own last change. */
    affectedUser?: (params: Params) => string;
    /** Whether a successful response means that anything changed. Default: it does. */
    changed?: (response: ResponseBody | undefined) => boolean;
}

type Route = UndoableRoute | FinalRoute;

const NOUNS: Record<UndoEntity, [singular: string, plural: string]> = {
    geographicArea: ['geographic area', 'geographic areas'],
    activityCategory: ['activity category', 'activity categories'],
    activityType: ['activity type', 'activity types'],
    role: ['participant role', 'participant roles'],
    population: ['population', 'populations'],
    venue: ['venue', 'venues'],
    participant: ['participant', 'participants'],
    activity: ['activity', 'activities'],
    savedReport: ['saved report', 'saved reports'],
};

const COLLECTIONS: Array<[path: string, entity: UndoEntity]> = [
    ['geographic-areas', 'geographicArea'],
    ['activity-categories', 'activityCategory'],
    ['activity-types', 'activityType'],
    ['roles', 'role'],
    ['populations', 'population'],
    ['venues', 'venue'],
    ['participants', 'participant'],
    ['activities', 'activity'],
];

const byId = (p: Params) => [p.id];

/**
 * Every API request that changes data. A route added to the API belongs here too: either undoable, or final with a
 * confirmation in the web app saying that it cannot be undone. Backup routes are left out: they change no records, except
 * a restore, which brings back the undo records that belong to its data.
 */
const ROUTES: Array<[method: string, path: string, route: Route]> = [
    ...COLLECTIONS.flatMap(([path, entity]): Array<[string, string, Route]> => [
        ['POST', `/${path}`, { entity, label: 'Created %' }],
        ['PUT', `/${path}/:id`, { entity, label: 'Updated %', ids: byId }],
        ['DELETE', `/${path}/:id`, { entity, label: 'Removed %', ids: byId }],
        ['PATCH', `/${path}/bulk`, { entity, label: 'Updated %', ids: (_p, body) => body?.ids }],
        ['POST', `/${path}/bulk-delete`, { entity, label: 'Removed %', ids: (_p, body) => body?.ids }],
        // The destination comes first, as it names the change
        ['POST', `/${path}/:id/merge`, { entity, label: 'Merged into %', ids: (p, body) => [p.id, body?.sourceId], withReferring: true }],
    ]),

    // Both venues, with the history rows that refer to them: the move adds rows at the destination
    // and may complete or cancel activities
    [
        'POST',
        '/venues/:id/move',
        {
            entity: 'venue',
            label: 'Moved everyone out of %',
            ids: (p, body) => [p.id, body?.destinationVenueId],
            withReferring: true,
            related: (_p, body) => [
                ['activity', Array.isArray(body?.activities) ? body.activities.filter((a: { action?: unknown } | null) => a?.action !== 'move').map((a: { id?: unknown } | null) => a?.id) : []],
            ],
        },
    ],

    ['POST', '/participants/:id/address-history', { entity: 'participant', label: 'Added a home address for %', ids: byId }],
    ['PUT', '/participants/:id/address-history/:historyId', { entity: 'participant', label: 'Changed a home address of %', ids: byId }],
    ['DELETE', '/participants/:id/address-history/:historyId', { entity: 'participant', label: 'Removed a home address of %', ids: byId }],
    ['POST', '/participants/:id/populations', { entity: 'participant', label: 'Added a population to %', ids: byId }],
    ['DELETE', '/participants/:id/populations/:populationId', { entity: 'participant', label: 'Removed a population from %', ids: byId }],

    ['POST', '/activities/:id/venues', { entity: 'activity', label: 'Added a venue to %', ids: byId }],
    ['PUT', '/activities/:id/venues/:historyId', { entity: 'activity', label: 'Changed a venue of %', ids: byId }],
    ['DELETE', '/activities/:id/venue-history/:historyId', { entity: 'activity', label: 'Removed a venue from %', ids: byId }],
    ['POST', '/activities/:id/participants', { entity: 'activity', label: 'Added a participant to %', ids: byId }],
    ['PUT', '/activities/:id/participants/:participantId', { entity: 'activity', label: 'Changed a participant of %', ids: byId }],
    ['DELETE', '/activities/:id/participants/:participantId', { entity: 'activity', label: 'Removed a participant from %', ids: byId }],
    ['PUT', '/activities/:id/participants/assignments/:assignmentId', { entity: 'activity', label: 'Changed a participant of %', ids: byId }],
    ['DELETE', '/activities/:id/participants/assignments/:assignmentId', { entity: 'activity', label: 'Removed a participant from %', ids: byId }],

    ['POST', '/saved-reports', { entity: 'savedReport', label: 'Created %' }],
    ['PUT', '/saved-reports/:id', { entity: 'savedReport', label: 'Updated %', ids: byId }],
    ['DELETE', '/saved-reports/:id', { entity: 'savedReport', label: 'Removed %', ids: byId }],

    // Imports and offline batches may touch any number of records of every kind
    ['POST', '/imports/commit', { final: true, changed: (response) => response?.data?.committed !== false }],
    ['POST', '/geographic-areas/import', { final: true }],
    ['POST', '/sync/batch', { final: true }],
    // Accounts: passwords, roles and permissions, which also end sessions
    ['PUT', '/users/me/profile', { final: true }],
    ['POST', '/users', { final: true }],
    ['PUT', '/users/:id', { final: true, affectedUser: (p) => p.id }],
    ['DELETE', '/users/:id', { final: true }],
    ['POST', '/users/:id/geographic-authorizations', { final: true, affectedUser: (p) => p.id }],
    ['DELETE', '/users/:id/geographic-authorizations/:authId', { final: true, affectedUser: (p) => p.id }],
];

const COMPILED = ROUTES.map(([method, path, route]) => ({
    method,
    // Like Express: case-insensitive, with an optional trailing slash
    pattern: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}/?$`, 'i'),
    route,
}));

export function findUndoRoute(method: string, path: string): { route: Route; params: Params } | null {
    for (const { method: m, pattern, route } of COMPILED) {
        const match = m === method ? pattern.exec(path) : null;
        if (match) return { route, params: { ...match.groups } };
    }
    return null;
}

/**
 * Records what each successful request changed, so that the user can undo it.
 *
 * It wraps the route handlers rather than living in them: the rows are read before the handler runs and again
 * before its response is sent, so once the client hears of a change, it can undo it. Mount it on /api/v1 after
 * authentication and body parsing. Validation and authorization stay with the routes; a request they reject
 * records nothing. Failing to record never fails the request: the user just has nothing to undo.
 */
export class UndoRecorderMiddleware {
    constructor(private undoService: UndoService) { }

    record() {
        return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
            const found = findUndoRoute(req.method, req.path);
            if (!found || !req.user) return next();
            const userId = req.user.userId;
            const { route, params } = found;

            if ('final' in route) {
                const affected = route.affectedUser?.(params);
                this.beforeResponse(res, userId, async (body) => {
                    if (route.changed && !route.changed(parse(body))) return;
                    await this.undoService.clear(affected ? [userId, affected] : [userId]);
                });
                return next();
            }

            if (req.user.role !== UserRole.ADMINISTRATOR && req.user.role !== UserRole.EDITOR) return next();
            const ids = route.ids ? route.ids(params, req.body) : [];
            const related = route.related ? route.related(params, req.body) : [];
            const isIdList = (list: unknown): list is string[] => Array.isArray(list) && list.every((id) => typeof id === 'string');
            if (!isIdList(ids) || !related.every(([, list]) => isIdList(list))) return next(); // the route will reject it

            /** The changed records, and the related ones, in one snapshot. */
            const snapshot = async (changedIds: string[], also?: Snapshot): Promise<Snapshot> => {
                const rows: Snapshot = changedIds.length > 0
                    ? await this.undoService.snapshot(route.entity, changedIds, { withReferring: route.withReferring, also })
                    : new Map();
                for (const [entity, list] of related as Array<[UndoEntity, string[]]>) {
                    if (list.length === 0) continue;
                    for (const [key, row] of await this.undoService.snapshot(entity, list)) rows.set(key, row);
                }
                return rows;
            };

            let before: Snapshot | undefined;
            try {
                before = await snapshot(ids);
            } catch (error) {
                logger.error('Failed to prepare undo:', error);
            }
            const header = req.headers[CHANGE_GROUP_HEADER];
            const groupId = typeof header === 'string' && header.length <= 64 ? header : undefined;

            this.beforeResponse(res, userId, async (body) => {
                if (!before) return this.undoService.clear([userId]);
                const changedIds: string[] = route.ids ? ids : [createdId(body)];
                const after = await snapshot(changedIds, before);
                await this.undoService.record(userId, describe(route, changedIds, before, after), before, after, groupId);
            });
            next();
        };
    }

    /** Run `work` once the handler succeeds, holding its response back until that is done. */
    private beforeResponse(res: Response, userId: string, work: (body: unknown) => Promise<void>) {
        const send = res.send.bind(res);
        res.send = ((body: unknown): Response => {
            res.send = send;
            if (res.statusCode < 200 || res.statusCode >= 300) return send(body);
            void work(body)
                .catch(async (error) => {
                    logger.error('Failed to record undo:', error);
                    // Undoing the change before this one would not be what the user expects
                    await this.undoService.clear([userId]);
                })
                .catch((error) => logger.error('Failed to clear undo:', error))
                .then(() => send(body));
            return res;
        }) as Response['send'];
    }
}

const parse = (body: unknown): ResponseBody | undefined => (typeof body === 'string' ? JSON.parse(body) : undefined);

function createdId(body: unknown): string {
    const id = parse(body)?.data?.id;
    if (typeof id !== 'string') throw new Error('The response does not identify the created record');
    return id;
}

function describe(route: UndoableRoute, ids: string[], before: Snapshot, after: Snapshot): string {
    const [singular, plural] = NOUNS[route.entity];
    const count = new Set(ids).size;
    let subject = `${count.toLocaleString('en')} ${plural}`;
    if (count === 1 || route.withReferring) {
        const row = [...before.values(), ...after.values()].find((e) => e.row.id === ids[0])?.row;
        const name = typeof row?.name === 'string' ? row.name : '';
        subject = name ? `${singular} “${name.length > 60 ? `${name.slice(0, 60)}…` : name}”` : `a ${singular}`;
    }
    return route.label.replace('%', () => subject);
}
