"use server";

import { reportError } from "@/lib/reportError";
import { Resend } from "resend";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { sendProjectReadyEmail } from "@/lib/email/senders";
import { getProjectCharges, isPaid } from "@/lib/project/charges";
import { getPayUrl } from "@/lib/projectUrl";
import { rateLimiters } from "@/lib/rateLimit";
import type { ActionResultSimple } from "@/types/common";

/**
 * Sends the "your project is ready" email again, with the final-payment
 * link, for a project that is waiting for its balance. Useful when the
 * customer lost the first email.
 */
export async function resendPaymentLinkAction(projectId: string): Promise<ActionResultSimple> {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    return { success: false, error: authCheck.error };
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: { payments: true },
    });
    if (!project) {
      return { success: false, error: "Project not found" };
    }

    const { final } = getProjectCharges(project.payments);
    if (project.status !== "ready_for_payment" || isPaid(final)) {
      return { success: false, error: "This project is not waiting for its final payment" };
    }

    // One resend per project per minute: a double click or a second tab
    // must not send the customer the same email twice
    const key = `payment-link:${project.id}`;
    if (!(await rateLimiters.customerEmail.limit(key)).success) {
      return { success: false, error: "The payment link was sent a moment ago" };
    }

    const sent = await sendProjectReadyEmail(new Resend(process.env.RESEND_API_KEY!), {
      customerEmail: project.email,
      customerName: project.name,
      locale: project.locale,
      planName: project.planName,
      projectCode: project.projectCode,
      finalAmount: final.amount,
      paymentUrl: getPayUrl(project.accessToken, project.locale),
    });
    if (!sent.success) {
      await rateLimiters.customerEmail.reset(key);
      return { success: false, error: sent.error ?? "Email could not be sent" };
    }

    return { success: true };
  } catch (error) {
    reportError("Error resending the payment link", error, { tags: { feature: "projects" } });
    return { success: false, error: "Failed to resend the payment link" };
  }
}
