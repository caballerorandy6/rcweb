// Not a Server Action module: nothing here checks who is asking. Its callers
// do: the panel's actions with requireAdmin, the cron route with CRON_SECRET.
import { Resend } from "resend";
import type { Locale } from "@/i18n/routing";
import type { EmailCampaign } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { reportError } from "@/lib/reportError";
import { COMPANY } from "@/lib/company";
import { listUnsubscribeHeaders } from "@/lib/unsubscribe";
import { deleteContactEmails } from "@/lib/deleteContactEmails";
import { checkAndReserveEmailQuota, getCurrentQuota, releaseEmailQuota } from "@/lib/emailQuota";
import { TRANSACTIONAL_RESERVE, canSendNextCampaignBatch } from "@/lib/emailQuotaLimits";
import { campaignAudience } from "@/lib/emailCampaign/audience";
import { campaignDelivery, checkCampaignDelivery } from "@/lib/emailCampaign/delivery";
import {
  BOUNCE_RATE_LIMIT,
  NO_DELIVERY,
  bounceRate,
  deliveryTotal,
  formatRate,
  isOverBounceLimit,
  type DeliveryCounts,
} from "@/lib/emailCampaign/deliveryRules";
import { withCampaignFooter } from "@/lib/emailCampaign/footer";
import { OPEN_STATUSES, claimCampaignBatch, releaseCampaignBatch } from "@/lib/emailCampaign/lock";
import type { CampaignRecipient } from "@/lib/emailCampaign/recipients";

const resend = new Resend(process.env.RESEND_API_KEY!);

const CAMPAIGN_FROM = "RC Web Solutions <no-reply@rcweb.dev>";
const RETRY_AFTER_MS = 2000;

/**
 * One recipient's copy: their own unsubscribe link in the body and in the
 * headers, and the sender's postal address. The sender is a no-reply address,
 * so "Reply" goes to the company's inbox instead of being lost.
 */
export function campaignEmail(to: string, locale: Locale, subject: string, html: string) {
  return {
    from: CAMPAIGN_FROM,
    replyTo: COMPANY.contactEmail,
    to,
    subject,
    html: withCampaignFooter(html, to, locale),
    headers: listUnsubscribeHeaders(to),
  };
}

/**
 * Written before the batch goes to Resend: if the request dies before the
 * results are saved, the next batch skips these addresses instead of
 * emailing them twice (a missed email is better than a duplicate).
 */
async function logPending(campaignId: string, batch: CampaignRecipient[]): Promise<string[]> {
  const ids = batch.map(() => crypto.randomUUID());
  await prisma.campaignEmailLog.createMany({
    data: batch.map((recipient, index) => ({
      id: ids[index],
      campaignId,
      emailAddress: recipient.to,
      contactName: recipient.contactName,
      status: "pending",
    })),
  });
  return ids;
}

/** Only this batch's rows: a "pending" left by an earlier batch that died must stay */
const dropLogs = (ids: string[]) => prisma.campaignEmailLog.deleteMany({ where: { id: { in: ids } } });

type HandOff =
  /** One entry per email: Resend's id, null (not accepted) or undefined (Resend did not mention it) */
  | { kind: "answered"; ids: (string | null | undefined)[] }
  /** Resend refused the batch: nothing went out */
  | { kind: "rejected"; message: string }
  /** No clear answer: the batch may have gone out */
  | { kind: "unknown"; message: string };

/**
 * Hands the batch to Resend. A network failure or a Resend error says nothing
 * about whether the emails left, so it asks once more with the same
 * idempotency key: Resend answers with the first attempt's result, if there
 * was one, instead of sending again.
 */
async function handOff(emails: ReturnType<typeof campaignEmail>[], idempotencyKey: string): Promise<HandOff> {
  let message = "no answer";
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { data, error } = await resend.batch.send(emails, { idempotencyKey });
      if (data?.data) {
        const answers = data.data;
        return {
          kind: "answered",
          ids: emails.map((_, index) => (answers[index] ? answers[index].id || null : undefined)),
        };
      }
      if (error) {
        message = error.message;
        const status = error.statusCode;
        const refused = status !== null && status >= 400 && status < 500 && status !== 409;
        // On the second attempt the first one may already have gone out
        if (refused && attempt === 1) return { kind: "rejected", message };
      }
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    if (attempt === 1) await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
  }
  return { kind: "unknown", message };
}

