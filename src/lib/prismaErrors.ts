/** Prisma P2002: a unique constraint rejected the write (a concurrent insert won) */
export function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  );
}

/**
 * A serializable transaction lost to a concurrent one (Postgres 40001).
 * Prisma reports it as P2034, or, through the pg driver adapter, as an
 * error whose message or cause kind is "TransactionWriteConflict".
 */
export function isSerializationConflict(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const { code, message, cause } = err as { code?: string; message?: string; cause?: { kind?: string } };
  return (
    code === "P2034" ||
    code === "40001" ||
    cause?.kind === "TransactionWriteConflict" ||
    /TransactionWriteConflict|could not serialize access/.test(message ?? "")
  );
}
