"use server";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { ActionResult } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";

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

    // Normalize email addresses to lowercase
    const normalizedEmails = parsed.data.map((email) => email.toLowerCase());

    // Get all ContactEmail records that match
    const contactEmailsToDelete = await prisma.contactEmail.findMany({
      where: {
        email: {
          in: normalizedEmails,
        },
      },
      select: {
        id: true,
        email: true,
        contactId: true,
      },
    });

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
    console.error("Error deleting failed emails:", error);
    const errorObj = error as { message?: string };
    return {
      success: false,
      error: errorObj?.message || "Failed to delete email addresses",
    };
  }
}

/**
 * Delete emails that have failed status in campaign logs
 */
export async function deleteFailedEmailsFromCampaignsAction(): Promise<
  ActionResult<DeleteResult>
> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }

    // Get all emails with failed, bounced, or undelivered status from campaign logs
    const failedEmailLogs = await prisma.campaignEmailLog.findMany({
      where: {
        status: {
          in: ["failed", "bounced", "undelivered"],
        },
      },
      select: {
        emailAddress: true,
        status: true,
      },
      distinct: ["emailAddress"],
    });

    if (failedEmailLogs.length === 0) {
      return {
        success: true,
        data: {
          deletedCount: 0,
          cleanedContactsCount: 0,
        },
      };
    }

    // Extract email addresses
    const emailAddresses = failedEmailLogs.map((log) => log.emailAddress);

    // Use the existing deleteFailedEmailsAction to delete them
    const result = await deleteFailedEmailsAction(emailAddresses);

    return result;
  } catch (error) {
    console.error("Error deleting failed emails from campaigns:", error);
    const errorObj = error as { message?: string };
    return {
      success: false,
      error: errorObj?.message || "Failed to delete emails from campaign logs",
    };
  }
}
