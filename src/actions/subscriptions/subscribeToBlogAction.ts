"use server";

import { reportError } from "@/lib/reportError";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { BlogSubscriptionData, BlogSubscriptionSchema } from "@/lib/zod";
import { sendNewLeadNotification } from "@/lib/email/senders/sendNewLeadNotification";
import { checkActionRateLimit, rateLimiters } from "@/lib/rateLimit";
import { findContactEmails } from "@/lib/contactEmail";

const SOURCE = "blog_subscription";

/**
 * Blog subscribers are newsletter contacts: the email joins (or re-joins) the
 * Contact table with marketing consent, so campaigns reach a single audience
 * and /unsubscribe works for everyone.
 */
export const subscribeToBlogAction = async (data: BlogSubscriptionData) => {
  const t = await getTranslations("Actions");

  // Every new address emails the admin: keep a script from flooding both
  const rateCheck = await checkActionRateLimit(rateLimiters.contact);
  if (!rateCheck.success) {
    return { success: false, message: t("blog.tooMany") };
  }

  const parsedData = BlogSubscriptionSchema.safeParse(data);

  if (!parsedData.success) {
    return { success: false, message: t("blog.invalid") };
  }

  // Already lowercased by the schema
  const { email } = parsedData.data;

  try {
    // Also finds the mailbox saved with capitals before emails were lowercased
    const existing = await findContactEmails(email);

    if (existing.length > 0) {
      // Same answer as a new sign-up: the form must not tell who is on the list
      if (existing.some((row) => row.contact.marketingConsent)) {
        return { success: true, message: t("blog.subscribed") };
      }

      // Known lead (or someone who unsubscribed) opting back in. Only one
      // contact when the mailbox is saved twice: one copy of each campaign
      await prisma.contact.update({
        where: { id: existing[0].contact.id },
        data: { marketingConsent: true },
      });

      return { success: true, message: t("blog.subscribed") };
    }

    await prisma.contact.create({
      data: {
        name: "Blog Subscriber",
        marketingConsent: true,
        source: SOURCE,
        emails: { create: { email } },
      },
    });

    // Admin notification is best-effort; the subscription already succeeded
    await sendNewLeadNotification({
      leadName: "Blog Subscriber",
      leadEmail: email,
      source: SOURCE,
    }).catch((error) => console.error("Blog lead notification failed:", error));

    return { success: true, message: t("blog.subscribed") };
  } catch (error) {
    reportError("Error subscribing to blog", error, { tags: { feature: "subscriptions" } });
    return { success: false, message: t("blog.failed") };
  }
};
