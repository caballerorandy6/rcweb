/** The app's signing secret, shared by every HMAC it hands out (unsubscribe links, form timers) */
export function appSecret(): string {
  const value = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!value) throw new Error("AUTH_SECRET is not set");
  return value;
}
