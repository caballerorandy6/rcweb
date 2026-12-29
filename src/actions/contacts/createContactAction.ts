"use server";

import { reportError } from "@/lib/reportError";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { prisma } from "@/lib/prisma";
import { isUniqueConstraintError } from "@/lib/prismaErrors";
import { auth } from "@/lib/auth";
import { z } from "zod";
import { buildFormSchema, type FormData } from "@/lib/zod";
import { Resend } from "resend";
import * as Sentry from "@sentry/nextjs";
import { checkAndReserveEmailQuota, releaseEmailQuota } from "@/lib/emailQuota";
import { escapeHtml, sanitizeEmail, sanitizePhone } from "@/lib/sanitize";
import { ADMIN_EMAIL } from "@/lib/email/adminEmail";
import { visitorReplyTo } from "@/lib/email/replyTo";
import { sendContactConfirmationEmail } from "@/lib/email/senders/sendContactConfirmationEmail";
import { verifyRecaptcha } from "@/lib/recaptchaServer";
import { checkFormStartToken } from "@/lib/formTimer";
import { offers } from "@/lib/data";
import { CONTACT_CHANNEL_LABELS } from "@/lib/contactChannel";
import { checkActionRateLimit, rateLimiters } from "@/lib/rateLimit";
import { findContactEmails } from "@/lib/contactEmail";
import { findPhoneRows, grantSms } from "@/lib/sms/consent";

export interface CreateContactAction {
  success: boolean;
  message: string;
  errors: Record<string, string[]>;
}

export interface UTMData {
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
  referrer?: string | null;
  landingPage?: string | null;
}

const resend = new Resend(process.env.RESEND_API_KEY!);

const RECAPTCHA_ACTION = "submit_contact_form";

// What a visitor's form may send besides the fields: where the form lives and
// the campaign that brought them. Anything else is dropped, not stored.
const PUBLIC_SOURCES = ["contact_form", "schedule_page"] as const;
const utmValue = z.string().trim().max(500).nullish();
const UTMSchema = z.object({
  utmSource: utmValue,
  utmMedium: utmValue,
  utmCampaign: utmValue,
  utmTerm: utmValue,
  utmContent: utmValue,
  referrer: utmValue,
  landingPage: utmValue,
});

