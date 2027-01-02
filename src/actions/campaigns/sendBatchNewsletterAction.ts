"use server";

import { z } from "zod";
import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { sendEmailWithQuota } from "@/lib/sendEmailWithQuota";
import { ADMIN_EMAIL } from "@/lib/email/adminEmail";
import { OPEN_STATUSES, claimNewCampaign } from "@/lib/emailCampaign/lock";
import { campaignDelivery, checkCampaignDelivery } from "@/lib/emailCampaign/delivery";
import { BOUNCE_RATE_LIMIT, NO_DELIVERY, formatRate } from "@/lib/emailCampaign/deliveryRules";
import { campaignRecipients } from "@/lib/emailCampaign/recipients";
import { campaignAudiences } from "@/lib/emailCampaign/audience";
import {
  awaitsBounceDecision,
  bounceFigures,
  campaignEmail,
  sendClaimedBatch,
  sendNextCampaignBatch,
  type ClaimedBatchResult,
} from "@/lib/emailCampaign/batch";

const CampaignInputSchema = z.object({
  subject: z.string().trim().min(1, "The subject is empty").max(200, "The subject is too long (200 characters max)"),
  htmlContent: z.string().trim().min(1, "The email body is empty").max(500_000, "The email body is too large"),
  testMode: z.boolean(),
});

export interface CampaignActionResponse {
  success: boolean;
  message: string;
  /** The last batch bounced over the limit: the admin must confirm to resume */
  needsBounceConfirmation?: boolean;
}

const TAGS = { tags: { feature: "campaigns" } };

const failure = (error: unknown): CampaignActionResponse => ({
  success: false,
  message: error instanceof Error && error.message ? error.message : "An unexpected server error occurred.",
});

/** What a batch that went out (or found nobody left) tells the admin */
function batchMessage(result: Extract<ClaimedBatchResult, { kind: "sent" | "nobody" }>): string {
  if (result.kind === "nobody") return "Nobody is left to write to: the campaign is completed.";
  const details = [
    `${result.sent} emails sent`,
    ...(result.failed > 0 ? [`${result.failed} not accepted by Resend`] : []),
    ...(result.unconfirmed > 0
      ? [`${result.unconfirmed} without an answer from Resend (they may have gone out, so they are not sent again)`]
      : []),
  ].join(", ");
  return result.completed
    ? `Campaign completed: ${details}.`
    : `Batch done: ${details}. ${result.remaining} contacts are left; the next batch goes out on its own.`;
}

/**
 * Creates a campaign and sends its first batch. The following ones go out on
 * their own, one a day (src/lib/emailCampaign/daily.ts).
 */
export const createAndSendBatchCampaign = async (
  subject: string,
  htmlContent: string,
  testMode = false
): Promise<CampaignActionResponse> => {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    return { success: false, message: authCheck.error };
  }

  const parsed = CampaignInputSchema.safeParse({ subject, htmlContent, testMode });
  if (!parsed.success) {
    return { success: false, message: parsed.error.issues[0].message };
  }
  ({ subject, htmlContent, testMode } = parsed.data);

  try {
    // Test mode: one copy to the admin's inbox, never to a customer
    if (testMode) {
      const test = campaignEmail(ADMIN_EMAIL, "en", subject, htmlContent);
      const sent = await sendEmailWithQuota({
        from: test.from,
        replyTo: test.replyTo,
        to: test.to,
        subject: `[TEST] ${test.subject}`,
        html: test.html,
      });
      return sent.success
        ? { success: true, message: "Test email sent to the admin inbox" }
        : { success: false, message: `Test email not sent: ${sent.error}` };
    }

    // Before any campaign email: what Resend says about the earlier ones. If
    // it cannot be asked, nothing goes out
    const check = await checkCampaignDelivery();
    if (!check.ok) {
      return { success: false, message: check.message };
    }

    // Contacts with marketing emails on, minus the addresses that bounced
    // for good or reported spam
    const { recipients } = await campaignRecipients();
    if (recipients.length === 0) {
      return { success: false, message: "No eligible contacts found to send." };
    }

    // Only one request creates (and sends) the campaign
    const batchAt = new Date();
    const claim = await claimNewCampaign({ subject, htmlContent, totalEmails: recipients.length }, batchAt);
    if (!claim.ok) {
      return { success: false, message: claim.message };
    }
    const { id } = claim.campaign;

    let result: ClaimedBatchResult;
    try {
      result = await sendClaimedBatch({ id, subject, htmlContent }, { batchAt, notify: false });
    } catch (error) {
      // Nothing went out: the campaign never existed
      await prisma.emailCampaign.delete({ where: { id } });
      throw error;
    }
    if (result.kind === "quota") {
      await prisma.emailCampaign.delete({ where: { id } });
      return { success: false, message: `${result.message} Please try again after midnight UTC.` };
    }
    if (result.kind === "rejected") {
      await prisma.emailCampaign.update({ where: { id }, data: { status: "failed", autoSend: false } });
      reportError("Resend refused the first batch of a campaign", new Error(result.message), TAGS);
      return { success: false, message: `Resend refused the emails and nothing was sent: ${result.message}` };
    }
    return { success: true, message: batchMessage(result) };
  } catch (error: unknown) {
    reportError("Error creating batch campaign", error, TAGS);
    return failure(error);
  }
};

