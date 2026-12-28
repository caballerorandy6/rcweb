"use server";

import { reportError } from "@/lib/reportError";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import type { ActionResultSimple } from "@/types/common";

export async function deleteContactAction(
  id: string
): Promise<ActionResultSimple> {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    return { success: false, error: authCheck.error };
  }

  if (!z.uuid().safeParse(id).success) {
    return { success: false, error: "Invalid contact" };
  }

  try {
    await prisma.contact.delete({
      where: { id },
    });

    return { success: true };
  } catch (error) {
    reportError("Error deleting contact", error, { tags: { feature: "contacts" } });
    return { success: false, error: "Failed to delete contact" };
  }
}
