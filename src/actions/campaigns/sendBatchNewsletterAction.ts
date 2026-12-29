"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import { Resend } from "resend";
import {
  checkAndReserveEmailQuota,
  releaseEmailQuota,
  canSendTodayForCampaign,
  getCurrentQuota,
  TRANSACTIONAL_RESERVE,
} from "@/lib/emailQuota";
import { deleteFailedEmailsAction } from "@/actions/contacts/deleteFailedEmailsAction";
import { requireAdmin } from "@/lib/authGuard";
import { listUnsubscribeHeaders } from "@/lib/unsubscribe";
import { withCampaignFooter } from "@/lib/emailCampaign/footer";
import { sendEmailWithQuota } from "@/lib/sendEmailWithQuota";
import { ADMIN_EMAIL } from "@/lib/email/adminEmail";
import { COMPANY } from "@/lib/company";
import type { Locale } from "@/i18n/routing";
import { z } from "zod";
import { claimCampaignBatch, claimNewCampaign, releaseCampaignBatch } from "@/lib/emailCampaign/lock";

type OutgoingEmail = { to: string; contactName: string };

const CAMPAIGN_FROM = "RC Web Solutions <no-reply@rcweb.dev>";

/**
 * One recipient's copy: their own unsubscribe link in the body and in the
 * headers, and the sender's postal address. The sender is a no-reply address,
 * so "Reply" goes to the company's inbox instead of being lost.
 */
function campaignEmail(to: string, contactName: string, locale: Locale, subject: string, html: string) {
  return {
    from: CAMPAIGN_FROM,
    replyTo: COMPANY.contactEmail,
    to,
    subject,
    html: withCampaignFooter(html, to, locale),
    headers: listUnsubscribeHeaders(to),
    contactName,
  };
}

type CampaignEmail = ReturnType<typeof campaignEmail>;

const toResend = ({ from, replyTo, to, subject, html, headers }: CampaignEmail) => ({
  from,
  replyTo,
  to,
  subject,
  html,
  headers,
});

/**
 * Written before the batch goes to Resend: if the request dies before the
 * results are saved, the next batch skips these addresses instead of
 * emailing them twice (a missed email is better than a duplicate).
 */
async function logPending(campaignId: string, batch: OutgoingEmail[]) {
  await prisma.campaignEmailLog.createMany({
    data: batch.map((email) => ({
      campaignId,
      emailAddress: email.to,
      contactName: email.contactName,
      status: "pending",
    })),
  });
}

async function dropPending(campaignId: string) {
  await prisma.campaignEmailLog.deleteMany({ where: { campaignId, status: "pending" } });
}

async function saveResults(
  campaignId: string,
  results: { email: OutgoingEmail; success: boolean; resendId: string | null }[]
) {
  await prisma.$transaction([
    prisma.campaignEmailLog.deleteMany({ where: { campaignId, status: "pending" } }),
    prisma.campaignEmailLog.createMany({
      data: results.map((result) => ({
        campaignId,
        emailAddress: result.email.to,
        contactName: result.email.contactName,
        resendId: result.resendId,
        status: result.success ? "sent" : "failed",
        errorMessage: result.success ? null : "Failed to send",
      })),
    }),
  ]);
}

const CampaignInputSchema = z.object({
  subject: z.string().trim().min(1, "The subject is empty").max(200, "The subject is too long (200 characters max)"),
  htmlContent: z.string().trim().min(1, "The email body is empty").max(500_000, "The email body is too large"),
  testMode: z.boolean(),
});

const resend = new Resend(process.env.RESEND_API_KEY!);

export interface BatchNewsletterResponse {
  success: boolean;
  message: string;
  campaignId?: string;
  sentCount?: number;
  totalEmails?: number;
  status?: string;
  failedCount?: number;
}

/**
 * Creates a new campaign and sends the first batch (up to available quota)
 */