/** Sends today's batch of an active campaign now, without waiting for the daily run */
export const continueBatchCampaign = async (campaignId: string): Promise<CampaignActionResponse> => {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    return { success: false, message: authCheck.error };
  }
  if (!z.uuid().safeParse(campaignId).success) {
    return { success: false, message: "Campaign not found." };
  }

  try {
    const result = await sendNextCampaignBatch(campaignId, { notify: false });
    if (result.kind === "sent" || result.kind === "nobody") {
      return { success: true, message: batchMessage(result) };
    }
    if (result.kind === "rejected") {
      reportError("Resend refused a campaign batch", new Error(result.message), TAGS);
      return { success: false, message: `Resend refused the emails and nothing was sent: ${result.message}` };
    }
    return { success: false, message: result.message };
  } catch (error: unknown) {
    reportError("Error continuing batch campaign", error, TAGS);
    return failure(error);
  }
};

/** Stops the daily batches of a campaign, the cron's included, until it is resumed */
export const pauseCampaignAction = async (campaignId: string): Promise<CampaignActionResponse> => {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    return { success: false, message: authCheck.error };
  }
  if (!z.uuid().safeParse(campaignId).success) {
    return { success: false, message: "Campaign not found." };
  }

  try {
    const { count } = await prisma.emailCampaign.updateMany({
      where: { id: campaignId, autoSend: true, status: { in: OPEN_STATUSES } },
      data: { autoSend: false, pauseReason: "manual", pausedAt: new Date() },
    });
    return count === 1
      ? { success: true, message: "Campaign paused. No more batches go out until you resume it." }
      : { success: false, message: "This campaign was already paused or has ended." };
  } catch (error) {
    reportError("Error pausing a campaign", error, TAGS);
    return failure(error);
  }
};

/**
 * Turns the daily batches of a paused campaign on. It sends nothing now. If
 * its last batch bounced over the limit, it needs an explicit yes, which also
 * keeps the campaign going to its end whatever bounces from then on.
 */
export const resumeCampaignAction = async (
  campaignId: string,
  options: { confirmHighBounceRate?: boolean } = {}
): Promise<CampaignActionResponse> => {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    return { success: false, message: authCheck.error };
  }
  if (!z.uuid().safeParse(campaignId).success) {
    return { success: false, message: "Campaign not found." };
  }

  try {
    // The decision needs today's bounces, not the ones of the last check
    const check = await checkCampaignDelivery();
    if (!check.ok) {
      return { success: false, message: check.message.replace(/^No emails were sent\. /, "The campaign is still paused. ") };
    }

    const campaign = await prisma.emailCampaign.findUnique({
      where: { id: campaignId },
      select: { id: true, lastBatchSentAt: true, bouncesAcceptedFor: true, sendDespiteBounces: true },
    });
    if (!campaign) {
      return { success: false, message: "Campaign not found." };
    }

    const lastBatch = (await campaignDelivery([campaign])).get(campaign.id)?.lastBatch ?? NO_DELIVERY;
    const overLimit = awaitsBounceDecision(campaign, lastBatch);
    if (overLimit && options.confirmHighBounceRate !== true) {
      return {
        success: false,
        needsBounceConfirmation: true,
        message: `${bounceFigures(lastBatch)}. The campaign is still paused. Bounced addresses are already excluded. If you resume it, it keeps sending one batch a day until it ends, even if more emails bounce. You can turn that off in this card at any time.`,
      };
    }

    const { count } = await prisma.emailCampaign.updateMany({
      where: {
        id: campaign.id,
        autoSend: false,
        status: { in: OPEN_STATUSES },
        // The batch the admin decided about is still the last one
        lastBatchSentAt: campaign.lastBatchSentAt,
      },
      data: {
        autoSend: true,
        pauseReason: null,
        pausedAt: null,
        pendingNotice: null,
        skippedAt: null,
        skipReason: null,
        ...(overLimit ? { bouncesAcceptedFor: campaign.lastBatchSentAt, sendDespiteBounces: true } : {}),
      },
    });
    return count === 1
      ? {
          success: true,
          message:
            overLimit || campaign.sendDespiteBounces
              ? "Campaign resumed. Its batches go out on their own, one a day, until it ends, even if emails bounce."
              : "Campaign resumed. Its batches go out on their own again, one a day.",
        }
      : { success: false, message: "This campaign is already active or has ended." };
  } catch (error) {
    reportError("Error resuming a campaign", error, TAGS);
    return failure(error);
  }
};

