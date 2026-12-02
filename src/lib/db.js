/**
 * Prisma client singleton for both processes (web and worker).
 * Adapted from AhaReading src/lib/db.js on 2026-11-27: the generated client is imported with its
 * `.ts` extension so plain Node (type stripping, Node >= 22.18) can load it (Brief v1 change 18).
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";
import { DB_CONNECT_MS, DB_STATEMENT_MS, DB_QUERY_MS, DB_IDLE_MS } from "./timeouts.js";

const globalForPrisma = globalThis;

// pg's defaults wait forever for a connection or a query; a blackholed database must fail fast (AHA rule 5).
export const POOL_OPTIONS = Object.freeze({
  connectionTimeoutMillis: DB_CONNECT_MS,
  idleTimeoutMillis: DB_IDLE_MS,
  max: 10,
  statement_timeout: DB_STATEMENT_MS,
  query_timeout: DB_QUERY_MS,
  // Pin the session to UTC (ENG-R1-16): DB-side DEFAULT CURRENT_TIMESTAMP and any bare now() then
  // agree with Prisma's UTC DateTime values on a laptop in Pacific time too.
  options: "-c TimeZone=UTC",
});

function createPrismaClient() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL, ...POOL_OPTIONS });
  return new PrismaClient({ adapter });
}

/** Prisma client singleton (reused across hot reloads in development). */
const prisma = globalForPrisma.prisma ?? createPrismaClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export default prisma;
