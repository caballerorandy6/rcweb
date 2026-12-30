// The daily email limits, with no database import: the server (emailQuota.ts)
// and the admin's Newsletter panel read the same numbers and the same rules.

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

/** When the quota resets after `date`: the next midnight UTC */
export function nextQuotaReset(date: Date): Date {
  const reset = startOfUtcDay(date);
  reset.setUTCDate(reset.getUTCDate() + 1);
  return reset;
}

/**
 * A campaign sends one batch per UTC day: after a batch, the next one may go
 * out from the following midnight UTC (not 24 hours later).
 */
export function canSendNextCampaignBatch(lastBatchSentAt: Date | null, now: Date = new Date()): boolean {
  return !lastBatchSentAt || now >= nextQuotaReset(lastBatchSentAt);
}

/**
 * Days a campaign of `totalEmails` takes at best, one batch a day. It takes
 * more when other emails already used part of a day's campaign quota.
 */
export function campaignBatchCount(totalEmails: number): number {
  return Math.max(0, Math.ceil(totalEmails / CAMPAIGN_DAILY_LIMIT));
}