export const createContactAction = async (
  data: FormData,
  recaptchaToken?: string,
  formStartToken?: unknown,
  requestedSource: string = "contact_form",
  rawUtmData?: UTMData,
  honeypot?: unknown
): Promise<CreateContactAction> => {
  // El admin crea contactos manualmente desde el dashboard sin reCAPTCHA.
  const session = await auth();
  const isAdmin = session?.user?.role === "ADMIN";
  const locale = (await getLocale()) as Locale;
  const [t, messages] = await Promise.all([getTranslations("Actions"), getMessages()]);
  const skipBotChecks = isAdmin || process.env.NODE_ENV === "development";

  if (!isAdmin) {
    const rateCheck = await checkActionRateLimit(rateLimiters.contact);
    if (!rateCheck.success) {
      return { success: false, message: t("contact.tooMany"), errors: {} };
    }
  }

  // The form's hidden field is empty for people. A bot that fills it is told
  // the message went out, so it has no reason to retry, and nothing is saved
  // or sent. Checked in development too, to be testable locally.
  if (!isAdmin && typeof honeypot === "string" && honeypot.trim() !== "") {
    console.warn("🚫 Bot detected: honeypot filled");
    return { success: true, message: "Message sent successfully!", errors: {} };
  }

  // Only the admin's manual form is "manual"; a visitor cannot choose a label
  const publicSource = PUBLIC_SOURCES.find((allowed) => allowed === requestedSource) ?? "contact_form";
  const source = isAdmin ? "manual" : publicSource;
  const utmData = UTMSchema.safeParse(rawUtmData ?? {}).data;

  if (!skipBotChecks) {
    // A form time that is missing or forged never comes from the page: the
    // bot hears "sent" like with the honeypot. A real one under the minimum
    // may be a person using autofill, so they are told and can send again.
    const formTime = checkFormStartToken(formStartToken);
    if (formTime === "invalid") {
      console.warn("🚫 Bot detected: missing or invalid form start token");
      return { success: true, message: "Message sent successfully!", errors: {} };
    }
    if (formTime === "tooFast") {
      console.warn("🚫 Form submitted too quickly");
      return { success: false, message: t("contact.tooFast"), errors: {} };
    }

    const isHuman = await verifyRecaptcha(recaptchaToken, RECAPTCHA_ACTION);
    if (!isHuman) {
      console.warn("🚫 Bot detected: reCAPTCHA failed");
      return {
        success: false,
        message: t("contact.verification"),
        errors: {},
      };
    }
  }

  const parsed = buildFormSchema(messages.Forms.validation).safeParse(data);

  if (!parsed.success) {
    return {
      success: false,
      message: t("contact.invalid"),
      errors: z.flattenError(parsed.error).fieldErrors,
    };
  }

  try {
    const {
      name,
      email,
      phone,
      marketingConsent,
      smsConsent,
      message,
      service,
      preferredChannel,
    } = parsed.data;
    // "" means the visitor did not pick an offer
    const serviceInterest = service || null;
    const serviceTitle = offers.find((o) => o.id === serviceInterest)?.title;

    // Sanitize user inputs for HTML email rendering (prevents XSS)
    const safeName = escapeHtml(name);
    const safeEmail = sanitizeEmail(email);
    const safePhone = sanitizePhone(phone);
    const safeMessage = escapeHtml(message);

    // What the visitor wrote is saved with the contact, before any email is
    // attempted: without quota, or when Resend fails, the admin still reads
    // it in the panel. A lead the admin adds by hand has no message
    const body = message?.trim();
    const messageRow = !isAdmin && body ? { body, source: publicSource, serviceInterest } : null;

    // 1. Buscar contacto por email. The form lowercases it, but a contact
    // saved before that rule may hold the same mailbox with capitals
    const [knownEmail] = email ? await findContactEmails(email) : [];
    let contact: { id: string } | null = knownEmail?.contact ?? null;

    // 2. Si no existe por email, buscar por teléfono (en cualquier formato)
    const phoneRows = await findPhoneRows(phone);
    if (!contact && phoneRows.length > 0) {
      contact = { id: phoneRows[0].contactId };
    }

    // 3. Si existe contacto, actualizar y agregar nuevos emails/phones
    if (contact) {
      const contactId = contact.id;
      const ownsPhone = phoneRows.some((row) => row.contactId === contactId);
      // The row to move here when another contact has the number
      const savedPhone = phoneRows.find((row) => row.phone === phone)?.phone ?? phoneRows[0]?.phone ?? phone;
      await prisma.contact.update({
        where: { id: contact.id },
        data: {
          // A visitor only proves they know an email or phone, not that they
          // own it: their form cannot rename the contact nor withdraw its
          // marketing consent (that takes the signed unsubscribe link)
          ...(isAdmin ? { name, marketingConsent } : marketingConsent && { marketingConsent: true }),
          // A lead added by hand must not take the language of the admin panel
          ...(!isAdmin && { locale }),
          // A returning lead's latest answer wins (also "Not sure yet"); the
          // admin's manual form only touches these when it sets them
          ...(!isAdmin
            ? { serviceInterest, preferredChannel: preferredChannel ?? null }
            : {
                ...(serviceInterest && { serviceInterest }),
                ...(preferredChannel && { preferredChannel }),
              }),
          // A mailbox the contact already has (maybe with capitals) is not
          // saved again in lowercase: it would get every campaign twice
          emails: email && !knownEmail
            ? {
                connectOrCreate: {
                  where: { email },
                  create: { email },
                },
              }
            : undefined,
          phones: ownsPhone
            ? undefined
            : {
                connectOrCreate: {
                  where: { phone: savedPhone },
                  create: { phone },
                },
              },
          messages: messageRow ? { create: messageRow } : undefined,
        },
      });
    } else {
      // 4. Si no existe, crear nuevo contacto con email y teléfono. Two
      // submissions at the same instant both get here: the loser hits the
      // unique email/phone and the contact the winner saved is enough, but
      // the loser's message still has to be kept under that contact
      try {
        await prisma.contact.create({
          data: {
            name,
            locale: isAdmin ? "en" : locale,
            marketingConsent,
            source,
            serviceInterest,
            preferredChannel: preferredChannel ?? null,
            emails: email ? { create: { email } } : undefined,
            phones: { create: { phone } },
            messages: messageRow ? { create: messageRow } : undefined,
            // UTM tracking data
            utmSource: utmData?.utmSource || null,
            utmMedium: utmData?.utmMedium || null,
            utmCampaign: utmData?.utmCampaign || null,
            utmTerm: utmData?.utmTerm || null,
            utmContent: utmData?.utmContent || null,
            referrer: utmData?.referrer || null,
            landingPage: utmData?.landingPage || null,
          },
        });
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error;
        if (messageRow) {
          const [winnerEmail] = email ? await findContactEmails(email) : [];
          const winnerId = winnerEmail?.contact.id ?? (await findPhoneRows(phone))[0]?.contactId;
          // No contact to hang the message on: the visitor is told it failed
          // and sends it again, rather than reading "received" for a lost text
          if (!winnerId) throw error;
          await prisma.contactMessage.create({ data: { ...messageRow, contactId: winnerId } });
        }
      }
    }

    // The SMS permission belongs to the number. An empty box never takes it
    // away, and a number that texted STOP stays out whoever ticks it; the
    // visitor is not told, or the form would reveal who texted STOP
    const sms = smsConsent ? await grantSms(phone, isAdmin ? "admin" : "contact_form") : null;

    // The admin adding a lead by hand needs no "new message" email nor a
    // confirmation to the customer: the contact is saved, nothing else.
    if (isAdmin) {
      return {
        success: true,
        message:
          sms === "stopped"
            ? "Contact saved without SMS: this number texted STOP and only a START from it turns texts on"
            : "Contact saved",
        errors: {},
      };
    }

    // 5. Verificar y reservar cuota para el email al admin
    const quotaCheck = await checkAndReserveEmailQuota(1);

    if (!quotaCheck.canSend) {
      // The lead is saved and shows in the admin, but nobody is told: make
      // the missing notice visible
      Sentry.captureMessage(`Contact form notice not sent: ${quotaCheck.message}`, {
        level: "error",
        tags: { feature: "contact-form" },
      });
      return {
        success: true,
        message: "Message received successfully!",
        errors: {},
      };
    }

    // 6. Enviar email al admin
    try {
      const { error: sendError } = await resend.emails.send({
          from: "RC Web Solutions <no-reply@rcweb.dev>",
          to: [ADMIN_EMAIL],
          // "Reply" goes to the visitor, not to the no-reply sender
          replyTo: visitorReplyTo(email),
          subject: `📩 New message from ${safeName}`,
          html: `
            <!DOCTYPE html>
            <html>
              <head>
                <meta charset="utf-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
              </head>
              <body style="margin:0;padding:0;background-color:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
                <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f3f4f6;padding:40px 20px;">
                  <tr>
                    <td align="center">
                      <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:16px;box-shadow:0 4px 6px rgba(0,0,0,0.1);overflow:hidden;">

                        <!-- Header -->
                        <tr>
                          <td style="background:linear-gradient(135deg,#6366f1 0%,#7c3aed 100%);padding:40px 32px;text-align:center;">
                            <div style="display:inline-block;background:rgba(255,255,255,0.2);border-radius:50%;padding:16px;margin-bottom:16px;">
                              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M4 4h16v16H4z"></path>
                                <polyline points="22,6 12,13 2,6"></polyline>
                              </svg>
                            </div>
                            <h1 style="color:#fff;margin:0;font-size:28px;font-weight:700;">New Website Message</h1>
                            <p style="color:rgba(255,255,255,0.9);margin:8px 0 0;font-size:16px;">A new inquiry was submitted through the contact form</p>
                          </td>
                        </tr>

                        <!-- Body -->
                        <tr>
                          <td style="padding:32px;">
                            <p style="font-size:16px;color:#374151;margin:0 0 24px;">You have received a new message from your website contact form:</p>

                            <!-- Info Box -->
                            <div style="background-color:#f9fafb;border-radius:12px;padding:24px;margin-bottom:32px;">
                              <table style="width:100%;font-size:14px;">
                                <tr>
                                  <td style="color:#6b7280;padding:6px 0;">Name:</td>
                                  <td style="text-align:right;font-weight:600;color:#374151;">${safeName}</td>
                                </tr>
                                <tr>
                                  <td style="color:#6b7280;padding:6px 0;">Email:</td>
                                  <td style="text-align:right;font-weight:600;color:#374151;">${safeEmail}</td>
                                </tr>
                                <tr>
                                  <td style="color:#6b7280;padding:6px 0;">Phone:</td>
                                  <td style="text-align:right;font-weight:600;color:#374151;">${safePhone || "Not provided"}</td>
                                </tr>
                                <tr>
                                  <td style="color:#6b7280;padding:6px 0;">Interested in:</td>
                                  <td style="text-align:right;font-weight:600;color:#374151;">${escapeHtml(serviceTitle) || "Not sure yet"}</td>
                                </tr>
                                <tr>
                                  <td style="color:#6b7280;padding:6px 0;">Prefers:</td>
                                  <td style="text-align:right;font-weight:600;color:#374151;">${preferredChannel ? CONTACT_CHANNEL_LABELS[preferredChannel] : "No preference"}</td>
                                </tr>
                              </table>
                            </div>

                            <!-- Message -->
                            <div style="background:linear-gradient(135deg,#ede9fe 0%,#ddd6fe 100%);border-left:4px solid #7c3aed;border-radius:8px;padding:20px;margin-bottom:32px;">
                              <p style="color:#5b21b6;font-weight:600;font-size:16px;margin:0 0 12px;">Message:</p>
                              <p style="color:#374151;font-size:14px;line-height:1.6;margin:0;white-space:pre-wrap;">${safeMessage}</p>
                            </div>

                            <!-- Footer -->
                            <hr style="border:none;border-top:1px solid #e5e7eb;margin:32px 0;">
                            <p style="text-align:center;color:#6b7280;font-size:14px;margin:0;">
                              Reply directly to <a href="mailto:${safeEmail}" style="color:#7c3aed;text-decoration:none;">${safeEmail}</a> to respond to this message.
                            </p>
                          </td>
                        </tr>

                      </table>
                    </td>
                  </tr>
                </table>
              </body>
            </html>
          `,
      });
      if (sendError) throw new Error(sendError.message);
    } catch (emailError) {
      // The contact is saved: the visitor must not read "failed" and send it
      // again. The admin learns of the missing notice through Sentry.
      console.error("❌ Failed to send email:", emailError);
      await releaseEmailQuota(1);
      Sentry.captureException(emailError, { tags: { feature: "contact-form" } });
    }

    // 7. Confirmación al visitante. El contacto ya está guardado, así que un
    // fallo aquí no debe convertir el envío del formulario en un error.
    if (email) {
      const confirmation = await sendContactConfirmationEmail({
        customerEmail: email,
        customerName: name,
        locale,
      });
      if (!confirmation.success) {
        reportError("Contact confirmation email failed", confirmation.error, {
          tags: { feature: "contact-form" },
        });
      }
    }

    return {
      success: true,
      message: "Message sent successfully!",
      errors: {},
    };
  } catch (error) {
    reportError("Error in createContactAction", error, { tags: { feature: "contacts" } });
    return {
      success: false,
      message: t("contact.failed"),
      errors: {},
    };
  }
};
