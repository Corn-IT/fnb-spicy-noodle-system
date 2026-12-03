import 'dotenv/config';
import { defineConfig } from 'prisma/config';
import { requirePostgresTls } from './src/common/prisma/postgres-tls';

const databaseUrl = process.env.FNB_DATABASE_URL ?? process.env.DATABASE_URL;
if (databaseUrl) {
  process.env.DATABASE_URL = process.env.NODE_ENV === 'production' ? requirePostgresTls(databaseUrl) : databaseUrl;
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'node --import tsx prisma/seed.ts',
  },
  ...(databaseUrl ? { datasource: { url: databaseUrl } } : {}),
});
