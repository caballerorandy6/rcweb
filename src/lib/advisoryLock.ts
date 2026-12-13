import type { Prisma } from "@/generated/prisma/client";

/**
 * Waits for, and holds until the transaction ends, a Postgres lock named
 * `name`. Two jobs that rewrite the same rows (the cron and the "Sync now"
 * button at once) then run one after the other instead of colliding.
 */
export async function holdTransactionLock(tx: Prisma.TransactionClient, name: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${name}))`;
}
