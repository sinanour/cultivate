import { Cell, ColumnType } from './backup.types';

/**
 * How a column type travels between PostgreSQL and a cell. Both directions go through text, as the driver's own
 * conversions lose precision (timestamps become milliseconds, JSON numbers become floating point).
 */
interface Codec {
    /** SQL for the value as text */
    read: (column: string) => string;
    parse: (text: string) => Exclude<Cell, null>;
    format: (cell: Exclude<Cell, null>) => string;
    /** SQL that turns that text, a possibly null expression, into a value of the column's type */
    write: (text: string, nativeType: string) => string;
}

const asText = (column: string) => `${column}::text`;
const cast = (text: string, nativeType: string) => `${text}::${nativeType}`;
const epochMicros = (column: string) => `(extract(epoch FROM ${column}) * 1000000)::bigint::text`;

const TEXT: Codec = { read: asText, parse: (text) => text, format: String, write: cast };
const INTEGER: Codec = { ...TEXT, parse: Number };
const TIMESTAMP: Codec = { read: epochMicros, parse: BigInt, format: (micros) => formatMicros(BigInt(micros as bigint)), write: cast };

export const CODECS: Record<ColumnType, Codec> = {
    string: TEXT,
    decimal: TEXT,
    json: TEXT,
    boolean: { ...TEXT, parse: (text) => text === 'true' },
    int32: INTEGER,
    int64: { ...TEXT, parse: BigInt },
    double: { ...TEXT, parse: Number, format: (n) => (Object.is(n, -0) ? '-0' : String(n)) },
    timestamp: TIMESTAMP,
    timestamptz: TIMESTAMP,
    date: {
        ...INTEGER,
        read: (column) => `(${column} - DATE '1970-01-01')::text`,
        write: (text) => `(DATE '1970-01-01' + ${text}::integer)`,
    },
    list: {
        ...TEXT,
        read: (column) => `to_json(${column})::text`,
        write: (text, nativeType) =>
            `CASE WHEN ${text} IS NOT NULL THEN ARRAY(SELECT json_array_elements_text(${text}::json))::${nativeType} END`,
    },
    binary: {
        read: (column) => `encode(${column}, 'hex')`,
        parse: (text) => Buffer.from(text, 'hex'),
        format: (bytes) => Buffer.from(bytes as Uint8Array).toString('hex'),
        write: (text) => `decode(${text}, 'hex')`,
    },
};

const TYPES: Record<string, ColumnType> = {
    bool: 'boolean',
    int2: 'int32',
    int4: 'int32',
    int8: 'int64',
    float4: 'double',
    float8: 'double',
    numeric: 'decimal',
    timestamp: 'timestamp',
    timestamptz: 'timestamptz',
    date: 'date',
    json: 'json',
    jsonb: 'json',
    bytea: 'binary',
};

/** The engine-neutral type for a PostgreSQL type. Anything unfamiliar is kept as its text, which casts back exactly. */
export function columnType(typeName: string, isArray: boolean): ColumnType {
    return isArray ? 'list' : (TYPES[typeName] ?? 'string');
}

/** Microseconds since 1970 as a UTC timestamp that PostgreSQL reads, including years it writes with an era. */
export function formatMicros(micros: bigint): string {
    const millis = micros / 1000n - (micros % 1000n < 0n ? 1n : 0n);
    const date = new Date(Number(millis));
    const year = date.getUTCFullYear();
    const digits = (value: number | bigint, length: number) => String(value).padStart(length, '0');
    return (
        `${digits(year > 0 ? year : 1 - year, 4)}-${digits(date.getUTCMonth() + 1, 2)}-${digits(date.getUTCDate(), 2)} ` +
        `${digits(date.getUTCHours(), 2)}:${digits(date.getUTCMinutes(), 2)}:${digits(date.getUTCSeconds(), 2)}` +
        `.${digits(date.getUTCMilliseconds(), 3)}${digits(micros - millis * 1000n, 3)}+00${year > 0 ? '' : ' BC'}`
    );
}
