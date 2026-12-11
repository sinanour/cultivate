import { ApiClient } from './api.client';

export type ImportRowType = 'venues' | 'participants' | 'activities' | 'participation';
export type ImportSlotKey = 'venue' | 'participant' | 'homeVenue' | 'activity' | 'activityVenue' | 'participation';
export type DateOrder = 'MDY' | 'DMY';

export interface ImportField {
    key: string;
    slot: ImportSlotKey;
    name: string;
    label: string;
    kind: string;
    description?: string;
    requiredToCreate?: boolean;
    /** Can be given one value for the whole import. */
    fixable?: boolean;
}

export interface ImportCatalog {
    rowTypes: Array<{ key: ImportRowType; label: string; description: string; slots: ImportSlotKey[] }>;
    slots: Array<{ key: ImportSlotKey; label: string; description: string }>;
    fields: ImportField[];
    maxRows: number;
}

export interface ParsedImportFile {
    fileName: string;
    headers: string[];
    rows: string[][];
    suggestedMappings: Record<ImportRowType, Record<string, string>>;
    dateOrder: DateOrder | null;
}

export interface ImportOptions {
    updateExisting: boolean;
    createMissing: boolean;
    dateOrder: DateOrder;
}

export interface ImportRequest {
    rowType: ImportRowType;
    headers: string[];
    rows: string[][];
    /** Column index → field key */
    mapping: Record<string, string>;
    /** Field key → one value for the whole import, used where a row has none */
    fixed?: Record<string, string>;
    options: ImportOptions;
    skipRows?: number[];
    geographicAreaId?: string | null;
}

export type ImportCountKey = 'geographicAreas' | 'venues' | 'participants' | 'activities' | 'participation' | 'homeVenues' | 'activityVenues' | 'populations';

export interface ImportReport {
    dryRun: boolean;
    committed: boolean;
    summary: { rows: number; imported: number; unchanged: number; errors: number; skipped: number };
    counts: Record<ImportCountKey, { created: number; updated: number }>;
    rows: Array<{ row: number; status: 'imported' | 'unchanged' | 'error' | 'skipped'; actions: string[]; errors: string[] }>;
    fatal?: string;
}

export class ImportService {
    static getCatalog(): Promise<ImportCatalog> {
        return ApiClient.get<ImportCatalog>('/imports/fields');
    }

    static async parse(file: File): Promise<ParsedImportFile> {
        const form = new FormData();
        form.append('file', file);
        const response = await fetch(`${ApiClient.getBaseURL()}/imports/parse`, {
            method: 'POST',
            headers: ApiClient.getAuthHeaders(),
            body: form,
        });
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.message || 'The file could not be read');
        return body.data;
    }

    static preview(request: ImportRequest): Promise<ImportReport> {
        return ApiClient.post<ImportReport>('/imports/preview', request);
    }

    static commit(request: ImportRequest): Promise<ImportReport> {
        return ApiClient.post<ImportReport>('/imports/commit', request);
    }
}
