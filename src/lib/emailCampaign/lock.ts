import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isSerializationConflict } from "@/lib/prismaErrors";
import { campaignDayStart } from "@/lib/emailQuotaLimits";

/** A batch that has been "sending" longer than this is taken as crashed */
export const CAMPAIGN_LOCK_MS = 10 * 60 * 1000;

/** The statuses of a campaign that still has batches to send */
export const OPEN_STATUSES = ["in_progress", "sending"];

export type NewCampaignClaim =
  | { ok: true; campaign: { id: string } }
  | { ok: false; message: string };

/**
 * Creates the campaign already marked as sending and with its daily batches
 * on, unless another batch is
 * being sent or the same subject went out a few minutes ago (a double click
 * or a second tab). The check and the insert run in one serializable
 * transaction, so two requests at the same instant cannot both pass.
 */
export async function claimNewCampaign(
  data: { subject: string; htmlContent: string; totalEmails: number },
  now: Date = new Date()
): Promise<NewCampaignClaim> {
  const recent = new Date(now.getTime() - CAMPAIGN_LOCK_MS);
  try {
    return await prisma.$transaction(
      async (tx) => {
        const busy = await tx.emailCampaign.findFirst({
          where: {
            OR: [
              { status: "sending", lastBatchSentAt: { gte: recent } },
              { subject: data.subject, createdAt: { gte: recent } },
            ],
          },
          select: { status: true },
        });
        if (busy) {
          return {
            ok: false as const,
            message:
              busy.status === "sending"
                ? "Another campaign is currently being sent. Please wait a few minutes and try again."
                : "A campaign with this subject was created a few minutes ago. Check the campaign list before sending it again.",
          };
        }
        const campaign = await tx.emailCampaign.create({
          data: {
            name: data.subject,
            subject: data.subject,
            htmlContent: data.htmlContent,
            totalEmails: data.totalEmails,
            emailsSent: 0,
            status: "sending",
            autoSend: true,
            sentAt: now,
            lastBatchSentAt: now,
          },
          select: { id: true },
        });
        return { ok: true as const, campaign };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  } catch (error) {
    // The other request won the serializable check
    if (isSerializationConflict(error)) {
      return { ok: false, message: "Another campaign is currently being sent. Please wait a few minutes and try again." };
    }
    throw error;
  }
}

/**
 * Takes today's batch of an active campaign: only one request gets it (the
 * cron, a second cron run or the panel), and only once a day. A paused
 * campaign is never taken. A batch left "sending" by a crash is taken again
 * the next day.
 */
export async function claimCampaignBatch(id: string, now: Date = new Date()): Promise<boolean> {
  const { count } = await prisma.emailCampaign.updateMany({
    where: {
      id,
      status: { in: OPEN_STATUSES },
      autoSend: true,
      OR: [{ lastBatchSentAt: null }, { lastBatchSentAt: { lt: campaignDayStart(now) } }],
    },
    data: { status: "sending", lastBatchSentAt: now },
  });
  return count === 1;
}

/** Gives the batch back when nothing was sent, so it can be tried again */
export async function releaseCampaignBatch(id: string, previousBatchAt: Date | null): Promise<void> {
  await prisma.emailCampaign.update({
    where: { id },
    data: { status: "in_progress", lastBatchSentAt: previousBatchAt },
  });
}
