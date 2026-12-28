"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { MilestoneIdSchema, UpdateMilestoneSchema, firstIssue } from "@/lib/milestone/milestoneInput";
import { toMilestone } from "@/lib/milestone/toMilestone";
import type { Milestone, MilestoneStatus } from "@/types/milestone";
import type { ActionResult } from "@/types/common";

/** Rename, describe or move a milestone back/forward. Completing goes through completeMilestoneAction. */
type UpdateMilestoneData = {
  title?: string;
  description?: string | null;
  status?: Exclude<MilestoneStatus, "completed">;
};

export async function updateMilestoneAction(
  id: string,
  updateData: UpdateMilestoneData
): Promise<ActionResult<{ milestone: Milestone }>> {
  const auth = await requireAdmin();

  if (!auth.authorized) {
    return { success: false, error: auth.error || "Unauthorized" };
  }

  // The request is built by the browser: only the fields above get through
  const parsedId = MilestoneIdSchema.safeParse(id);
  const parsed = UpdateMilestoneSchema.safeParse(updateData);
  if (!parsedId.success) {
    return { success: false, error: firstIssue(parsedId.error) };
  }
  if (!parsed.success) {
    return { success: false, error: firstIssue(parsed.error) };
  }

  try {
    const data = await prisma.milestone.update({
      where: { id: parsedId.data },
      // Leaving the completed state clears its timestamps
      data: parsed.data.status
        ? { ...parsed.data, completedAt: null, notifiedAt: null }
        : parsed.data,
    });

    return { success: true, data: { milestone: toMilestone(data) } };
  } catch (error) {
    reportError("Error updating milestone", error, { tags: { feature: "milestones" } });
    return { success: false, error: "Failed to update milestone" };
  }
}
