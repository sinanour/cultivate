import { ApiClient } from './api.client';

export type BackupFrequency = 'HOURLY' | 'EVERY_6_HOURS' | 'EVERY_12_HOURS' | 'DAILY' | 'WEEKLY';

export interface BackupSettings {
    enabled: boolean;
    frequency: BackupFrequency;
    /** Hour of the day, 0 to 23, in `timeZone`; hourly backups do not use it */
    hour: number;
    timeZone: string;
    retentionDays: number;
}

export type BackupCompatibility =
    | { status: 'CURRENT' }
    /** From an older version: restoring it updates its data with this many database changes */
    | { status: 'UPGRADE'; pendingMigrations: number }
    | { status: 'INCOMPATIBLE'; reason: string };

export interface Backup {
    id: string;
    kind: 'SCHEDULED' | 'MANUAL' | 'PRE_RESTORE';
    createdAt: string;
    createdBy: string | null;
    /** When and by whom it was imported; null if it was taken here */
    imported: { at: string; by: string } | null;
    tables: number;
    rows: number;
    bytes: number;
    compatibility: BackupCompatibility;
}

/** A backup or restore the server is running, or the last one it ran. */
export interface BackupOperation {
    id: string;
    type: 'BACKUP' | 'RESTORE';
    state: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
    stage: 'BACKING_UP' | 'RESTORING';
    backupId: string | null;
    error: string | null;
    startedAt: string;
    finishedAt: string | null;
}

export interface BackupOverview {
    settings: BackupSettings;
    nextBackupAt: string | null;
    lastFailure: { at: string; message: string } | null;
    operation: BackupOperation | null;
    backups: Backup[];
}

export class BackupService {
    static async getOverview(): Promise<BackupOverview> {
        return ApiClient.get<BackupOverview>('/backups');
    }

    static async updateSettings(settings: BackupSettings): Promise<BackupSettings> {
        return ApiClient.put<BackupSettings>('/backups/settings', settings);
    }

    static async startBackup(): Promise<BackupOperation> {
        return ApiClient.post<BackupOperation>('/backups', {});
    }

    static async deleteBackup(id: string): Promise<void> {
        await ApiClient.delete(`/backups/${encodeURIComponent(id)}`);
    }

    static async startRestore(id: string): Promise<BackupOperation> {
        return ApiClient.post<BackupOperation>(`/backups/${encodeURIComponent(id)}/restore`, {});
    }

    /** A backup as a file that `importBackup` accepts, here or on another installation. */
    static async downloadBackup(id: string): Promise<Blob> {
        return ApiClient.getBlob(`/backups/${encodeURIComponent(id)}/archive`);
    }

    /** Adds a backup from such a file to the list, once the server has checked it. Aborting deletes what was sent. */
    static async importBackup(file: File, signal?: AbortSignal): Promise<Backup> {
        // Browsers disagree on the type of .tar.gz files, and some know none
        return ApiClient.post<Backup>('/backups/import', file.slice(0, file.size, 'application/gzip'), signal);
    }

    /**
     * What became of an operation, or null if the server does not know it, as after a restart. Sent without the API
     * client, which would go to the sign-in page: a restore ends the session it was started in.
     */
    static async getOperation(id: string): Promise<BackupOperation | null> {
        const response = await fetch(`${ApiClient.getBaseURL()}/backups/operations/${encodeURIComponent(id)}`, { cache: 'no-store' });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error('The state of the operation is not available');
        return (await response.json()).data;
    }
}
