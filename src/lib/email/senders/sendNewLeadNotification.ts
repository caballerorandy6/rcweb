import { reportError } from "@/lib/reportError";
import { Resend } from "resend";
import { sendCountedEmail } from "@/lib/sendEmailWithQuota";
import { render } from "@react-email/components";
import NewLeadNotificationEmail from "../templates/NewLeadNotificationEmail";
import { ADMIN_EMAIL } from "../adminEmail";
import { visitorReplyTo } from "../replyTo";

const resend = new Resend(process.env.RESEND_API_KEY);

interface SendNewLeadNotificationParams {
  leadName: string;
  leadEmail?: string;
  leadPhone?: string;
  source: string;
  message?: string;
}

export async function sendNewLeadNotification({
  leadName,
  leadEmail,
  leadPhone,
  source,
  message,
}: SendNewLeadNotificationParams): Promise<{ success: boolean; error?: string }> {
  try {
    const createdAt = new Date().toLocaleString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "America/Chicago",
    });

    const emailHtml = await render(
      NewLeadNotificationEmail({
        leadName,
        leadEmail,
        leadPhone,
        source,
        message,
        createdAt,
      })
    );

    const sourceLabels: Record<string, string> = {
      contact_form: "Contact Form",
      guide_download: "Guide Download",
      blog_subscription: "Blog Subscription",
      blog_resubscribe_request: "Asked to rejoin the newsletter",
      sms_opt_in: "SMS",
      exit_intent: "Exit Intent",
    };

    const sourceLabel = sourceLabels[source] || source;

    const { error } = await sendCountedEmail(resend, {
      from: "RC Web CRM <crm@rcweb.dev>",
      to: ADMIN_EMAIL,
      // "Reply" goes to the lead when they left an address (an SMS opt-in has none)
      replyTo: visitorReplyTo(leadEmail),
      subject: `🔔 New Lead: ${leadName} (${sourceLabel})`,
      html: emailHtml,
    });

    if (error) {
      reportError("Error sending lead notification", error, { tags: { feature: "email" } });
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (error) {
    reportError("Error in sendNewLeadNotification", error, { tags: { feature: "email" } });
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
