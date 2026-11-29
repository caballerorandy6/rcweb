import { prisma } from "@/lib/prisma";
import { getProjectCharges, isPaid } from "@/lib/project/charges";
import type { FinalPaymentProject } from "@/lib/project/finalPaymentCheckout";

/** Why the final payment cannot start; each is a key under Actions.project */
export type NotPayableReason = "invalidCredentials" | "depositPending" | "alreadyPaid" | "notReady";

export type PayableProjectResult =
  | { ok: true; project: FinalPaymentProject & { finalAmount: number } }
  | { ok: false; reason: NotPayableReason };

/**
 * The project a customer may pay the final charge of, found by the email and
 * project code they type in the manual form. Server only: the result carries
 * the project's id and access token, which never go to the browser.
 */
export async function findPayableProject(email: unknown, projectCode: unknown): Promise<PayableProjectResult> {
  // Server Action arguments arrive as whatever the caller sent
  if (typeof email !== "string" || typeof projectCode !== "string") {
    return { ok: false, reason: "invalidCredentials" };
  }

  // Project.email is stored lowercased (CheckoutRequestSchema)
  const project = await prisma.project.findFirst({
    where: {
      email: email.trim().toLowerCase(),
      projectCode: projectCode.trim().toUpperCase(),
    },
    include: { payments: true },
  });
  if (!project) return { ok: false, reason: "invalidCredentials" };

  const { deposit, final } = getProjectCharges(project.payments);
  if (!isPaid(deposit)) return { ok: false, reason: "depositPending" };
  // Checked before the status: a completed project is not "not ready yet"
  if (final.status !== "pending") return { ok: false, reason: "alreadyPaid" };
  if (project.status !== "ready_for_payment") return { ok: false, reason: "notReady" };

  return {
    ok: true,
    project: {
      id: project.id,
      projectCode: project.projectCode,
      planName: project.planName,
      email: project.email,
      accessToken: project.accessToken,
      finalAmount: final.amount,
    },
  };
}
