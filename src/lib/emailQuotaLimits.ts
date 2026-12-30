// The daily email limits, with no database import: the server (emailQuota.ts)
// and the admin's Newsletter panel read the same numbers and the same rules.
import { businessDay, dayStartInstant } from "@/lib/businessCalendar";

export const DAILY_LIMIT = 100; // Resend free plan limit

// Campaigns may use the day's emails up to this mark: the rest stays for
// quotes, invoices, milestones and the admin's notices, which are sent one
// by one later in the day and must not find the quota spent on marketing
export const TRANSACTIONAL_RESERVE = 20;
export const CAMPAIGN_DAILY_LIMIT = DAILY_LIMIT - TRANSACTIONAL_RESERVE;

/** Midnight UTC that starts the day of `date`: the quota is counted per UTC day */
export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/**
 * The last batch must be older than this for another one to go out at `now`.
 * One batch a day, on both calendars: the UTC day, which the quota is counted
 * by, and the Houston day, so a batch at 10 am is not followed by another at
 * 7 pm the same evening, when the UTC day has already changed.
 */
export function campaignDayStart(now: Date): Date {
  return new Date(Math.min(startOfUtcDay(now).getTime(), dayStartInstant(businessDay(now)).getTime()));
}

export function canSendNextCampaignBatch(lastBatchSentAt: Date | null, now: Date = new Date()): boolean {
  return !lastBatchSentAt || lastBatchSentAt < campaignDayStart(now);
}

/**
 * Days a campaign of `totalEmails` takes at best, one batch a day. It takes
 * more when other emails already used part of a day's campaign quota.
 */
export function campaignBatchCount(totalEmails: number): number {
  return Math.max(0, Math.ceil(totalEmails / CAMPAIGN_DAILY_LIMIT));
}
