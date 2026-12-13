import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import * as Sentry from "@sentry/nextjs";
import { prisma } from "@/lib/prisma";

// Sliding-window rate limiting backed by Postgres (table RateLimitHit).
// Every allowed call stores one row; a key is blocked while it has `limit`
// rows younger than `windowMs`. No external service involved, and if the
// database query itself fails the request is allowed (fail-open) and the
// error is reported to Sentry.

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  /** Unix time (ms) when the window opens again */
  reset: number;
}

interface LimiterOptions {
  prefix: string;
  limit: number;
  windowMs: number;
}

// Rows older than this are removed opportunistically (1 % of the calls)
const RETENTION_MS = 24 * 60 * 60 * 1000;

export function createLimiter({ prefix, limit, windowMs }: LimiterOptions) {
  const fullKey = (key: string) => `${prefix}:${key}`;

  async function countRecent(key: string, now: number, db: Pick<typeof prisma, "rateLimitHit"> = prisma) {
    return db.rateLimitHit.count({
      where: { key: fullKey(key), createdAt: { gt: new Date(now - windowMs) } },
    });
  }

  async function resetAt(key: string, now: number) {
    const oldest = await prisma.rateLimitHit.findFirst({
      where: { key: fullKey(key), createdAt: { gt: new Date(now - windowMs) } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });
    return (oldest?.createdAt.getTime() ?? now) + windowMs;
  }

  function report(error: unknown) {
    Sentry.captureException(error, { tags: { feature: "rate-limit", prefix } });
  }

  return {
    /** Records one hit for the key and tells whether it is within the limit */
    async limit(key: string): Promise<RateLimitResult> {
      const now = Date.now();
      try {
        // Count and record under a lock on the key: two requests at the same
        // instant must not both see "one left" and both get through
        const count = await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${fullKey(key)}))`;
          const recent = await countRecent(key, now, tx);
          if (recent < limit) {
            await tx.rateLimitHit.create({ data: { key: fullKey(key) } });
          }
          return recent;
        });
        if (count >= limit) {
          return { success: false, limit, remaining: 0, reset: await resetAt(key, now) };
        }
        if (Math.random() < 0.01) {
          await prisma.rateLimitHit.deleteMany({
            where: { createdAt: { lt: new Date(now - RETENTION_MS) } },
          });
        }
        return { success: true, limit, remaining: limit - count - 1, reset: now + windowMs };
      } catch (error) {
        report(error);
        return { success: true, limit, remaining: 0, reset: now };
      }
    },

    /** True while the key has reached the limit; records nothing */
    async isBlocked(key: string): Promise<boolean> {
      try {
        return (await countRecent(key, Date.now())) >= limit;
      } catch (error) {
        report(error);
        return false;
      }
    },

    /** Records one hit without checking the limit (e.g. a failed login) */
    async hit(key: string): Promise<void> {
      try {
        await prisma.rateLimitHit.create({ data: { key: fullKey(key) } });
      } catch (error) {
        report(error);
      }
    },

    /** Forgets every hit of the key (e.g. after a successful login) */
    async reset(key: string): Promise<void> {
      try {
        await prisma.rateLimitHit.deleteMany({ where: { key: fullKey(key) } });
      } catch (error) {
        report(error);
      }
    },
  };
}

export type RateLimiter = ReturnType<typeof createLimiter>;

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

// Rate limiters for different endpoints
export const rateLimiters = {
  // Chat API: 10 requests per minute (protect the model costs)
  chat: createLimiter({ prefix: "chat", limit: 10, windowMs: MINUTE }),

  // Chat API per visitor over a day: one visitor cannot use up the whole
  // day's budget below
  chatDaily: createLimiter({ prefix: "chat-day", limit: 10, windowMs: DAY }),

  // Chat API for everyone together: the chat is barely used, so the model
  // bill is capped at 30 replies a day even when many IPs attack at once.
  // The Gemini quota of the rc-web-solutions project is also 30 a day.
  chatGlobal: createLimiter({ prefix: "chat-all", limit: 30, windowMs: DAY }),

  // Contact form and similar public forms: 5 requests per minute
  contact: createLimiter({ prefix: "contact", limit: 5, windowMs: MINUTE }),

  // General API: 60 requests per minute
  api: createLimiter({ prefix: "api", limit: 60, windowMs: MINUTE }),

  // Portal link emails: 3 per subscriber every 15 minutes, whoever asks
  portalLink: createLimiter({ prefix: "portal-link", limit: 3, windowMs: 15 * MINUTE }),

  // An email the admin sends a customer by hand (milestone notice, payment
  // link): a double click or a second tab must not send it twice
  customerEmail: createLimiter({ prefix: "customer-email", limit: 1, windowMs: MINUTE }),

  // Texts to the business number forwarded to the admin's inbox: someone
  // texting in a loop must not flood it nor spend the email quota
  inboundSms: createLimiter({ prefix: "inbound-sms", limit: 5, windowMs: 60 * MINUTE }),

  // Login: 5 failed attempts per account lock it for 15 minutes
  login: createLimiter({ prefix: "login", limit: 5, windowMs: 15 * MINUTE }),
};

/**
 * Get client IP from request
 */
export function getClientIp(request: NextRequest | Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  const realIp = request.headers.get("x-real-ip");

  if (forwardedFor) {
    return forwardedFor.split(",")[0].trim();
  }

  if (realIp) {
    return realIp;
  }

  return "anonymous";
}

/**
 * Rate limit check for Server Actions (no NextRequest available).
 * Reads the caller IP from request headers via next/headers.
 */
export async function checkActionRateLimit(
  limiter: RateLimiter
): Promise<{ success: boolean; error?: string }> {
  const headerList = await headers();
  const forwardedFor = headerList.get("x-forwarded-for");
  const ip =
    forwardedFor?.split(",")[0].trim() ||
    headerList.get("x-real-ip") ||
    "anonymous";

  const { success } = await limiter.limit(ip);

  if (!success) {
    return {
      success: false,
      error: "Too many requests. Please try again later.",
    };
  }

  return { success: true };
}

/**
 * Rate limit check for route handlers; returns the 429 response when blocked.
 */
export async function checkRateLimit(
  request: NextRequest,
  limiter: RateLimiter
): Promise<{ success: boolean; response?: NextResponse }> {
  const ip = getClientIp(request);
  const { success, limit, reset, remaining } = await limiter.limit(ip);

  if (!success) {
    return {
      success: false,
      response: NextResponse.json(
        { error: "Too many requests. Please try again later." },
        {
          status: 429,
          headers: {
            "X-RateLimit-Limit": limit.toString(),
            "X-RateLimit-Remaining": remaining.toString(),
            "X-RateLimit-Reset": reset.toString(),
          },
        }
      ),
    };
  }

  return { success: true };
}
