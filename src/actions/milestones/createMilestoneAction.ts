"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { CreateMilestoneSchema, firstIssue } from "@/lib/milestone/milestoneInput";
import { toMilestone } from "@/lib/milestone/toMilestone";
import type { Milestone } from "@/types/milestone";
import type { ActionResult } from "@/types/common";

export async function createMilestoneAction(
  projectId: string,
  title: string,
  description: string | null,
  order: number
): Promise<ActionResult<{ milestone: Milestone }>> {
  const auth = await requireAdmin();

  if (!auth.authorized) {
    return { success: false, error: auth.error || "Unauthorized" };
  }

  const parsed = CreateMilestoneSchema.safeParse({ projectId, title, description, order });
  if (!parsed.success) {
    return { success: false, error: firstIssue(parsed.error) };
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: parsed.data.projectId },
      select: { id: true },
    });
    if (!project) {
      return { success: false, error: "Project not found" };
    }

    const data = await prisma.milestone.create({ data: parsed.data });

    return { success: true, data: { milestone: toMilestone(data) } };
  } catch (error) {
    reportError("Error creating milestone", error, { tags: { feature: "milestones" } });
    return { success: false, error: "Failed to create milestone" };
  }
}
