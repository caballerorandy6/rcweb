"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import type { ActionResult } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";
import type { ContactChannel, EmailSuppressionReason, LeadStatus, SmsConsent, SmsConsentSource } from "@/generated/prisma/enums";
import { normalizeEmail } from "@/lib/contactEmail";
import { suppressedAddresses } from "@/lib/emailCampaign/suppression";

export type ContactWithRelations = {
  id: string;
  name: string;
  marketingConsent: boolean;
  leadStatus: LeadStatus;
  source: string | null;
  serviceInterest: string | null;
  preferredChannel: ContactChannel | null;
  createdAt: Date;
  /** suppression: why campaigns skip this address (it bounced, reported spam…), or null */
  emails: { id: string; email: string; suppression: EmailSuppressionReason | null }[];
  phones: {
    id: string;
    phone: string;
    smsConsent: SmsConsent;
    smsConsentAt: Date | null;
    smsConsentSource: SmsConsentSource | null;
  }[];
  /** How many form messages are saved; their text is read on demand */
  _count: { messages: number };
};

/** Every contact, newest first, with the columns the admin list shows */
export async function getContactsAction(): Promise<
  ActionResult<{ contacts: ContactWithRelations[] }>
> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }

    const [rows, suppressed] = await Promise.all([
      prisma.contact.findMany({
      select: {
        id: true,
        name: true,
        marketingConsent: true,
        leadStatus: true,
        source: true,
        serviceInterest: true,
        preferredChannel: true,
        createdAt: true,
        emails: { select: { id: true, email: true } },
        phones: {
          select: { id: true, phone: true, smsConsent: true, smsConsentAt: true, smsConsentSource: true },
          orderBy: { phone: "asc" },
        },
        // Only the number: the texts load when the admin opens a contact's messages
        _count: { select: { messages: true } },
      },
        orderBy: { createdAt: "desc" },
      }),
      suppressedAddresses(),
    ]);
    const contacts = rows.map((contact) => ({
      ...contact,
      emails: contact.emails.map((email) => ({
        ...email,
        suppression: suppressed.get(normalizeEmail(email.email)) ?? null,
      })),
    }));

    return { success: true, data: { contacts } };
  } catch (error) {
    reportError("Error fetching contacts", error, { tags: { feature: "contacts" } });
    return { success: false, error: "Failed to fetch contacts" };
  }
}
