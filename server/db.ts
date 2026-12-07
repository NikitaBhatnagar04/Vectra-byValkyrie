import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PrismaClient } from '@prisma/client';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DATA_DIR = path.resolve(__dirname, '..', 'data');
export const UPLOADS_DIR = path.resolve(
  process.env.VECTRA_UPLOADS_DIR || path.join(DATA_DIR, 'uploads')
);

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const globalForPrisma = globalThis as unknown as {
  vectraPrisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.vectraPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.vectraPrisma = prisma;
}

export async function verifyDatabaseConnection(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      'DATABASE_URL environment variable is missing. Configure PostgreSQL in .env (see .env.example and SETUP_POSTGRESQL.md).'
    );
  }
  await prisma.$queryRaw`SELECT 1`;
}
