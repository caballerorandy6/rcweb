// src/lib/email/senders/sendContactConfirmationEmail.tsx

import { emailTranslator } from "../i18n";
import { render } from "@react-email/components";
import {
  ContactConfirmationEmail,
  type ContactConfirmationEmailProps,
} from "../templates";
import { ADMIN_EMAIL } from "../adminEmail";
import { sendEmailWithQuota } from "@/lib/sendEmailWithQuota";

export interface SendContactConfirmationEmailParams
  extends Omit<ContactConfirmationEmailProps, "siteUrl"> {
  customerEmail: string;
}

export async function sendContactConfirmationEmail(
  params: SendContactConfirmationEmailParams
): Promise<{ success: boolean; error?: string }> {
  const { customerEmail, customerName, locale } = params;
  const siteUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://www.rcweb.dev";

  try {
    const html = await render(
      <ContactConfirmationEmail customerName={customerName} locale={locale} siteUrl={siteUrl} />
    );

    const result = await sendEmailWithQuota({
      from: "RC Web Solutions <contactus@rcweb.dev>",
      to: customerEmail,
      // Replies must land in the inbox that is actually monitored.
      replyTo: ADMIN_EMAIL,
      subject: emailTranslator(locale)("contact.subject"),
      html,
    });

    if (result.success) {
      return { success: true };
    } else {
      return { success: false, error: result.error };
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    // Logs only: the caller reports the failed result to Sentry with its context
    console.error("❌ Error sending contact confirmation email:", errorMessage);
    return { success: false, error: errorMessage };
  }
}
