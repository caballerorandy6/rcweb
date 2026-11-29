/**
 * Session cookies are signed JWTs: on their own they stay valid until they
 * expire, even after signing out. Each one carries the admin's
 * `sessionVersion` from the moment of login, and signing out adds one to it
 * in the database, so every cookie issued before stops being accepted. A
 * deactivated or deleted admin loses the session the same way.
 */
export function isSessionCurrent(
  tokenVersion: unknown,
  admin: { isActive: boolean; sessionVersion: number } | null
): boolean {
  if (!admin || !admin.isActive) return false;
  // Cookies issued before the version existed count as version 0
  const version = tokenVersion === undefined ? 0 : tokenVersion;
  return version === admin.sessionVersion;
}