/** Reserves as many campaign emails as today still allows, up to `wanted` */
async function reserveCampaignQuota(wanted: number): Promise<{ reserved: number; message: string }> {
  let message = "";
  // Another email may take the last ones between the two steps: look again
  for (let attempt = 0; attempt < 3; attempt++) {
    const quota = await getCurrentQuota({ campaign: true });
    message = `Daily campaign limit reached (${Math.min(quota.used, quota.limit)}/${quota.limit}): the last ${TRANSACTIONAL_RESERVE} emails of the day stay free for quotes, invoices and notices.`;
    if (quota.available === 0) break;
    const reservation = await checkAndReserveEmailQuota(Math.min(wanted, quota.available), { campaign: true });
    if (reservation.canSend) return { reserved: reservation.reserved, message };
  }
  return { reserved: 0, message };
}

export type ClaimedBatchResult =
  | {
      kind: "sent";
      /** Accepted by Resend in this batch */
      sent: number;
      failed: number;
      /** Handed over with no answer: counted as sent, never repeated */
      unconfirmed: number;
      totalSent: number;
      remaining: number;
      completed: boolean;
    }
  | { kind: "nobody"; totalSent: number }
  | { kind: "quota"; message: string }
  | { kind: "rejected"; message: string };

/** The campaign has nobody left: it ends here, and whoever joins later does not get it */
async function completeCampaign(id: string, totalSent: number, notify: boolean) {
  await prisma.emailCampaign.update({
    where: { id },
    data: {
      status: "completed",
      completedAt: new Date(),
      emailsSent: totalSent,
      totalEmails: totalSent,
      autoSend: false,
      pauseReason: null,
      pausedAt: null,
      skippedAt: null,
      skipReason: null,
      pendingNotice: notify ? "completed" : null,
    },
  });
}

/**
 * Sends today's batch of a campaign the caller has already claimed. "quota"
 * and "rejected", like a thrown error, mean that nothing went out: the caller
 * decides what happens with its claim.
 */
export async function sendClaimedBatch(
  campaign: { id: string; subject: string; htmlContent: string },
  { batchAt, notify }: { batchAt: Date; notify: boolean }
): Promise<ClaimedBatchResult> {
  const { sent: alreadySent, remaining } = await campaignAudience(campaign.id);
  if (remaining.length === 0) {
    await completeCampaign(campaign.id, alreadySent, notify);
    return { kind: "nobody", totalSent: alreadySent };
  }

  const { reserved, message } = await reserveCampaignQuota(remaining.length);
  if (reserved === 0) return { kind: "quota", message };

  const batch = remaining.slice(0, reserved);
  let emails: ReturnType<typeof campaignEmail>[];
  let logIds: string[];
  try {
    emails = batch.map(({ to, locale }) => campaignEmail(to, locale, campaign.subject, campaign.htmlContent));
    logIds = await logPending(campaign.id, batch);
  } catch (error) {
    await releaseEmailQuota(reserved);
    throw error;
  }

  const answer = await handOff(emails, `campaign-${campaign.id}-${batchAt.getTime()}`);
  const ids = answer.kind === "answered" ? answer.ids : batch.map(() => undefined);
  const sent = ids.filter((id) => id).length;
  const failedEmails = batch.filter((_, index) => ids[index] === null).map(({ to }) => to);

  if (answer.kind === "rejected" || failedEmails.length === batch.length) {
    await dropLogs(logIds);
    await releaseEmailQuota(reserved);
    return {
      kind: "rejected",
      message: answer.kind === "rejected" ? answer.message : "Resend accepted none of the emails in this batch.",
    };
  }
  if (answer.kind === "unknown") {
    reportError("A campaign batch got no answer from Resend", new Error(answer.message), {
      tags: { feature: "campaigns" },
      extra: { campaignId: campaign.id, emails: batch.length },
    });
  }

  const totalSent = alreadySent + batch.length - failedEmails.length;
  const left = remaining.length - batch.length;
  const result = {
    kind: "sent" as const,
    sent,
    failed: failedEmails.length,
    unconfirmed: batch.length - sent - failedEmails.length,
    totalSent,
    remaining: left,
    completed: left === 0,
  };

  // From here the emails are out. If saving fails, the "pending" rows keep
  // everybody from getting a second copy, and the campaign goes on tomorrow
  try {
    // The emails Resend did not mention stay "pending"
    const answered = batch.flatMap((recipient, index) =>
      ids[index] === undefined
        ? []
        : [
            {
              id: logIds[index],
              campaignId: campaign.id,
              emailAddress: recipient.to,
              contactName: recipient.contactName,
              resendId: ids[index],
              status: ids[index] ? "sent" : "failed",
              errorMessage: ids[index] ? null : "Failed to send",
            },
          ]
    );
    if (answered.length > 0) {
      await prisma.$transaction([
        prisma.campaignEmailLog.deleteMany({ where: { id: { in: answered.map(({ id }) => id) } } }),
        prisma.campaignEmailLog.createMany({ data: answered }),
      ]);
    }
    if (failedEmails.length > 0) {
      await releaseEmailQuota(failedEmails.length);
      await deleteContactEmails(failedEmails);
    }
    if (result.completed) {
      await completeCampaign(campaign.id, totalSent, notify);
    } else {
      await prisma.emailCampaign.update({
        where: { id: campaign.id },
        data: {
          status: "in_progress",
          emailsSent: totalSent,
          totalEmails: totalSent + left,
          skippedAt: null,
          skipReason: null,
        },
      });
    }
  } catch (error) {
    reportError("A campaign batch went out but its results were not saved", error, {
      tags: { feature: "campaigns" },
      extra: { campaignId: campaign.id, emails: batch.length },
    });
  }
  return result;
}

