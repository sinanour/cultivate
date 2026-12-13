import { ApiClient } from './api.client';

export interface UndoableChange {
    id: string;
    /** What the change did, e.g. `Removed 3 venues`. */
    label: string;
    createdAt: string;
}

export interface UndoResult {
    label: string;
    /** Records that no longer exist, as the change had created them. */
    removedIds: string[];
}

export class UndoService {
    /** The user's most recent change, or null when there is nothing to undo. */
    static async getLatest(): Promise<UndoableChange | null> {
        return ApiClient.get<UndoableChange | null>('/undo');
    }

    static async undo(id: string): Promise<UndoResult> {
        return ApiClient.post<UndoResult>('/undo', { id });
    }
}
