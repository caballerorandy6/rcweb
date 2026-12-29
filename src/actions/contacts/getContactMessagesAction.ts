"use server";

import { z } from "zod";
import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import type { ActionResult } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";
import type { ContactMessageSource } from "@/generated/prisma/enums";

export type ContactMessageItem = {
  id: string;
  body: string;
  source: ContactMessageSource;
  serviceInterest: string | null;
  createdAt: Date;
};

const PAGE_SIZE = 20;

const Input = z.object({
  contactId: z.uuid(),
  // How many the panel already shows; the next page starts after them
  skip: z.number().int().min(0).max(10_000),
});

/** A contact's form messages, newest first, one page at a time */
export async function getContactMessagesAction(
  contactId: string,
  skip: number = 0
): Promise<ActionResult<{ messages: ContactMessageItem[]; hasMore: boolean }>> {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    return { success: false, error: authCheck.error };
  }

  const parsed = Input.safeParse({ contactId, skip });
  if (!parsed.success) {
    return { success: false, error: "Invalid contact" };
  }

  try {
    // One more than the page tells whether "Show older" has anything to show
    const rows = await prisma.contactMessage.findMany({
      where: { contactId: parsed.data.contactId },
      select: { id: true, body: true, source: true, serviceInterest: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: parsed.data.skip,
      take: PAGE_SIZE + 1,
    });

    return {
      success: true,
      data: { messages: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE },
    };
  } catch (error) {
    reportError("Error fetching contact messages", error, { tags: { feature: "contacts" } });
    return { success: false, error: "The messages could not be loaded" };
  }
}
