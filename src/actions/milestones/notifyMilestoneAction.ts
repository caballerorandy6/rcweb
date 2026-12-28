"use server";

import { reportError } from "@/lib/reportError";
import { requireAdmin } from "@/lib/authGuard";
import { notifyMilestoneCompleted } from "@/lib/milestone/notifyMilestoneCompleted";
import { MilestoneIdSchema } from "@/lib/milestone/milestoneInput";
import { rateLimiters } from "@/lib/rateLimit";
import type { Milestone } from "@/types/milestone";
import type { ActionResult } from "@/types/common";

/** Sends (or re-sends) the "milestone completed" email to the customer. */
export async function notifyMilestoneAction(
  id: string
): Promise<ActionResult<{ milestone: Milestone }>> {
  const auth = await requireAdmin();

  if (!auth.authorized) {
    return { success: false, error: auth.error || "Unauthorized" };
  }

  if (!MilestoneIdSchema.safeParse(id).success) {
    return { success: false, error: "Invalid milestone" };
  }

  // One email per milestone per minute: a double click or a second tab
  // must not email the customer twice
  const key = `milestone:${id}`;
  if (!(await rateLimiters.customerEmail.limit(key)).success) {
    return { success: false, error: "The customer was emailed about this milestone a moment ago" };
  }

  try {
    const result = await notifyMilestoneCompleted(id);
    if (!result.success) {
      // Nothing was sent: the admin can retry straight away
      await rateLimiters.customerEmail.reset(key);
      return { success: false, error: result.error };
    }
    return { success: true, data: { milestone: result.milestone } };
  } catch (error) {
    reportError("Error notifying milestone", error, { tags: { feature: "milestones" } });
    return { success: false, error: "Failed to email the customer" };
  }
}
