/**
 * Follows the changes the user makes, so that "undo" always means their most recent one.
 */

type Listener = () => void;

const listeners = new Set<Listener>();
const pending = new Set<Promise<unknown>>();
let currentGroup: string | null = null;

/** Requests that send data without changing records, or that undo or redo a change rather than make one. */
const NOT_A_CHANGE = /^\/(analytics|auth|backups|undo)\b|\/batch-(ancestors|details)$|^\/imports\/(parse|preview)$/;

function track<T>(work: Promise<T>): Promise<T> {
    pending.add(work);
    const done = () => pending.delete(work);
    work.then(done, done);
    return work;
}

/** Called after each change, to look up what can be undone now. Returns a function that unsubscribes. */
export function onDataChanged(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/** Follow a request that sends data. */
export function trackRequest<T>(endpoint: string, request: Promise<T>): Promise<T> {
    if (NOT_A_CHANGE.test(endpoint)) return request;
    // Also after a failure: the change may have been saved although its response was lost
    const notify = () => listeners.forEach((listener) => listener());
    return track(request.finally(notify));
}

/**
 * Make every request sent by `work` one change that is undone as a whole, for forms that save a record and what
 * belongs to it in several requests.
 */
export async function asOneChange<T>(work: () => Promise<T>): Promise<T> {
    if (currentGroup) return work();
    // Not crypto.randomUUID, which browsers only offer on secure origins. It only needs to differ between changes.
    currentGroup = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    return track(
        (async () => {
            try {
                return await work();
            } finally {
                currentGroup = null;
            }
        })()
    );
}

export function changeGroupHeaders(): Record<string, string> {
    return currentGroup ? { 'X-Change-Group': currentGroup } : {};
}

/** Wait for changes that are still being saved. */
export async function changesSettled(): Promise<void> {
    while (pending.size > 0) await Promise.allSettled([...pending]);
}
