// Not a Server Action module: with "use server" every export here became an
// endpoint a visitor could call (read, reserve or release the daily quota).
import { prisma } from "@/lib/prisma";

const DAILY_LIMIT = 100; // Resend free plan limit

// Campaigns may use the day's emails up to this mark: the rest stays for
// quotes, invoices, milestones and the admin's notices, which are sent one
// by one later in the day and must not find the quota spent on marketing
export const TRANSACTIONAL_RESERVE = 20;
const CAMPAIGN_DAILY_LIMIT = DAILY_LIMIT - TRANSACTIONAL_RESERVE;

export interface QuotaScope {
  /** A marketing campaign: stops at the campaign limit, below the daily one */
  campaign?: boolean;
}

const ceiling = (scope?: QuotaScope) => (scope?.campaign ? CAMPAIGN_DAILY_LIMIT : DAILY_LIMIT);

/**
 * Get today's date in UTC (YYYY-MM-DD format for consistent daily tracking)
 */
function getTodayUTC(): Date {
  const now = new Date();
  const todayUTC = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return todayUTC;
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

/**
 * Get time until next reset (midnight UTC)
 */
export async function getTimeUntilReset(): Promise<{
  hours: number;
  minutes: number;
  resetTime: Date;
}> {
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  tomorrow.setUTCHours(0, 0, 0, 0);

  const diffMs = tomorrow.getTime() - now.getTime();
  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));

  return {
    hours,
    minutes,
    resetTime: tomorrow,
  };
}

/**
 * Check if we can send today (based on last sent date, not 24 hours)
 */
export async function canSendTodayForCampaign(lastBatchSentAt: Date | null): Promise<{
  canSend: boolean;
  message?: string;
  hoursUntilReset?: number;
}> {
  if (!lastBatchSentAt) {
    return { canSend: true };
  }

  const today = getTodayUTC();
  const lastSentDate = new Date(
    Date.UTC(
      lastBatchSentAt.getUTCFullYear(),
      lastBatchSentAt.getUTCMonth(),
      lastBatchSentAt.getUTCDate()
    )
  );

  // If last sent was before today (UTC), we can send
  if (lastSentDate < today) {
    return { canSend: true };
  }

  // Last sent was today, need to wait until tomorrow
  const resetInfo = await getTimeUntilReset();

  return {
    canSend: false,
    message: `Campaign already sent today. Please wait until midnight UTC (${resetInfo.hours}h ${resetInfo.minutes}m remaining).`,
    hoursUntilReset: resetInfo.hours,
  };
}
