import { prisma } from "@/lib/prisma";
import { reportError } from "@/lib/reportError";
import { canSendNextCampaignBatch } from "@/lib/emailQuotaLimits";
import { sendNextCampaignBatch } from "@/lib/emailCampaign/batch";
import { CAMPAIGN_LOCK_MS, OPEN_STATUSES } from "@/lib/emailCampaign/lock";
import { sendPendingCampaignNotices } from "@/lib/emailCampaign/notices";

export type DailyCampaignsOutcome = {
  ok: boolean;
  /** What happened with each campaign that was due, oldest first */
  campaigns: { id: string; result: string; sent: number }[];
  notices: number;
};

/** Shown in the campaign's card until a batch goes out */
async function recordSkip(id: string, message: string, now: Date) {
  const skipReason = message.replace(/^No emails were sent\. /, "");
  await prisma.emailCampaign.updateMany({ where: { id, autoSend: true }, data: { skippedAt: now, skipReason } });
}

/**
 * The daily run: one batch of every active campaign, oldest first, until the
 * day's campaign emails are used up. Running it twice sends nothing twice: a
 * campaign that already had its batch today is not due any more. What cannot
 * go out today waits for tomorrow's run.
 */
export async function runDailyCampaigns(now: Date = new Date()): Promise<DailyCampaignsOutcome> {
  const outcome: DailyCampaignsOutcome = { ok: true, campaigns: [], notices: 0 };

  const active = await prisma.emailCampaign.findMany({
    where: { autoSend: true, status: { in: OPEN_STATUSES } },
    select: { id: true, status: true, lastBatchSentAt: true },
    orderBy: { createdAt: "asc" },
  });
  // Another request is in the middle of a batch: let it finish, or a newer
  // campaign could take the day's emails before the older one
  const sendingNow = active.some(
    ({ status, lastBatchSentAt }) =>
      status === "sending" && !!lastBatchSentAt && now.getTime() - lastBatchSentAt.getTime() < CAMPAIGN_LOCK_MS
  );
  const due = sendingNow ? [] : active.filter(({ lastBatchSentAt }) => canSendNextCampaignBatch(lastBatchSentAt, now));

  for (const { id } of due) {
    try {
      const result = await sendNextCampaignBatch(id, { notify: true, now });
      outcome.campaigns.push({ id, result: result.kind, sent: result.kind === "sent" ? result.sent : 0 });

      if (result.kind === "resend_unavailable" || result.kind === "rejected") {
        // The next campaign would meet the same answer
        outcome.ok = false;
        reportError("The daily campaign batch was not sent", new Error(result.message), {
          tags: { feature: "campaigns" },
          extra: { campaignId: id },
        });
        await recordSkip(id, result.message, now);
        break;
      }
      if (result.kind === "quota") {
        await recordSkip(id, result.message, now);
        break;
      }
      // Another run took it between the list and the claim
      if (result.kind === "already_today") break;
    } catch (error) {
      outcome.ok = false;
      outcome.campaigns.push({ id, result: "error", sent: 0 });
      reportError("The daily campaign batch failed", error, {
        tags: { feature: "campaigns" },
        extra: { campaignId: id },
      });
      break;
    }
  }

  outcome.notices = await sendPendingCampaignNotices();
  return outcome;
}
