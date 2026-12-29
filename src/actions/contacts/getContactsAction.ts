"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import type { ActionResult } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";
import type { ContactChannel, LeadStatus, SmsConsent, SmsConsentSource } from "@/generated/prisma/enums";

export type ContactWithRelations = {
  id: string;
  name: string;
  marketingConsent: boolean;
  leadStatus: LeadStatus;
  source: string | null;
  serviceInterest: string | null;
  preferredChannel: ContactChannel | null;
  createdAt: Date;
  emails: { id: string; email: string }[];
  phones: {
    id: string;
    phone: string;
    smsConsent: SmsConsent;
    smsConsentAt: Date | null;
    smsConsentSource: SmsConsentSource | null;
  }[];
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

    const contacts = await prisma.contact.findMany({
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
      },
      orderBy: { createdAt: "desc" },
    });

    return { success: true, data: { contacts } };
  } catch (error) {
    reportError("Error fetching contacts", error, { tags: { feature: "contacts" } });
    return { success: false, error: "Failed to fetch contacts" };
  }
}
