import { createHmac, timingSafeEqual } from "node:crypto";
import { appSecret } from "@/lib/appSecret";

// A public form asks the server for a signed start time when the visitor
// first touches it and sends it back with the submission. The browser cannot
// forge how long the form was open, and a bot that skips the page has no token.

export const MIN_FORM_TIME_MS = 3000;
const MAX_FORM_AGE_MS = 12 * 60 * 60 * 1000;
// Two server instances may disagree on the time by a little
const CLOCK_SKEW_MS = 5000;

export type FormStartCheck = "ok" | "tooFast" | "invalid";

function sign(issuedAt: string): string {
  return createHmac("sha256", appSecret()).update(`form-start:${issuedAt}`).digest("base64url");
}

export function issueFormStartToken(now: number = Date.now()): string {
  const issuedAt = String(now);
  return `${issuedAt}.${sign(issuedAt)}`;
}

/**
 * "invalid" covers a missing, forged or stale token (something a person using
 * the page never sends); "tooFast" a real token sent under the minimum.
 */
export function checkFormStartToken(token: unknown, now: number = Date.now()): FormStartCheck {
  if (typeof token !== "string") return "invalid";
  const parts = token.split(".");
  if (parts.length !== 2) return "invalid";
  const [issuedAt, signature] = parts;
  if (!/^\d{1,15}$/.test(issuedAt) || !signature) return "invalid";

  const expected = Buffer.from(sign(issuedAt));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return "invalid";

  const age = now - Number(issuedAt);
  if (age < -CLOCK_SKEW_MS || age > MAX_FORM_AGE_MS) return "invalid";
  return age < MIN_FORM_TIME_MS ? "tooFast" : "ok";
}
