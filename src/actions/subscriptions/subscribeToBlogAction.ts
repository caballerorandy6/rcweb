"use server";

import { reportError } from "@/lib/reportError";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { BlogSubscriptionData, BlogSubscriptionSchema } from "@/lib/zod";
import { sendNewLeadNotification } from "@/lib/email/senders/sendNewLeadNotification";
import { checkActionRateLimit, rateLimiters } from "@/lib/rateLimit";
import { findContactEmails } from "@/lib/contactEmail";
import { checkFormStartToken } from "@/lib/formTimer";

const SOURCE = "blog_subscription";
const REJOIN_SOURCE = "blog_resubscribe_request";

/**
 * Blog subscribers are newsletter contacts: a new email joins the Contact
 * table with marketing consent, so campaigns reach a single audience and
 * /unsubscribe works for everyone.
 *
 * An address that is already a contact is never changed from here. If its
 * marketing emails are off (it unsubscribed, or it wrote through the contact
 * form without opting in), anyone could type it into this form: the admin is
 * told it asked to join and turns the consent on by hand from Contacts.
 *
 * The answer is the same in every case, so the form does not tell who is on
 * the list. Bots are stopped like on the contact form: a hidden field people
 * leave empty and a signed start time (lib/formTimer).
 */
export const subscribeToBlogAction = async (
  data: BlogSubscriptionData,
  formStartToken?: unknown,
  honeypot?: unknown
) => {
  const t = await getTranslations("Actions");
  const subscribed = { success: true, message: t("blog.subscribed") };

  // Every new address emails the admin: keep a script from flooding both
  const rateCheck = await checkActionRateLimit(rateLimiters.contact);
  if (!rateCheck.success) {
    return { success: false, message: t("blog.tooMany") };
  }

  // A bot that fills the hidden field hears "subscribed", so it has no reason
  // to retry, and nothing is saved or sent. Checked in development too.
  if (typeof honeypot === "string" && honeypot.trim() !== "") {
    console.warn("🚫 Bot detected: honeypot filled (blog subscription)");
    return subscribed;
  }

  if (process.env.NODE_ENV !== "development") {
    // A start time that is missing or forged never comes from the page. A
    // real one under the minimum may be a person with autofill: they are told
    // and can send again.
    const formTime = checkFormStartToken(formStartToken);
    if (formTime === "invalid") {
      console.warn("🚫 Bot detected: missing or invalid form start token (blog subscription)");
      return subscribed;
    }
    if (formTime === "tooFast") {
      return { success: false, message: t("blog.tooFast") };
    }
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
      if (existing.some((row) => row.contact.marketingConsent)) {
        return subscribed;
      }

      // Known contact with marketing emails off. The consent is NOT turned
      // back on: whoever typed the address may not be its owner.
      await sendNewLeadNotification({
        leadName: "Newsletter request",
        leadEmail: email,
        source: REJOIN_SOURCE,
        message:
          "This address is already in Contacts with marketing emails turned off " +
          "(it unsubscribed, or never opted in) and was entered in the blog subscription form. " +
          "Nothing was changed. If the request is genuine, turn on its marketing consent from Contacts.",
      }).catch((error) => console.error("Blog re-subscribe notification failed:", error));

      return subscribed;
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

    return subscribed;
  } catch (error) {
    reportError("Error subscribing to blog", error, { tags: { feature: "subscriptions" } });
    return { success: false, message: t("blog.failed") };
  }
};
