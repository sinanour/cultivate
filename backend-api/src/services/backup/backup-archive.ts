import { createReadStream } from 'fs';
import { open, stat } from 'fs/promises';
import path from 'path';
import { Readable, Transform, Writable } from 'stream';
import { pipeline } from 'stream/promises';
import { createGunzip, createGzip } from 'zlib';
import { extract, Header, pack } from 'tar-stream';
import { AppError } from '../../types/errors.types';

/** Of an archive, both as uploaded and as extracted */
export const DEFAULT_MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024;

const MB = 1024 * 1024;
const MAX_ENTRIES = 1000;
const MAX_MANIFEST_BYTES = 10 * MB;

/** `<id>/manifest.json`, `<id>/import.json` or `<id>/tables/<name>.parquet`, as tar programs write them */
const FILE_PATTERN = /^(?:\.\/)?([^/]+)\/(manifest\.json|import\.json|tables\/[A-Za-z0-9_%!~*'()-][A-Za-z0-9_.%!~*'()-]*\.parquet)$/;
const DIRECTORY_PATTERN = /^(?:\.\/?|(?:\.\/)?([^/]+)(?:\/(?:tables\/?)?)?)$/;

/** The uploaded file is not a backup that can be accepted. The message says why. */
export class InvalidArchiveError extends AppError {
    constructor(reason: string) {
        super('INVALID_BACKUP_ARCHIVE', `This is not a valid backup. ${reason}`, 400);
        this.name = 'InvalidArchiveError';
    }
}

/** BACKUP_IMPORT_MAX_MB in bytes. */
export function parseMaxArchiveBytes(megabytes: string | undefined): number {
    if (!megabytes?.trim()) return DEFAULT_MAX_ARCHIVE_BYTES;
    const value = Number(megabytes);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`BACKUP_IMPORT_MAX_MB must be a positive number, not "${megabytes}"`);
    return Math.floor(value * MB);
}

/** Writes the files of a backup's directory to `destination` as a gzipped tarball, under a directory named after it. */
export async function writeArchive(directory: string, files: string[], destination: Writable): Promise<void> {
    const tarball = pack();
    const add = async () => {
        for (const file of files) {
            const source = path.join(directory, file);
            const { size, mtime } = await stat(source);
            const entry = tarball.entry({ name: `${path.basename(directory)}/${file}`, size, mtime, mode: 0o600 });
            await pipeline(createReadStream(source), entry);
        }
        tarball.finalize();
    };
    await Promise.all([
        // Fast, as the Parquet files are compressed already
        pipeline(tarball, createGzip({ level: 1 }), destination),
        add().catch((error) => {
            tarball.destroy(error as Error);
            throw error;
        }),
    ]);
}

/**
 * Extracts the archive of one backup into an existing directory with a `tables` directory in it: `<id>/manifest.json`
 * becomes `manifest.json`. Nothing but the files of a backup is accepted, and nothing outside the directory is written.
 *
 * @param inspect called with the manifest once it is extracted; what it throws ends the extraction
 * @returns the paths of the extracted files
 */
export async function extractArchive(
    archive: Readable,
    directory: string,
    maxBytes: number,
    inspect: (id: string, manifest: string) => Promise<void>
): Promise<Set<string>> {
    const files = new Set<string>();
    let root: string | null = null;
    let entries = 0;

    const accept = async ({ name, type, size }: Header, content: AsyncIterable<Uint8Array>): Promise<void> => {
        entries += 1;
        if (entries > MAX_ENTRIES) throw new InvalidArchiveError(`It has more than ${MAX_ENTRIES} files.`);

        const match = type === 'directory' ? DIRECTORY_PATTERN.exec(name) : type === 'file' ? FILE_PATTERN.exec(name) : null;
        if (!match || match[1] === '..') throw new InvalidArchiveError(`It has a file that no backup has: ${printable(name)}`);
        const [, id, file] = match;
        if (id) {
            root ??= id;
            if (id !== root) throw new InvalidArchiveError('It has more than one backup.');
        }
        // Describes the installation the file is from: see BackupStore
        if (type === 'directory' || file === 'import.json') return drain(content);

        if (files.has(file)) throw new InvalidArchiveError(`It has the file ${printable(file)} twice.`);
        files.add(file);
        if (file === 'manifest.json') {
            if (size > MAX_MANIFEST_BYTES) throw new InvalidArchiveError('Its manifest is too large.');
            const chunks: Uint8Array[] = [];
            for await (const chunk of content) chunks.push(chunk);
            const manifest = Buffer.concat(chunks);
            await write(path.join(directory, file), [manifest]);
            await inspect(id, manifest.toString('utf8'));
        } else {
            await write(path.join(directory, file), content);
        }
    };

    const untar = extract();
    let accepted: Promise<void> = Promise.resolve();
    untar.on('entry', (headers, content, next) => {
        accepted = accept(headers, content as AsyncIterable<Uint8Array>);
        accepted.then(() => next(), next);
    });
    try {
        await pipeline(archive, limit(maxBytes), createGunzip(), limit(maxBytes), untar);
        await accepted;
    } catch (error) {
        // Nothing may be written any more once this function returns
        await accepted.catch(() => undefined);
        // The gzip and tar libraries' own errors, as opposed to those of the disk and the connection
        const { code } = error as NodeJS.ErrnoException;
        if (error instanceof AppError || (code !== undefined && !code.startsWith('Z_'))) throw error;
        throw new InvalidArchiveError('It is not a gzipped tarball (.tar.gz), or a part of it is missing or damaged.');
    }
    if (!files.has('manifest.json')) throw new InvalidArchiveError('It has no manifest.');
    return files;
}

/** Passes on what it gets, up to a number of bytes. */
function limit(maxBytes: number): Transform {
    let bytes = 0;
    return new Transform({
        transform(chunk: Uint8Array, _encoding, callback) {
            bytes += chunk.length;
            if (bytes > maxBytes) callback(archiveTooLarge(maxBytes));
            else callback(null, chunk);
        },
    });
}

export const archiveTooLarge = (maxBytes: number): AppError =>
    new AppError('BACKUP_TOO_LARGE', `The backup is larger than ${Math.floor(maxBytes / MB)} MB, the most this server accepts (BACKUP_IMPORT_MAX_MB).`, 413);

/** Writes a new file and waits until it is on the disk. */
async function write(file: string, content: Iterable<Uint8Array> | AsyncIterable<Uint8Array>): Promise<void> {
    const handle = await open(file, 'wx', 0o600);
    try {
        for await (const chunk of content) await handle.appendFile(chunk);
        await handle.sync();
    } finally {
        await handle.close();
    }
}

async function drain(content: AsyncIterable<Uint8Array>): Promise<void> {
    for await (const _ of content);
}

/** A name from the archive, made fit for a message. */
const printable = (name: string): string => JSON.stringify(name.length > 100 ? `${name.slice(0, 100)}…` : name);
