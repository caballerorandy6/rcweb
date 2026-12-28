"use server";

import { reportError } from "@/lib/reportError";
import { getTranslations } from "next-intl/server";
import type { ActionResult } from "@/types/common";
import type { VerifiedProjectAccess } from "@/types/project";
import { checkActionRateLimit, rateLimiters } from "@/lib/rateLimit";
import { findPayableProject } from "@/lib/project/payableProject";

/**
 * Manual final-payment form: email + project code identify the project.
 * Answers only what the form shows; the project's id and access token stay
 * on the server.
 */
export async function verifyProjectAccessAction(
  email: string,
  projectCode: string
): Promise<ActionResult<{ project: VerifiedProjectAccess }>> {
  const t = await getTranslations("Actions");
  try {
    const rateCheck = await checkActionRateLimit(rateLimiters.contact);
    if (!rateCheck.success) {
      return { success: false, error: t("tooManyRequests") };
    }

    const found = await findPayableProject(email, projectCode);
    if (!found.ok) {
      return { success: false, error: t(`project.${found.reason}`) };
    }

    const { projectCode: code, planName, finalAmount } = found.project;
    return { success: true, data: { project: { projectCode: code, planName, finalAmount } } };
  } catch (error) {
    reportError("Error verifying project", error, { tags: { feature: "projects" } });
    return { success: false, error: t("project.verificationFailed") };
  }
}
