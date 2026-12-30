import { prisma } from "@/lib/prisma";
import { chargeTotal } from "@/lib/project/charges";
import { reportError } from "@/lib/reportError";
import { taxTransactionReference } from "./offStripeTax";
import { reverseOffStripeTax } from "./stripeTax";

/**
 * Takes the tax of a manual refund out of Stripe Tax, where the sale was
 * recorded when the money arrived (recordChargeTax). Returns what the admin has
 * to know, or null when nothing is left to do. Never throws: the refund is
 * already recorded.
 *
 * Safe to repeat: the reference names the refund, and Stripe takes each
 * reference once.
 */
export async function reverseRefundTax(refundId: string): Promise<string | null> {
  try {
    const refund = await prisma.manualRefund.findUniqueOrThrow({
      where: { id: refundId },
      include: {
        payment: { include: { project: { select: { projectCode: true } }, manualRefunds: { select: { id: true } } } },
      },
    });
    if (refund.stripeTaxReversalId) return null;

    const { payment } = refund;
    if (!payment.stripeTaxTransactionId) {
      return payment.taxAmount > 0
        ? "This sale is not in Stripe Tax, so there was nothing to reverse there. If you reported its tax yourself, correct it."
        : null;
    }

    const stripeTaxReversalId = await reverseOffStripeTax({
      transactionId: payment.stripeTaxTransactionId,
      reference: `${taxTransactionReference(payment.project.projectCode, payment.kind)}-refund-${refund.id}`,
      amount: refund.amount,
      full: payment.manualRefunds.length === 1 && refund.amount === chargeTotal(payment),
    });
    await prisma.manualRefund.update({ where: { id: refund.id }, data: { stripeTaxReversalId } });
    return null;
  } catch (error) {
    reportError("The tax of a manual refund was not reversed", error, {
      tags: { feature: "sales-tax" },
      extra: { refundId },
    });
    const message = error instanceof Error ? error.message : String(error);
    return `Stripe Tax still counts the tax of this refund (${message}). Retry it from the project page; until then you would report tax you returned.`;
  }
}
