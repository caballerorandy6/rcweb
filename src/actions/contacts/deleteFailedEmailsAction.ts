"use server";

import { reportError } from "@/lib/reportError";
import { z } from "zod";
import type { ActionResult } from "@/types/common";
import { requireAdmin } from "@/lib/authGuard";
import { deleteContactEmails, type DeletedContactEmails } from "@/lib/deleteContactEmails";

const EmailListSchema = z.array(z.string().trim().min(3).max(320)).min(1).max(5000);

export async function deleteFailedEmailsAction(
  emailAddresses: string[]
): Promise<ActionResult<DeletedContactEmails>> {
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

    return { success: true, data: await deleteContactEmails(parsed.data) };
  } catch (error) {
    reportError("Error deleting failed emails", error, { tags: { feature: "contacts" } });
    const errorObj = error as { message?: string };
    return {
      success: false,
      error: errorObj?.message || "Failed to delete email addresses",
    };
  }
}
