"use server";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { reportError } from "@/lib/reportError";
import { isFutureManualDate, toManualDate } from "@/lib/project/manualDate";
import { applyManualRefund, isStripeCharge, refundableAmount } from "@/lib/project/refunds";
import { reverseRefundTax } from "@/lib/tax/reverseRefundTax";
import { formatCurrency } from "@/lib/utils";
import type { ActionResult } from "@/types/common";

const RecordManualRefundSchema = z.object({
  /** This refund alone, in cents, tax included */
  amountCents: z.number().int().positive().max(100_000_000),
  /** Calendar day the money went back, YYYY-MM-DD */
  refundedOn: z.iso.date(),
  /** What the page showed as already refunded: a repeated click no longer matches */
  seenRefundedCents: z.number().int().min(0),
  /** "I have already sent this money back" */
  confirmed: z.literal(true, { error: "Confirm that you have already returned the money" }),
});

export type RecordManualRefundInput = z.input<typeof RecordManualRefundSchema>;

export type RecordManualRefundData = {
  refundedInFull: boolean;
  /** What is left to do about the sales tax, if anything */
  taxWarning: string | null;
};

const CHANGED = "This charge has just changed. Reload the page and check what is already refunded";

/**
 * Records money the admin returned by hand on a charge collected outside
 * Stripe (Zelle, cash). It moves no money. The charge ends as a Stripe refund
 * would leave it: still paid after a partial refund, refunded after a full one,
 * and out of the revenue figures. Refunds of card payments only come from
 * Stripe, through the webhook.
 */
export async function recordManualRefundAction(
  paymentId: string,
  input: RecordManualRefundInput
): Promise<ActionResult<RecordManualRefundData>> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }
    if (!z.uuid().safeParse(paymentId).success) {
      return { success: false, error: "Invalid payment" };
    }
    const parsed = RecordManualRefundSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0].message };
    }
    const { amountCents, refundedOn, seenRefundedCents } = parsed.data;

    const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment) {
      return { success: false, error: "Payment not found" };
    }
    if (isStripeCharge(payment)) {
      return { success: false, error: "This charge was paid through Stripe: refund it from the Stripe dashboard" };
    }
    if (payment.status !== "paid") {
      return {
        success: false,
        error: payment.status === "refunded" ? "This charge is already refunded in full" : "This charge is not paid",
      };
    }
    if (payment.refundedAmount !== seenRefundedCents) {
      return { success: false, error: CHANGED };
    }

    const refundedAt = toManualDate(refundedOn);
    if (isFutureManualDate(refundedAt)) {
      return { success: false, error: "The refund date cannot be in the future" };
    }
    if (payment.paidAt && refundedOn < payment.paidAt.toISOString().slice(0, 10)) {
      return { success: false, error: "The refund date cannot be before the payment" };
    }

    const patch = applyManualRefund(payment, amountCents, refundedAt);
    if (!patch) {
      return { success: false, error: `You can refund up to ${formatCurrency(refundableAmount(payment))}` };
    }

    // Only over the row the amount was checked against: two refunds at once
    // cannot add up to more than was collected
    const refund = await prisma.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({
        where: {
          id: payment.id,
          status: "paid",
          method: { not: "stripe" },
          refundedAmount: payment.refundedAmount,
        },
        data: patch,
      });
      if (count === 0) return null;
      return tx.manualRefund.create({
        data: { paymentId: payment.id, amount: amountCents, refundedOn: refundedAt },
      });
    });
    if (!refund) {
      return { success: false, error: CHANGED };
    }

    return {
      success: true,
      data: {
        refundedInFull: patch.status === "refunded",
        taxWarning: await reverseRefundTax(refund.id),
      },
    };
  } catch (error) {
    reportError("Error recording a manual refund", error, { tags: { feature: "manual-payment" } });
    return { success: false, error: "Failed to record the refund" };
  }
}
