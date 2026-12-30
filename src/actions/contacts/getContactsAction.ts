"use server";

import { z } from "zod";
import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import type { ActionResult } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";
import type { ContactChannel, EmailSuppressionReason, LeadStatus, SmsConsent, SmsConsentSource } from "@/generated/prisma/enums";
import { normalizeEmail } from "@/lib/contactEmail";
import { CONTACTS_PAGE_SIZE, MAX_SEARCH_LENGTH, clampPage, contactSearchWhere } from "@/lib/contactSearch";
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

/** Figures of the whole list, whatever the search or the page */
export type ContactTotals = {
  contacts: number;
  emailPermission: number;
  phones: number;
  smsPermission: number;
  openLeads: number;
  won: number;
};

export type ContactsPage = {
  contacts: ContactWithRelations[];
  /** How many contacts match the search */
  matches: number;
  page: number;
  pageCount: number;
  totals: ContactTotals;
};

const Input = z.object({
  search: z.string().max(MAX_SEARCH_LENGTH).catch(""),
  page: z.coerce.number().catch(1),
});

async function contactTotals(): Promise<ContactTotals> {
  const [byStage, byConsent] = await Promise.all([
    prisma.contact.groupBy({ by: ["leadStatus", "marketingConsent"], _count: { _all: true } }),
    prisma.contactPhone.groupBy({ by: ["smsConsent"], _count: { _all: true } }),
  ]);
  const sum = <T extends { _count: { _all: number } }>(rows: T[], keep: (row: T) => boolean = () => true) =>
    rows.reduce((total, row) => (keep(row) ? total + row._count._all : total), 0);

  return {
    contacts: sum(byStage),
    emailPermission: sum(byStage, (row) => row.marketingConsent),
    phones: sum(byConsent),
    smsPermission: sum(byConsent, (row) => row.smsConsent === "granted"),
    // Stages that still need work: everything before won or lost
    openLeads: sum(byStage, (row) => row.leadStatus !== "WON" && row.leadStatus !== "LOST"),
    won: sum(byStage, (row) => row.leadStatus === "WON"),
  };
}

/** One page of contacts, newest first, with the columns the admin list shows */
export async function getContactsAction(
  input: { search?: unknown; page?: unknown } = {}
): Promise<ActionResult<ContactsPage>> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }

    const { search, page: requested } = Input.parse(input);
    const where = contactSearchWhere(search);
    const [totals, found, suppressed] = await Promise.all([
      contactTotals(),
      where ? prisma.contact.count({ where }) : null,
      suppressedAddresses(),
    ]);
    const matches = found ?? totals.contacts;
    const { page, pageCount } = clampPage(requested, matches);

    const rows = await prisma.contact.findMany({
      where,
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
      // The id settles ties, so nobody is repeated or skipped between pages
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * CONTACTS_PAGE_SIZE,
      take: CONTACTS_PAGE_SIZE,
    });
    const contacts = rows.map((contact) => ({
      ...contact,
      emails: contact.emails.map((email) => ({
        ...email,
        suppression: suppressed.get(normalizeEmail(email.email)) ?? null,
      })),
    }));

    return { success: true, data: { contacts, matches, page, pageCount, totals } };
  } catch (error) {
    reportError("Error fetching contacts", error, { tags: { feature: "contacts" } });
    return { success: false, error: "Failed to fetch contacts" };
  }
}
