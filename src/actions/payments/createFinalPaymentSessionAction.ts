"use server";

import { reportError } from "@/lib/reportError";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { openFinalPaymentCheckout } from "@/lib/project/finalPaymentCheckout";
import { findPayableProject } from "@/lib/project/payableProject";
import { checkActionRateLimit, rateLimiters } from "@/lib/rateLimit";
import type { ActionResult } from "@/types/common";

/** Final payment from the manual form: email + project code identify the project. */
export async function createFinalPaymentSessionAction(
  email: string,
  projectCode: string
): Promise<ActionResult<{ sessionUrl: string }>> {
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

    const checkout = await openFinalPaymentCheckout(found.project, "form", (await getLocale()) as Locale);

    if (checkout.kind === "paid") {
      return { success: false, error: t("project.alreadyPaid") };
    }

    return { success: true, data: { sessionUrl: checkout.sessionUrl } };
  } catch (error) {
    reportError("Error creating final payment", error, { tags: { feature: "payments" } });
    return { success: false, error: t("project.sessionFailed") };
  }
}
