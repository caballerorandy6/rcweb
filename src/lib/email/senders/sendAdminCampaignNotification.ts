import { ADMIN_EMAIL } from "../adminEmail";
import { sendEmailWithQuota } from "@/lib/sendEmailWithQuota";
import { escapeHtml } from "@/lib/sanitize";
import { SITE_BASE_URL } from "@/lib/projectUrl";
import { BOUNCE_RATE_LIMIT, bounceRate, deliveryTotal, formatRate, type DeliveryCounts } from "@/lib/emailCampaign/deliveryRules";

// Notices to the admin about a campaign that sends its batches on its own.
// They count against the daily quota, in the part campaigns cannot use.

const FROM = "RC Web Solutions <no-reply@rcweb.dev>";

type Notice = { subject: string; sent: number };

const row = (label: string, value: string | number) => `<p><strong>${label}:</strong> ${escapeHtml(String(value))}</p>`;
const panelLink = `<p><a href="${SITE_BASE_URL}/newsletter">Open Newsletter in the panel</a></p>`;
/** A subject line is plain text: no line breaks, and short */
const subjectPart = (value: string) => value.replace(/[\r\n]+/g, " ").slice(0, 80);

export async function sendCampaignPausedNotification(campaign: Notice & { remaining: number; lastBatch: DeliveryCounts }) {
  const { lastBatch } = campaign;
  return sendEmailWithQuota({
    from: FROM,
    to: ADMIN_EMAIL,
    subject: `Campaign paused, too many bounces - ${subjectPart(campaign.subject)}`,
    html: `
      <h2>Campaign paused: too many bounces</h2>
      ${row("Campaign", campaign.subject)}
      ${row("Last batch", `${lastBatch.bounced} of ${deliveryTotal(lastBatch)} emails bounced (${formatRate(bounceRate(lastBatch))}; the limit is ${formatRate(BOUNCE_RATE_LIMIT)})`)}
      ${row("Sent so far", campaign.sent)}
      ${row("Still to send", campaign.remaining)}
      <p>No more batches go out until you resume the campaign. The addresses that bounced are already excluded. If you resume it, it keeps sending until it ends, even if more emails bounce.</p>
      ${panelLink}
    `,
  });
}

export async function sendCampaignCompletedNotification(campaign: Notice & { total: DeliveryCounts }) {
  const { total } = campaign;
  return sendEmailWithQuota({
    from: FROM,
    to: ADMIN_EMAIL,
    subject: `Campaign completed - ${subjectPart(campaign.subject)}`,
    html: `
      <h2>Campaign completed</h2>
      ${row("Campaign", campaign.subject)}
      ${row("Emails sent", campaign.sent)}
      ${row("Delivered", total.delivered)}
      ${row("Bounced", total.bounced)}
      ${row("Spam complaints", total.complained)}
      ${row("Awaiting result", total.awaiting)}
      <p>Contacts who join from now on do not get this campaign.</p>
      ${panelLink}
    `,
  });
}
