"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { MilestoneIdSchema } from "@/lib/milestone/milestoneInput";
import type { ActionResultSimple } from "@/types/common";

export async function deleteMilestoneAction(
  id: string
): Promise<ActionResultSimple> {
  const auth = await requireAdmin();

  if (!auth.authorized) {
    return { success: false, error: auth.error || "Unauthorized" };
  }

  if (!MilestoneIdSchema.safeParse(id).success) {
    return { success: false, error: "Invalid milestone" };
  }

  try {
    // deleteMany: a second click (or another tab) finding it already gone is fine
    await prisma.milestone.deleteMany({ where: { id } });
    return { success: true };
  } catch (error) {
    reportError("Error deleting milestone", error, { tags: { feature: "milestones" } });
    return { success: false, error: "Failed to delete milestone" };
  }
}
