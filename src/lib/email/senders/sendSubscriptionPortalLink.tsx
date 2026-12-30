// src/lib/email/senders/sendSubscriptionPortalLink.tsx

import { reportError } from "@/lib/reportError";
import { emailTranslator } from "../i18n";
import { Resend } from "resend";
import { sendCountedEmail } from "@/lib/sendEmailWithQuota";
import { render } from "@react-email/components";
import { subscriptionPlanName } from "@/lib/maintenancePlan";
import { ADMIN_EMAIL } from "../adminEmail";
import {
  SubscriptionPortalLinkEmail,
  type SubscriptionPortalLinkEmailProps,
} from "../templates";

export interface SendSubscriptionPortalLinkParams
  extends SubscriptionPortalLinkEmailProps {
  customerEmail: string;
}

export async function sendSubscriptionPortalLink(
  resend: Resend,
  params: SendSubscriptionPortalLinkParams
): Promise<{ success: boolean; error?: string }> {
  const { customerEmail, customerName, locale } = params;
  // The stored plan name is the English one
  const links = params.links.map((link) => ({
    ...link,
    planName: subscriptionPlanName(link.planName, locale),
  }));

  try {
    const html = await render(
      <SubscriptionPortalLinkEmail
        customerName={customerName}
        locale={locale}
        links={links}
      />
    );

    const { error: sendError } = await sendCountedEmail(resend, {
      from: "RC Web Solutions <contactus@rcweb.dev>",
      to: customerEmail,
      replyTo: ADMIN_EMAIL,
      subject: emailTranslator(locale)("subscription.portalSubject"),
      html,
    });
    if (sendError) throw new Error(sendError.message);

    return { success: true };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    reportError("Error sending subscription portal link", error, { tags: { feature: "email" } });
    return { success: false, error: errorMessage };
  }
}
