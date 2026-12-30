import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { appSecret } from "@/lib/appSecret";
import { rateLimiters } from "@/lib/rateLimit";

// Brute-force protection of the admin sign-in. The limits are counted so that
// knowing the admin's email is not enough to keep them out:
//
//   email + network   5 failures   stops guessing from one place, and only there
//   network          20 failures   stops trying many emails from one place
//   email            50 failures   stops a guess spread over many networks
//
// The last one is the only limit strangers could fill on purpose, so it does
// not apply to a browser that already signed in: that one carries a signed
// cookie and has its own 5 failures, whatever happens elsewhere. All of them
// are sliding windows of 15 minutes (see rateLimiters), and an attempt that is
// refused is not counted, so insisting does not make the wait longer.

export const DEVICE_COOKIE = "rcweb.login-device";
/** Renewed on every sign-in */
export const DEVICE_MAX_AGE_S = 90 * 24 * 60 * 60;

const sign = (email: string, id: string, issuedAt: string) =>
  createHmac("sha256", appSecret()).update(`login-device:${email}:${id}:${issuedAt}`).digest("base64url");

/** Value of the cookie that marks this browser as one where `email` signed in */
export function issueDeviceToken(email: string, now: number = Date.now()): string {
  const id = randomUUID();
  const issuedAt = String(now);
  return `${id}.${issuedAt}.${sign(email, id, issuedAt)}`;
}

/** The id of a device where `email` signed in, or null for any other value */
export function readDeviceToken(token: unknown, email: string, now: number = Date.now()): string | null {
  if (typeof token !== "string") return null;
  const match = /^([0-9a-f-]{36})\.(\d{1,15})\.([\w-]{43})$/.exec(token);
  if (!match) return null;
  const [, id, issuedAt, signature] = match;
  if (!timingSafeEqual(Buffer.from(sign(email, id, issuedAt)), Buffer.from(signature))) return null;
  return now - Number(issuedAt) <= DEVICE_MAX_AGE_S * 1000 ? id : null;
}

/**
 * What counts as one place on the internet: an IPv4 address, or the /64 of an
 * IPv6 one, since a single connection can use every address of its /64.
 */
export function networkOf(ip: string): string {
  const address = ip.trim().toLowerCase();
  if (!address.includes(":")) return address;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped) return mapped[1];
  const [head, tail] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0");
  const groups = tail === undefined ? left : [...left, ...zeros, ...right];
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export type LoginAttempt = {
  /** The password was right: the attempt stops counting, and so do the typos before it */
  succeeded(): Promise<void>;
};

/**
 * Counts a sign-in attempt before the password is checked, so attempts sent
 * at the same time cannot slip past the limit together. Null: refuse it.
 */
export async function startLoginAttempt({
  email,
  ip,
  deviceId,
}: {
  /** Lowercased */
  email: string;
  ip: string;
  /** From readDeviceToken */
  deviceId: string | null;
}): Promise<LoginAttempt | null> {
  const network = networkOf(ip);
  const own = deviceId
    ? { limiter: rateLimiters.loginDevice, key: deviceId }
    : { limiter: rateLimiters.loginPair, key: `${network}|${email}` };
  const shared = deviceId
    ? []
    : [
        { limiter: rateLimiters.loginNetwork, key: network },
        { limiter: rateLimiters.loginAccount, key: email },
      ];

  const giveBacks: (() => Promise<void>)[] = [];
  for (const { limiter, key } of [own, ...shared]) {
    const giveBack = await limiter.take(key);
    if (!giveBack) {
      await Promise.all(giveBacks.map((undo) => undo()));
      return null;
    }
    giveBacks.push(giveBack);
  }

  return {
    async succeeded() {
      await Promise.all([own.limiter.reset(own.key), ...giveBacks.slice(1).map((undo) => undo())]);
    },
  };
}