export const createAndSendBatchCampaign = async (
  subject: string,
  htmlContent: string,
  testMode = false
): Promise<BatchNewsletterResponse> => {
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
      const test = campaignEmail(ADMIN_EMAIL, "Admin", "en", subject, htmlContent);
      const sent = await sendEmailWithQuota({
        from: test.from,
        replyTo: test.replyTo,
        to: test.to,
        subject: `[TEST] ${test.subject}`,
        html: test.html,
      });
      if (!sent.success) {
        return { success: false, message: `Test email not sent: ${sent.error}` };
      }
      return { success: true, message: "Test email sent to the admin inbox", sentCount: 1 };
    }

    // Get all eligible contacts with emails
    const contactsWithEmail = await prisma.contact.findMany({
      where: {
        marketingConsent: true,
        emails: {
          some: {},
        },
      },
      select: {
        name: true,
        locale: true,
        emails: {
          select: {
            email: true,
          },
        },
      },
    });

    if (contactsWithEmail.length === 0) {
      return {
        success: false,
        message: "No eligible contacts found to send.",
      };
    }

    // Create list of all emails to send
    const allEmailsToSend = contactsWithEmail.flatMap((contact) =>
      contact.emails.map((email) => campaignEmail(email.email, contact.name, contact.locale, subject, htmlContent))
    );

    if (allEmailsToSend.length === 0) {
      return { success: false, message: "No valid emails to send." };
    }

    // Only one request creates (and sends) the campaign
    const claim = await claimNewCampaign({
      subject,
      htmlContent,
      totalEmails: allEmailsToSend.length,
    });
    if (!claim.ok) {
      return { success: false, message: claim.message };
    }
    const campaign = claim.campaign;

    // Check current quota (campaigns leave a reserve for transactional emails)
    const currentQuota = await getCurrentQuota({ campaign: true });

    // Determine how many emails we can send
    const emailsToSendNow = Math.min(allEmailsToSend.length, currentQuota.available);

    // Reserve quota
    const quotaReservation =
      emailsToSendNow > 0
        ? await checkAndReserveEmailQuota(emailsToSendNow, { campaign: true })
        : { canSend: false, reserved: 0, message: undefined };

    if (!quotaReservation.canSend) {
      // Nothing went out: the campaign never existed
      await prisma.emailCampaign.delete({ where: { id: campaign.id } });
      return {
        success: false,
        message:
          quotaReservation.message ||
          `Daily campaign limit reached (${Math.min(currentQuota.used, currentQuota.limit)}/${currentQuota.limit}): the last ${TRANSACTIONAL_RESERVE} emails of the day stay free for quotes, invoices and notices. Please try again after midnight UTC.`,
      };
    }

    // Send first batch
    const firstBatch = allEmailsToSend.slice(0, emailsToSendNow);
    await logPending(campaign.id, firstBatch);

    let sendResult;
    try {
      sendResult = await resend.batch.send(firstBatch.map(toResend));
    } catch (error) {
      // Release quota and mark campaign as failed
      await releaseEmailQuota(quotaReservation.reserved);
      await dropPending(campaign.id);
      await prisma.emailCampaign.update({
        where: { id: campaign.id },
        data: { status: "failed" },
      });
      throw error;
    }

    const { data, error } = sendResult;

    if (error && !data) {
      // Complete failure - release quota and mark as failed
      await releaseEmailQuota(quotaReservation.reserved);
      await dropPending(campaign.id);
      await prisma.emailCampaign.update({
        where: { id: campaign.id },
        data: { status: "failed" },
      });
      throw new Error(error.message);
    }

    // Process individual results
    const results = data?.data?.map((response, index) => ({
      email: firstBatch[index],
      success: !!response.id,
      resendId: response.id || null,
    })) || [];

    const successCount = results.filter((r) => r.success).length;
    const failedCount = results.filter((r) => !r.success).length;

    // If all failed, release quota
    if (successCount === 0) {
      await releaseEmailQuota(quotaReservation.reserved);
      await dropPending(campaign.id);
      await prisma.emailCampaign.update({
        where: { id: campaign.id },
        data: { status: "failed" },
      });
      return {
        success: false,
        message: "The campaign was processed, but no emails could be sent.",
      };
    }

    // Release quota for failed emails
    if (failedCount > 0) {
      await releaseEmailQuota(failedCount);
    }

    // Save individual email logs
    await saveResults(campaign.id, results);

    // Automatically delete failed emails from contacts
    if (failedCount > 0) {
      const failedEmails = results
        .filter((r) => !r.success)
        .map((r) => r.email.to);

      if (failedEmails.length > 0) {
        await deleteFailedEmailsAction(failedEmails);
      }
    }

    // Update campaign status
    const newStatus =
      successCount >= allEmailsToSend.length ? "completed" : "in_progress";

    await prisma.emailCampaign.update({
      where: { id: campaign.id },
      data: {
        emailsSent: successCount,
        status: newStatus,
        lastBatchSentAt: new Date(),
        completedAt: newStatus === "completed" ? new Date() : null,
      },
    });

    const remainingEmails = allEmailsToSend.length - successCount;

    if (remainingEmails > 0) {
      return {
        success: true,
        message: `First batch sent! ${successCount} emails sent successfully${failedCount > 0 ? `, ${failedCount} failed` : ""}. ${remainingEmails} emails remaining. Continue after midnight UTC.`,
        campaignId: campaign.id,
        sentCount: successCount,
        totalEmails: allEmailsToSend.length,
        status: newStatus,
        failedCount,
      };
    }

    return {
      success: true,
      message: `Campaign completed! All ${successCount} emails sent successfully${failedCount > 0 ? ` (${failedCount} failed)` : ""}.`,
      campaignId: campaign.id,
      sentCount: successCount,
      totalEmails: allEmailsToSend.length,
      status: newStatus,
      failedCount,
    };
  } catch (error: unknown) {
    reportError("Error creating batch campaign", error, { tags: { feature: "campaigns" } });
    let message = "An unexpected server error occurred.";
    if (error && typeof error === "object" && "message" in error) {
      message = (error as { message: string }).message;
    }
    return {
      success: false,
      message,
    };
  }
};

