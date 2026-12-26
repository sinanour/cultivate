import { Readable, Writable } from 'stream';
import { buffer } from 'stream/consumers';
import { gunzipSync, gzipSync } from 'zlib';
import { extract, Header, pack } from 'tar-stream';
import { BackupStore } from '../../services/backup/backup-store';
import { BackupManifest } from '../../services/backup/backup.types';

export type ArchiveEntry = Partial<Header> & { name: string; content?: Buffer | string };

/** A gzipped tarball of these entries, whatever they are. */
export async function archiveOf(entries: ArchiveEntry[]): Promise<Buffer> {
    const tarball = pack();
    for (const { content, ...header } of entries) tarball.entry(header, content ?? '');
    tarball.finalize();
    return gzipSync(await buffer(tarball as unknown as Readable));
}

export async function entriesOf(archive: Buffer): Promise<Array<{ name: string; type: string; content: Buffer }>> {
    const entries: Array<{ name: string; type: string; content: Buffer }> = [];
    const untar = extract();
    untar.end(gunzipSync(archive));
    for await (const entry of untar) {
        const chunks: Buffer[] = [];
        for await (const chunk of entry) chunks.push(chunk as Buffer);
        entries.push({ name: entry.header.name, type: String(entry.header.type), content: Buffer.concat(chunks) });
    }
    return entries;
}

/** What the store exports, in memory. */
export async function exported(store: BackupStore, manifest: BackupManifest): Promise<Buffer> {
    const chunks: Buffer[] = [];
    await store.export(manifest, new Writable({
        write(chunk, _encoding, callback) {
            chunks.push(chunk);
            callback();
        },
    }));
    return Buffer.concat(chunks);
}
