"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import { toMilestone } from "@/lib/milestone/toMilestone";
import type { Milestone } from "@/types/milestone";
import type { ProjectStatus } from "@/generated/prisma/enums";
import type { ActionResult } from "@/types/common";

type ProjectInfo = {
  projectCode: string;
  name: string;
  planName: string;
  status: ProjectStatus;
  /** Final charge in cents, shown when the project is ready for payment */
  finalAmount: number | null;
};

export async function getPublicMilestonesAction(
  accessToken: string
): Promise<ActionResult<{ project: ProjectInfo; milestones: Milestone[] }>> {
  if (!accessToken) {
    return { success: false, error: "Access token is required" };
  }

  try {
    const project = await prisma.project.findUnique({
      where: { accessToken },
      include: {
        payments: true,
        milestones: {
          orderBy: { order: "asc" },
        },
      },
    });

    if (!project) {
      return { success: false, error: "Project not found" };
    }

    const milestones = project.milestones.map(toMilestone);

    return {
      success: true,
      data: {
        project: {
          projectCode: project.projectCode,
          name: project.name,
          planName: project.planName,
          status: project.status,
          finalAmount:
            project.payments.find((p) => p.kind === "final")?.amount ?? null,
        },
        milestones,
      },
    };
  } catch (error) {
    reportError("Error fetching public milestones", error, { tags: { feature: "milestones" } });
    return { success: false, error: "Failed to fetch project data" };
  }
}
