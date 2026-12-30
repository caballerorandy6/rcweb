"use server";

import { reportError } from "@/lib/reportError";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { optOutEmail } from "@/lib/emailOptOut";
import { Resend } from "resend";
import { sendCountedEmail } from "@/lib/sendEmailWithQuota";
import { auth } from "@/lib/auth";
import { checkActionRateLimit, rateLimiters } from "@/lib/rateLimit";
import { escapeHtml } from "@/lib/sanitize";
import { isValidUnsubscribeToken } from "@/lib/unsubscribe";
import { emailTranslator } from "@/lib/email/i18n";
import { localizePathname } from "@/i18n/paths";
import { SITE_BASE_URL } from "@/lib/projectUrl";
import type { ActionResultSimple } from "@/types/common";

const resend = new Resend(process.env.RESEND_API_KEY!);

const EmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/**
 * Stops marketing emails to an address. The caller proves the address is
 * theirs with the signed token of the link in our emails; the admin can do it
 * for anyone from the contact list. The answer never tells whether the
 * address is in the database.
 */
export async function unsubscribeFromEmailAction(
  email: string,
  token?: string | null
): Promise<ActionResultSimple> {
  const t = await getTranslations("Actions");
  try {
    const rateCheck = await checkActionRateLimit(rateLimiters.contact);
    if (!rateCheck.success) {
      return { success: false, error: t("unsubscribe.tooMany") };
    }

    const parsed = EmailSchema.safeParse(email);
    if (!parsed.success) {
      return { success: false, error: t("unsubscribe.invalidLink") };
    }
    const address = parsed.data;

    const allowed =
      isValidUnsubscribeToken(address, typeof token === "string" ? token : null) ||
      (await auth())?.user?.role === "ADMIN";
    if (!allowed) {
      return { success: false, error: t("unsubscribe.invalidLink") };
    }

    const contact = await optOutEmail(address);

    // Unknown or already unsubscribed: nothing to change, nothing to send
    if (!contact) {
      return { success: true };
    }

    // The confirmation is a courtesy, in the contact's language: the
    // unsubscribe already happened
    const te = emailTranslator(contact.locale);
    const home = `${SITE_BASE_URL}${localizePathname("/", contact.locale)}`;
    const { error: sendError } = await sendCountedEmail(resend, {
      from: "RC Web Solutions <no-reply@rcweb.dev>",
      to: address,
      subject: te("unsubscribe.subject"),
      html: `
        <div style="font-family: sans-serif; max-width: 600px; margin: auto; background: #f9fafb; padding: 24px; border-radius: 12px;">
          <h1 style="text-align: center; color: #374151;">${escapeHtml(te("unsubscribe.heading"))}</h1>
          <p style="color: #374151;">${escapeHtml(te("unsubscribe.greeting", { name: contact.name || "" }))}</p>
          <p style="color: #374151;">${escapeHtml(te("unsubscribe.body", { email: address }))}</p>
          <p style="color: #6b7280; font-size: 14px;">${escapeHtml(te("unsubscribe.note"))}</p>
          <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;">
          <p style="text-align: center; font-size: 12px;">
            <a href="${home}" style="color: #7c3aed;">${escapeHtml(te("unsubscribe.resubscribe"))}</a>
          </p>
        </div>
      `,
    });
    if (sendError) {
      reportError("Unsubscribe confirmation not sent", sendError, { tags: { feature: "campaigns" } });
    }

    return { success: true };
  } catch (error) {
    reportError("Error unsubscribing", error, { tags: { feature: "campaigns" } });
    return { success: false, error: t("unsubscribe.failed") };
  }
}
