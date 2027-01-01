import dotenv from 'dotenv';

// Loads .env when imported, as some modules create the Prisma client while they are being imported, which is before any
// statement in index.ts runs. Variables that are already set keep their values.
dotenv.config({ quiet: true });
