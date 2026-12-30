"use server";

import { z } from "zod";
import { requireAdmin } from "@/lib/authGuard";
import { reverseRefundTax } from "@/lib/tax/reverseRefundTax";
import type { ActionResultSimple } from "@/types/common";

/** Tries again to take the tax of a manual refund out of Stripe Tax */
export async function retryRefundTaxAction(refundId: string): Promise<ActionResultSimple> {
  const authCheck = await requireAdmin();
  if (!authCheck.authorized) {
    return { success: false, error: authCheck.error };
  }
  if (!z.uuid().safeParse(refundId).success) {
    return { success: false, error: "Invalid refund" };
  }
  const warning = await reverseRefundTax(refundId);
  return warning ? { success: false, error: warning } : { success: true };
}
