import { FileHandle, open } from 'fs/promises';
import { gunzipSync, gzipSync } from 'zlib';
import { AsyncBuffer, FileMetaData, parquetMetadataAsync, parquetReadObjects, SchemaElement } from 'hyparquet';
import { ByteWriter, ParquetWriter } from 'hyparquet-writer';
import { BackupColumn, Cell, ColumnType, RowBatches } from './backup.types';

/** Parquet's description of each column type. */
const ELEMENTS: Record<ColumnType, Omit<SchemaElement, 'name' | 'repetition_type'>> = {
    string: { type: 'BYTE_ARRAY', converted_type: 'UTF8' },
    boolean: { type: 'BOOLEAN' },
    int32: { type: 'INT32' },
    int64: { type: 'INT64' },
    double: { type: 'DOUBLE' },
    decimal: { type: 'BYTE_ARRAY', converted_type: 'UTF8' },
    timestamp: { type: 'INT64', logical_type: { type: 'TIMESTAMP', isAdjustedToUTC: false, unit: 'MICROS' } },
    timestamptz: { type: 'INT64', logical_type: { type: 'TIMESTAMP', isAdjustedToUTC: true, unit: 'MICROS' } },
    date: { type: 'INT32', converted_type: 'DATE' },
    // As text: few tools read Parquet's JSON type, and the library would re-encode it
    json: { type: 'BYTE_ARRAY', converted_type: 'UTF8' },
    list: { type: 'BYTE_ARRAY', converted_type: 'UTF8' },
    binary: { type: 'BYTE_ARRAY' },
};

const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });

/**
 * Leaves values as they are stored. The library's own parser turns timestamps into Dates, which drops microseconds.
 */
const RAW_PARSERS = {
    timestampFromMicroseconds: (micros: bigint) => micros,
    dateFromDays: (days: number) => days,
    stringFromBytes: (bytes: Uint8Array | undefined) => bytes && utf8.decode(bytes),
};

const compressors = { GZIP: (bytes: Uint8Array): Uint8Array => gzipSync(bytes) };
const decompressors = { GZIP: (bytes: Uint8Array): Uint8Array => gunzipSync(bytes) };

/** Writes rows to a new Parquet file, one row group per batch. Returns the number of rows. */
export async function writeParquetTable(path: string, columns: BackupColumn[], rows: RowBatches): Promise<number> {
    const file = await open(path, 'wx', 0o600);
    try {
        const buffer = new ByteWriter();
        const writer = new ParquetWriter({
            writer: buffer,
            schema: [
                { name: 'root', num_children: columns.length },
                ...columns.map(({ name, type, nullable }): SchemaElement => ({
                    name,
                    ...ELEMENTS[type],
                    repetition_type: nullable ? 'OPTIONAL' : 'REQUIRED',
                })),
            ],
            codec: 'GZIP',
            compressors,
            statistics: false,
            createdBy: 'cultivate',
        });

        let count = 0;
        for await (const batch of rows) {
            if (batch.length === 0) continue;
            await writer.write({
                columnData: columns.map(({ name }, i) => ({ name, data: batch.map((row) => row[i]) })),
                rowGroupSize: batch.length,
            });
            count += batch.length;
            await drain(buffer, file);
        }
        await writer.finish();
        await drain(buffer, file);
        await file.sync();
        return count;
    } finally {
        await file.close();
    }
}

/** What a Parquet file says of itself, without reading its rows. */
export async function describeParquetTable(path: string): Promise<{ columns: string[]; rows: number }> {
    const handle = await open(path, 'r');
    try {
        const metadata = await parquetMetadataAsync(await asyncBuffer(handle));
        return { columns: columnNames(metadata), rows: Number(metadata.num_rows) };
    } finally {
        await handle.close();
    }
}

/** Reads the rows of a Parquet file, one batch per row group. */
export async function* readParquetTable(path: string, columns: BackupColumn[]): RowBatches & AsyncGenerator<Cell[][]> {
    const handle = await open(path, 'r');
    try {
        const file = await asyncBuffer(handle);
        const metadata = await parquetMetadataAsync(file);
        const names = columnNames(metadata);
        const missing = columns.filter((column) => !names.includes(column.name));
        if (missing.length > 0) throw new Error(`The file has no column ${missing.map((c) => c.name).join(', ')}`);

        let rowStart = 0;
        for (const group of metadata.row_groups) {
            const rowEnd = rowStart + Number(group.num_rows);
            const objects = await parquetReadObjects({
                file, metadata, rowStart, rowEnd, compressors: decompressors, parsers: RAW_PARSERS as never,
                // Without this, plain bytes would be decoded as text
                utf8: false,
            });
            yield objects.map((row) => columns.map(({ name }) => (row[name] ?? null) as Cell));
            rowStart = rowEnd;
        }
    } finally {
        await handle.close();
    }
}

const columnNames = (metadata: FileMetaData): string[] => metadata.schema.slice(1).map((element) => element.name);

/** The file as the library reads it: piece by piece. */
async function asyncBuffer(handle: FileHandle): Promise<AsyncBuffer> {
    const { size } = await handle.stat();
    return {
        byteLength: size,
        async slice(start: number, end = size): Promise<ArrayBuffer> {
            const bytes = new Uint8Array(end - start);
            await handle.read(bytes, 0, bytes.length, start);
            return bytes.buffer;
        },
    };
}

/** Moves what the writer has buffered to the file. Its `offset`, which the format refers to, keeps counting. */
async function drain(buffer: ByteWriter, file: FileHandle): Promise<void> {
    const bytes = buffer.getBytes();
    for (let written = 0; written < bytes.length;) {
        written += (await file.write(bytes, written, bytes.length - written)).bytesWritten;
    }
    buffer.index = 0;
}
