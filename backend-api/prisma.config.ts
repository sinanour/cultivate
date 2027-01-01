import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

// The Prisma CLI does not read .env itself
dotenv.config({ quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    seed: 'ts-node prisma/seed.ts',
  },
  datasource: {
    // Not env('DATABASE_URL'), which would make `prisma generate` need a database address too
    url: process.env.DATABASE_URL,
  },
});
