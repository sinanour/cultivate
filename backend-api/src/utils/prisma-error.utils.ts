import type { Prisma } from '@prisma/client';

/** What the database driver says about an error, as Prisma's driver adapter passes it on. */
interface DriverError {
    /** PostgreSQL's error code */
    originalCode?: string;
    table?: string;
    constraint?: { fields?: string[]; index?: string };
}

function driverError(error: Prisma.PrismaClientKnownRequestError): DriverError | undefined {
    return (error.meta?.driverAdapterError as { cause?: DriverError } | undefined)?.cause;
}

/** PostgreSQL's code for the error, such as 23505 for a unique violation. */
export function postgresErrorCode(error: Prisma.PrismaClientKnownRequestError): string | undefined {
    return driverError(error)?.originalCode;
}

/** The fields whose values must be unique, of a P2002 error. */
export function uniqueConstraintFields(error: Prisma.PrismaClientKnownRequestError): string[] | undefined {
    const { constraint, table } = driverError(error) ?? {};
    if (constraint?.fields) return constraint.fields;
    if (!constraint?.index) return undefined;
    // Prisma names these indexes <table>_<field>_<field>_key, and no field has an underscore in its name
    const fields = /^(.+)_key$/.exec(constraint.index)?.[1];
    return table && fields?.startsWith(`${table}_`) ? fields.slice(table.length + 1).split('_') : [constraint.index];
}

/** The foreign key a P2003 error is about. */
export function foreignKeyName(error: Prisma.PrismaClientKnownRequestError): string | undefined {
    const constraint = driverError(error)?.constraint;
    return constraint?.index ? `${constraint.index} (index)` : constraint?.fields?.join(', ');
}
