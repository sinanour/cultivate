import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { BackupColumn, Cell, ColumnType, RowBatches } from '../../../services/backup/backup.types';
import { readParquetTable, writeParquetTable } from '../../../services/backup/parquet-table';

const column = (name: string, type: ColumnType, nullable = true): BackupColumn => ({ name, type, nullable, nativeType: type });

async function* batches(...groups: Cell[][][]): RowBatches & AsyncGenerator<Cell[][]> {
    yield* groups;
}

async function collect(rows: RowBatches): Promise<Cell[][][]> {
    const result: Cell[][][] = [];
    for await (const batch of rows) result.push(batch);
    return result;
}

describe('Parquet tables', () => {
    let directory: string;
    let file: string;

    beforeEach(async () => {
        directory = await mkdtemp(path.join(tmpdir(), 'cultivate-parquet-'));
        file = path.join(directory, 'table.parquet');
    });
    afterEach(() => rm(directory, { recursive: true, force: true }));

    const cases: Array<[ColumnType, Cell[]]> = [
        ['string', ['', 'plain', 'Émile “Ünïcode” 😀', '\uFEFFbyte order mark', 'line\nbreak\ttab', 'null']],
        ['boolean', [true, false]],
        ['int32', [0, -2147483648, 2147483647]],
        ['int64', [0n, -9223372036854775808n, 9223372036854775807n]],
        ['double', [0, 0.1, -1.5e300, Infinity, -Infinity]],
        ['decimal', ['12345678901234567890.123456789', '-0.10000000', '0']],
        ['timestamp', [0n, 1766620800123456n, -1n, -62135596800000000n]],
        ['timestamptz', [1766620800123456n]],
        ['date', [0, -719162, 20447]],
        ['json', ['null', '{"n": 12345678901234567890, "s": "é"}', '[1, 2.50]']],
        ['list', ['[]', '["a","b,c",null]']],
        ['binary', [new Uint8Array([0, 255, 128, 10]), new Uint8Array([])]],
    ];

    it.each(cases)('keeps %s values exactly, and nulls', async (type, values) => {
        const rows: Cell[][] = [...values, null].map((value) => [value]);
        await writeParquetTable(file, [column('value', type)], batches(rows));
        const [read] = await collect(readParquetTable(file, [column('value', type)]));
        // Buffers and Uint8Arrays with the same bytes are the same value
        const plain = (cells: Cell[][]) => cells.map(([cell]) => (cell instanceof Uint8Array ? [...cell] : cell));
        expect(plain(read)).toEqual(plain(rows));
    });

    it('writes batches as row groups and reads them back in order', async () => {
        const columns = [column('id', 'int32', false), column('name', 'string', false)];
        const groups: Cell[][][] = [0, 1, 2].map((g) => Array.from({ length: 2000 }, (_, i) => [g * 2000 + i, `name ${i % 7}`]));
        expect(await writeParquetTable(file, columns, batches(...groups))).toBe(6000);
        expect(await collect(readParquetTable(file, columns))).toEqual(groups);
    });

    it('writes a table without rows', async () => {
        const columns = [column('id', 'string', false)];
        expect(await writeParquetTable(file, columns, batches())).toBe(0);
        expect(await collect(readParquetTable(file, columns))).toEqual([]);
    });

    it('writes standard Parquet, compressed', async () => {
        const text = 'the same text over and over';
        await writeParquetTable(file, [column('text', 'string')], batches(Array.from({ length: 5000 }, (_, i) => [`${text} ${i}`])));
        const bytes = await readFile(file);
        expect(bytes.subarray(0, 4).toString()).toBe('PAR1');
        expect(bytes.subarray(-4).toString()).toBe('PAR1');
        expect(bytes.length).toBeLessThan((text.length * 5000) / 4);
    });

    it('refuses to read a column the file does not have', async () => {
        await writeParquetTable(file, [column('a', 'string')], batches([['x']]));
        await expect(collect(readParquetTable(file, [column('b', 'string')]))).rejects.toThrow('no column b');
    });
});
