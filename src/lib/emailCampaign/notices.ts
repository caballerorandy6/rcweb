import { prisma } from "@/lib/prisma";
import { reportError } from "@/lib/reportError";
import { campaignAudience } from "@/lib/emailCampaign/audience";
import { campaignDelivery } from "@/lib/emailCampaign/delivery";
import { NO_DELIVERY } from "@/lib/emailCampaign/deliveryRules";
import {
  sendCampaignCompletedNotification,
  sendCampaignPausedNotification,
} from "@/lib/email/senders/sendAdminCampaignNotification";

/**
 * Emails the admin what each campaign still owes them, once: the run that
 * clears the mark sends the email. If it cannot be sent, the mark goes back
 * and the next daily run tries again.
 */
export async function sendPendingCampaignNotices(): Promise<number> {
  const owed = await prisma.emailCampaign.findMany({
    where: { pendingNotice: { not: null } },
    select: { id: true, subject: true, emailsSent: true, lastBatchSentAt: true, pendingNotice: true },
    orderBy: { createdAt: "asc" },
  });

  let sent = 0;
  for (const campaign of owed) {
    const notice = campaign.pendingNotice;
    const { count } = await prisma.emailCampaign.updateMany({
      where: { id: campaign.id, pendingNotice: notice },
      data: { pendingNotice: null },
    });
    if (count === 0) continue;

    let error: unknown;
    try {
      const delivery = (await campaignDelivery([campaign])).get(campaign.id);
      let result;
      if (notice === "completed") {
        result = await sendCampaignCompletedNotification({
          subject: campaign.subject,
          sent: campaign.emailsSent,
          total: delivery?.total ?? NO_DELIVERY,
        });
      } else {
        const audience = await campaignAudience(campaign.id);
        result = await sendCampaignPausedNotification({
          subject: campaign.subject,
          sent: audience.sent,
          remaining: audience.remaining.length,
          lastBatch: delivery?.lastBatch ?? NO_DELIVERY,
        });
      }
      if (result.success) {
        sent++;
        continue;
      }
      error = new Error(result.error);
    } catch (caught) {
      error = caught;
    }
    reportError("A campaign notice to the admin was not sent", error, { tags: { feature: "campaigns" } });
    await prisma.emailCampaign.updateMany({
      where: { id: campaign.id, pendingNotice: null },
      data: { pendingNotice: notice },
    });
  }
  return sent;
}
