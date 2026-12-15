import { ApiClient } from './api.client';

export type UndoAction = 'undo' | 'redo';

export interface UndoableChange {
    id: string;
    /** What the change did, e.g. `Removed 3 venues`. */
    label: string;
    createdAt: string;
    /** Whether the change can be undone, or was undone and can be redone. */
    action: UndoAction;
}

export interface UndoResult {
    label: string;
    /** Records that no longer exist because of the undo or redo, such as a record whose creation was undone. */
    removedIds: string[];
    /** What can be done next: redo what was undone, or undo what was redone. */
    next: UndoableChange;
}

export class UndoService {
    /** The user's most recent change, or null when there is nothing to undo or redo. */
    static async getLatest(): Promise<UndoableChange | null> {
        return ApiClient.get<UndoableChange | null>('/undo');
    }

    static async undo(id: string): Promise<UndoResult> {
        return ApiClient.post<UndoResult>('/undo', { id });
    }

    static async redo(id: string): Promise<UndoResult> {
        return ApiClient.post<UndoResult>('/undo/redo', { id });
    }
}