/**
 * Continue sending emails for an existing campaign
 */
export const continueBatchCampaign = async (
  campaignId: string
): Promise<BatchNewsletterResponse> => {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    return { success: false, message: authCheck.error };
  }
  if (!z.uuid().safeParse(campaignId).success) {
    return { success: false, message: "Campaign not found." };
  }

  try {
    // Get campaign details
    const campaign = await prisma.emailCampaign.findUnique({
      where: { id: campaignId },
    });

    if (!campaign) {
      return {
        success: false,
        message: "Campaign not found.",
      };
    }

    if (campaign.status === "completed") {
      return {
        success: false,
        message: "Campaign already completed.",
      };
    }

    // Check if we can send today (based on last sent date)
    const canSendCheck = await canSendTodayForCampaign(campaign.lastBatchSentAt);

    if (!canSendCheck.canSend) {
      return {
        success: false,
        message: canSendCheck.message!,
        campaignId: campaign.id,
        sentCount: campaign.emailsSent,
        totalEmails: campaign.totalEmails,
        status: campaign.status,
      };
    }

    // Only one request takes today's batch (double click, second tab)
    if (!(await claimCampaignBatch(campaign.id))) {
      return {
        success: false,
        message: "This campaign is already being sent or went out today.",
        campaignId: campaign.id,
        sentCount: campaign.emailsSent,
        totalEmails: campaign.totalEmails,
        status: campaign.status,
      };
    }
    const previous = { status: campaign.status, lastBatchSentAt: campaign.lastBatchSentAt };

    // Get emails already sent for this campaign ("pending": a batch whose
    // request died after handing it to Resend; never send those twice)
    const sentEmailsLog = await prisma.campaignEmailLog.findMany({
      where: {
        campaignId: campaign.id,
        status: { in: ["sent", "pending"] },
      },
      select: {
        emailAddress: true,
      },
    });

    const sentEmailAddresses = new Set(sentEmailsLog.map((log) => log.emailAddress));

    // Get all current eligible contacts
    const contactsWithEmail = await prisma.contact.findMany({
      where: {
        marketingConsent: true,
        emails: {
          some: {},
        },
      },
      select: {
        name: true,
        locale: true,
        emails: {
          select: {
            email: true,
          },
        },
      },
    });

    // Create list of all current emails
    const allCurrentEmails = contactsWithEmail.flatMap((contact) =>
      contact.emails.map((email) =>
        campaignEmail(email.email, contact.name, contact.locale, campaign.subject, campaign.htmlContent)
      )
    );

    // Filter out already sent emails
    const remainingEmails = allCurrentEmails.filter(
      (email) => !sentEmailAddresses.has(email.to)
    );

    if (remainingEmails.length === 0) {
      await prisma.emailCampaign.update({
        where: { id: campaign.id },
        data: {
          status: "completed",
          completedAt: new Date(),
        },
      });

      return {
        success: true,
        message: "Campaign already completed. No more emails to send.",
        campaignId: campaign.id,
        sentCount: campaign.emailsSent,
        totalEmails: campaign.totalEmails,
        status: "completed",
      };
    }

    // Check current quota (campaigns leave a reserve for transactional emails)
    const currentQuota = await getCurrentQuota({ campaign: true });

    if (currentQuota.available === 0) {
      await releaseCampaignBatch(campaign.id, previous);
      return {
        success: false,
        message: `Daily campaign limit reached (${Math.min(currentQuota.used, currentQuota.limit)}/${currentQuota.limit}): the last ${TRANSACTIONAL_RESERVE} emails of the day stay free for quotes, invoices and notices. Please try again after midnight UTC.`,
        campaignId: campaign.id,
        sentCount: campaign.emailsSent,
        totalEmails: campaign.totalEmails,
        status: campaign.status,
      };
    }

    // Determine how many we can send
    const emailsToSendNow = Math.min(remainingEmails.length, currentQuota.available);

    // Reserve quota
    const quotaReservation = await checkAndReserveEmailQuota(emailsToSendNow, { campaign: true });

    if (!quotaReservation.canSend) {
      await releaseCampaignBatch(campaign.id, previous);
      return {
        success: false,
        message: quotaReservation.message || "Unable to reserve email quota.",
        campaignId: campaign.id,
        sentCount: campaign.emailsSent,
        totalEmails: campaign.totalEmails,
        status: campaign.status,
      };
    }

    // Send next batch
    const nextBatch = remainingEmails.slice(0, emailsToSendNow);
    await logPending(campaign.id, nextBatch);

    let sendResult;
    try {
      sendResult = await resend.batch.send(nextBatch.map(toResend));
    } catch (error) {
      // Release quota and give the batch back
      await releaseEmailQuota(quotaReservation.reserved);
      await dropPending(campaign.id);
      await releaseCampaignBatch(campaign.id, previous);
      throw error;
    }

    const { data, error } = sendResult;

    if (error && !data) {
      await releaseEmailQuota(quotaReservation.reserved);
      await dropPending(campaign.id);
      await releaseCampaignBatch(campaign.id, previous);
      throw new Error(error.message);
    }

    // Process individual results
    const results = data?.data?.map((response, index) => ({
      email: nextBatch[index],
      success: !!response.id,
      resendId: response.id || null,
    })) || [];

    const successCount = results.filter((r) => r.success).length;
    const failedCount = results.filter((r) => !r.success).length;

    // If all failed, release quota
    if (successCount === 0) {
      await releaseEmailQuota(quotaReservation.reserved);
      await dropPending(campaign.id);
      await releaseCampaignBatch(campaign.id, previous);
      return {
        success: false,
        message: "No emails could be sent in this batch.",
        campaignId: campaign.id,
        sentCount: campaign.emailsSent,
        totalEmails: campaign.totalEmails,
        status: campaign.status,
      };
    }

    // Release quota for failed emails
    if (failedCount > 0) {
      await releaseEmailQuota(failedCount);
    }

    // Save individual email logs
    await saveResults(campaign.id, results);

    // Automatically delete failed emails from contacts
    if (failedCount > 0) {
      const failedEmails = results
        .filter((r) => !r.success)
        .map((r) => r.email.to);

      if (failedEmails.length > 0) {
        await deleteFailedEmailsAction(failedEmails);
      }
    }

    // Update campaign
    const totalSent = campaign.emailsSent + successCount;
    const newStatus = remainingEmails.length - successCount <= 0 ? "completed" : "in_progress";

    await prisma.emailCampaign.update({
      where: { id: campaign.id },
      data: {
        emailsSent: totalSent,
        status: newStatus,
        lastBatchSentAt: new Date(),
        completedAt: newStatus === "completed" ? new Date() : null,
      },
    });

    const remaining = remainingEmails.length - successCount;

    if (remaining > 0) {
      return {
        success: true,
        message: `Batch sent! ${successCount} emails sent${failedCount > 0 ? `, ${failedCount} failed` : ""}. Progress: ${totalSent}/${campaign.totalEmails}. ${remaining} remaining.`,
        campaignId: campaign.id,
        sentCount: totalSent,
        totalEmails: campaign.totalEmails,
        status: newStatus,
        failedCount,
      };
    }

    return {
      success: true,
      message: `Campaign completed! Total: ${totalSent} emails sent successfully${failedCount > 0 ? ` (${failedCount} failed)` : ""}.`,
      campaignId: campaign.id,
      sentCount: totalSent,
      totalEmails: campaign.totalEmails,
      status: newStatus,
      failedCount,
    };
  } catch (error: unknown) {
    reportError("Error continuing batch campaign", error, { tags: { feature: "campaigns" } });
    let message = "An unexpected server error occurred.";
    if (error && typeof error === "object" && "message" in error) {
      message = (error as { message: string }).message;
    }
    return {
      success: false,
      message,
    };
  }
};

/**
 * Get all campaigns with their status
 */
export const getAllCampaigns = async () => {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, campaigns: [] };
    }

    const campaigns = await prisma.emailCampaign.findMany({
      orderBy: { createdAt: "desc" },
    });

    return {
      success: true,
      campaigns,
    };
  } catch (error) {
    reportError("Error fetching campaigns", error, { tags: { feature: "campaigns" } });
    return {
      success: false,
      campaigns: [],
    };
  }
};