/**
 * Whether a campaign that has not ended goes on however many emails bounce
 * (true) or pauses over the limit (false, how every campaign starts). It
 * sends nothing and does not resume a paused campaign.
 */
export const setSendDespiteBouncesAction = async (
  campaignId: string,
  sendDespiteBounces: boolean
): Promise<CampaignActionResponse> => {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    return { success: false, message: authCheck.error };
  }
  if (!z.uuid().safeParse(campaignId).success) {
    return { success: false, message: "Campaign not found." };
  }
  if (!z.boolean().safeParse(sendDespiteBounces).success) {
    return { success: false, message: "Invalid option." };
  }

  try {
    const { count } = await prisma.emailCampaign.updateMany({
      where: { id: campaignId, status: { in: OPEN_STATUSES } },
      data: { sendDespiteBounces },
    });
    if (count === 0) return { success: false, message: "This campaign has ended." };
    return {
      success: true,
      message: sendDespiteBounces
        ? "Saved. This campaign keeps sending until it ends, even if many emails bounce."
        : `Saved. This campaign pauses before its next batch if more than ${formatRate(BOUNCE_RATE_LIMIT)} of the last one bounced.`,
    };
  } catch (error) {
    reportError("Error changing what a campaign does with bounces", error, TAGS);
    return failure(error);
  }
};

/**
 * Get all campaigns with their status. The figures of an unfinished one are
 * counted now, so contacts who joined or left since the last batch show up.
 */
export const getAllCampaigns = async () => {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, campaigns: [] };
    }

    const rows = await prisma.emailCampaign.findMany({
      orderBy: { createdAt: "desc" },
      // The body can weigh 500 KB and the panel does not show it
      omit: { htmlContent: true },
    });
    const [delivery, audiences] = await Promise.all([
      campaignDelivery(rows),
      campaignAudiences(rows.filter(({ status }) => OPEN_STATUSES.includes(status)).map(({ id }) => id)),
    ]);
    const campaigns = rows.map((campaign) => {
      const audience = audiences.get(campaign.id);
      const lastBatch = delivery.get(campaign.id)?.lastBatch ?? NO_DELIVERY;
      return {
        ...campaign,
        emailsSent: audience?.sent ?? campaign.emailsSent,
        totalEmails: audience ? audience.sent + audience.remaining.length : campaign.totalEmails,
        delivery: delivery.get(campaign.id)?.total ?? NO_DELIVERY,
        lastBatch,
        /** Resuming it needs an explicit yes */
        bouncesOverLimit: awaitsBounceDecision(campaign, lastBatch),
      };
    });

    return { success: true, campaigns };
  } catch (error) {
    reportError("Error fetching campaigns", error, TAGS);
    return { success: false, campaigns: [] };
  }
};

/**
 * Asks Resend now how the recent campaign emails ended (delivered, bounced,
 * reported as spam) without sending anything, so the history is up to date.
 */
export const refreshCampaignDeliveryAction = async (): Promise<{ success: boolean; message: string }> => {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    return { success: false, message: authCheck.error };
  }
  try {
    const check = await checkCampaignDelivery();
    if (!check.ok) {
      // Nothing was going to be sent here: say only why the results are missing
      return { success: false, message: check.message.replace(/^No emails were sent\. /, "") };
    }
    return {
      success: true,
      message:
        check.updated === 0 && check.suppressed === 0 && check.optedOut === 0
          ? "Delivery results are up to date."
          : `Delivery results updated: ${check.updated} emails, ${check.suppressed} addresses newly excluded, ${check.optedOut} ${check.optedOut === 1 ? "contact" : "contacts"} switched to Email No.`,
    };
  } catch (error) {
    reportError("Error checking campaign delivery", error, TAGS);
    return { success: false, message: "Delivery results could not be checked." };
  }
};