/**
 * True while the last batch bounced over the limit and the admin has accepted
 * neither that batch nor sending the whole campaign whatever bounces
 */
export function awaitsBounceDecision(
  campaign: { lastBatchSentAt: Date | null; bouncesAcceptedFor: Date | null; sendDespiteBounces: boolean },
  lastBatch: DeliveryCounts
): boolean {
  if (campaign.sendDespiteBounces) return false;
  return isOverBounceLimit(lastBatch) && campaign.bouncesAcceptedFor?.getTime() !== campaign.lastBatchSentAt?.getTime();
}

export const bounceFigures = (lastBatch: DeliveryCounts) =>
  `${lastBatch.bounced} of the ${deliveryTotal(lastBatch)} emails in the last batch bounced (${formatRate(bounceRate(lastBatch))}; the limit is ${formatRate(BOUNCE_RATE_LIMIT)})`;

export type NextBatchResult =
  | ClaimedBatchResult
  | {
      kind: "not_found" | "closed" | "paused" | "already_today" | "resend_unavailable" | "bounces";
      message: string;
    };

/**
 * Sends today's batch of an active campaign, from the cron or from the panel.
 * It answers instead of throwing for everything that is expected; when it
 * throws, nothing went out and the batch was given back. `notify` leaves the
 * admin an email to send (the cron's case: nobody is looking at the panel).
 */
export async function sendNextCampaignBatch(
  campaignId: string,
  { notify, now = new Date() }: { notify: boolean; now?: Date }
): Promise<NextBatchResult> {
  const campaign: EmailCampaign | null = await prisma.emailCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return { kind: "not_found", message: "Campaign not found." };
  if (!OPEN_STATUSES.includes(campaign.status)) {
    return { kind: "closed", message: `This campaign is ${campaign.status}: it has no more batches.` };
  }
  if (!campaign.autoSend) {
    return { kind: "paused", message: "This campaign is paused. Resume it to send more batches." };
  }
  if (!canSendNextCampaignBatch(campaign.lastBatchSentAt, now)) {
    return { kind: "already_today", message: "This campaign already sent its batch today." };
  }

  // Before the next batch: what Resend says about the earlier ones. If it
  // cannot be asked, nothing goes out
  const check = await checkCampaignDelivery(now);
  if (!check.ok) return { kind: "resend_unavailable", message: check.message };

  // A batch that bounced too much is a warning about the whole list: the
  // campaign stops until the admin resumes it, unless they decided that this
  // one goes on anyway. With nobody left there is nothing to stop, and it
  // simply ends below
  const lastBatch = (await campaignDelivery([campaign])).get(campaign.id)?.lastBatch ?? NO_DELIVERY;
  if (awaitsBounceDecision(campaign, lastBatch) && (await campaignAudience(campaign.id)).remaining.length > 0) {
    await prisma.emailCampaign.updateMany({
      // Only the first of two runs pauses it, so the notice is owed once
      where: { id: campaign.id, autoSend: true, sendDespiteBounces: false, lastBatchSentAt: campaign.lastBatchSentAt },
      data: {
        status: "in_progress",
        autoSend: false,
        pauseReason: "bounces",
        pausedAt: now,
        pendingNotice: notify ? "paused_bounces" : null,
      },
    });
    return {
      kind: "bounces",
      message: `${bounceFigures(lastBatch)}. Nothing was sent and the campaign is paused. Bounced addresses are already excluded.`,
    };
  }

  // Only one request takes today's batch (cron twice, cron and panel, double click)
  if (!(await claimCampaignBatch(campaign.id, now))) {
    return { kind: "already_today", message: "This campaign is already being sent, went out today or was just paused." };
  }
  let result: ClaimedBatchResult;
  try {
    result = await sendClaimedBatch(campaign, { batchAt: now, notify });
  } catch (error) {
    await releaseCampaignBatch(campaign.id, campaign.lastBatchSentAt);
    throw error;
  }
  if (result.kind === "quota" || result.kind === "rejected") {
    await releaseCampaignBatch(campaign.id, campaign.lastBatchSentAt);
  }
  return result;
}
