// Not a Server Action module: with "use server" every export here became an
// endpoint a visitor could call (read, reserve or release the daily quota).
import { prisma } from "@/lib/prisma";
import {
  CAMPAIGN_DAILY_LIMIT,
  DAILY_LIMIT,
  TRANSACTIONAL_RESERVE,
  startOfUtcDay,
} from "@/lib/emailQuotaLimits";

export { TRANSACTIONAL_RESERVE };

export interface QuotaScope {
  /** A marketing campaign: stops at the campaign limit, below the daily one */
  campaign?: boolean;
}

const ceiling = (scope?: QuotaScope) => (scope?.campaign ? CAMPAIGN_DAILY_LIMIT : DAILY_LIMIT);

/**
 * Get today's date in UTC (YYYY-MM-DD format for consistent daily tracking)
 */
function getTodayUTC(): Date {
  return startOfUtcDay(new Date());
}

/**
 * Get current quota usage for today
 */
export async function getCurrentQuota(scope?: QuotaScope): Promise<{
  date: Date;
  used: number;
  available: number;
  limit: number;
}> {
  const today = getTodayUTC();

  const quota = await prisma.dailyEmailQuota.findUnique({
    where: { date: today },
  });

  const used = quota?.emailsSent ?? 0;
  const limit = ceiling(scope);

  return {
    date: today,
    used,
    available: Math.max(0, limit - used),
    limit,
  };
}

/**
 * Check if we can send the requested number of emails
 * If yes, reserve the quota (increment the counter)
 */
export async function checkAndReserveEmailQuota(
  emailCount: number,
  scope?: QuotaScope
): Promise<{
  canSend: boolean;
  available: number;
  reserved: number;
  message?: string;
}> {
  if (emailCount <= 0) {
    return {
      canSend: false,
      available: 0,
      reserved: 0,
      message: "Email count must be greater than 0",
    };
  }

  const today = getTodayUTC();
  const limit = ceiling(scope);

  // Today's row may not exist yet: two first sends of the day must not both
  // try to create it (that threw a unique violation)
  await prisma.dailyEmailQuota.createMany({
    data: [{ date: today, emailsSent: 0 }],
    skipDuplicates: true,
  });

  // Check and reserve in one statement: two reservations at the same instant
  // cannot both take the last free emails
  const { count } = await prisma.dailyEmailQuota.updateMany({
    where: { date: today, emailsSent: { lte: limit - emailCount } },
    data: { emailsSent: { increment: emailCount } },
  });

  if (count === 0) {
    const quota = await prisma.dailyEmailQuota.findUnique({ where: { date: today } });
    const available = Math.max(0, limit - (quota?.emailsSent ?? 0));
    return {
      canSend: false,
      available,
      reserved: 0,
      message: scope?.campaign
        ? `Daily campaign limit reached. Only ${available} of ${limit} campaign emails available today (${TRANSACTIONAL_RESERVE} stay free for quotes, invoices and notices). Resets at midnight UTC.`
        : `Daily limit reached. Only ${available} of ${limit} emails available today. Resets at midnight UTC.`,
    };
  }

  const quota = await prisma.dailyEmailQuota.findUnique({ where: { date: today } });
  return {
    canSend: true,
    available: Math.max(0, limit - (quota?.emailsSent ?? emailCount)),
    reserved: emailCount,
  };
}

/**
 * Release reserved quota if sending fails
 * (rollback the reservation)
 */
export async function releaseEmailQuota(emailCount: number): Promise<void> {
  if (emailCount <= 0) return;

  const today = getTodayUTC();

  await prisma.dailyEmailQuota.updateMany({
    where: {
      date: today,
      emailsSent: {
        gte: emailCount, // Only decrement if we have enough
      },
    },
    data: {
      emailsSent: {
        decrement: emailCount,
      },
    },
  });
}
