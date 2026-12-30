"use server";

import { reportError } from "@/lib/reportError";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { ActionResult } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";
import { findContactEmails } from "@/lib/contactEmail";

const EmailListSchema = z.array(z.string().trim().min(3).max(320)).min(1).max(5000);

type DeleteResult = {
  deletedCount: number;
  cleanedContactsCount: number;
};

export async function deleteFailedEmailsAction(
  emailAddresses: string[]
): Promise<ActionResult<DeleteResult>> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }

    const parsed = EmailListSchema.safeParse(emailAddresses);
    if (!parsed.success) {
      return {
        success: false,
        error: "Provide between 1 and 5,000 email addresses",
      };
    }

    // Get all ContactEmail records that match, also those saved with capitals
    const contactEmailsToDelete = await findContactEmails(parsed.data);

    // Delete ContactEmail records
    const result = await prisma.contactEmail.deleteMany({
      where: {
        id: {
          in: contactEmailsToDelete.map((ce) => ce.id),
        },
      },
    });

    // Remove the contacts this deletion left with no email and no phone
    // (only those: other contacts without either are not ours to touch)
    const affectedContactIds = [...new Set(contactEmailsToDelete.map((ce) => ce.contactId))];
    const contactsWithoutEmailsOrPhones = await prisma.contact.findMany({
      where: {
        id: { in: affectedContactIds },
        emails: { none: {} },
        phones: { none: {} },
      },
      select: { id: true },
    });

    if (contactsWithoutEmailsOrPhones.length > 0) {
      await prisma.contact.deleteMany({
        where: {
          id: {
            in: contactsWithoutEmailsOrPhones.map((c) => c.id),
          },
        },
      });
    }

    return {
      success: true,
      data: {
        deletedCount: result.count,
        cleanedContactsCount: contactsWithoutEmailsOrPhones.length,
      },
    };
  } catch (error) {
    reportError("Error deleting failed emails", error, { tags: { feature: "contacts" } });
    const errorObj = error as { message?: string };
    return {
      success: false,
      error: errorObj?.message || "Failed to delete email addresses",
    };
  }
}
