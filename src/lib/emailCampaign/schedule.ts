import { canSendNextCampaignBatch, startOfUtcDay } from "@/lib/emailQuotaLimits";

// When the daily batch goes out. No database import: the server and the
// admin's Newsletter panel read the same rule.

/**
 * The hour (UTC) of /api/cron/campaigns in vercel.json. Vercel crons have no
 * time zone: 16:00 UTC is 10 am in Houston in winter and 11 am in summer.
 */
export const CAMPAIGN_CRON_HOUR_UTC = 16;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * When the cron will send this campaign's next batch, more or less: Vercel may
 * start it at any minute of the hour, so today's run counts until the hour is
 * over, unless it already ran and could not send (`skippedAt`).
 */
export function nextAutomaticBatch(
  campaign: { lastBatchSentAt: Date | null; skippedAt?: Date | null },
  now: Date = new Date()
): Date {
  let slot = new Date(startOfUtcDay(now).getTime() + CAMPAIGN_CRON_HOUR_UTC * HOUR_MS);
  const missed = (at: Date) =>
    now.getTime() >= at.getTime() + HOUR_MS || (!!campaign.skippedAt && campaign.skippedAt >= at);
  while (missed(slot) || !canSendNextCampaignBatch(campaign.lastBatchSentAt, slot)) {
    slot = new Date(slot.getTime() + DAY_MS);
  }
  return slot;
}
