import type { Prisma } from "@/generated/prisma/client";
import { PaymentKind } from "@/generated/prisma/enums";
import { toInvoiceEmailInfo } from "@/lib/invoice/emailState";
import { toMilestone } from "@/lib/milestone/toMilestone";
import { isStripeCharge, refundableAmount } from "@/lib/project/refunds";
import { parseStoredBillingAddress } from "@/lib/tax/billingAddress";
import type { AdminProjectDetail } from "@/types/project";

/** The relations /projects/[id] needs, fetched in a single query */
export const adminProjectDetailInclude = {
  payments: {
    orderBy: { createdAt: "asc" },
    include: { manualRefunds: { orderBy: [{ refundedOn: "asc" }, { createdAt: "asc" }] } },
  },
  invoices: { orderBy: { issueDate: "asc" } },
  milestones: { orderBy: { order: "asc" } },
  contact: { select: { id: true, name: true, leadStatus: true } },
  quote: { select: { id: true, quoteNumber: true } },
  termsAcceptance: { select: { acceptedAt: true, termsVersion: true } },
} satisfies Prisma.ProjectInclude;

export type AdminProjectDetailPayload = Prisma.ProjectGetPayload<{
  include: typeof adminProjectDetailInclude;
}>;

const PAYMENT_ORDER: Record<PaymentKind, number> = { deposit: 0, final: 1 };

/** Prisma row → serializable shape for the admin detail page */
export function toAdminProjectDetail(
  project: AdminProjectDetailPayload,
  now: Date = new Date()
): AdminProjectDetail {
  return {
    id: project.id,
    projectCode: project.projectCode,
    accessToken: project.accessToken,
    locale: project.locale,
    email: project.email,
    name: project.name,
    planName: project.planName,
    totalAmount: project.totalAmount,
    status: project.status,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
    payments: [...project.payments]
      .sort((a, b) => PAYMENT_ORDER[a.kind] - PAYMENT_ORDER[b.kind])
      .map((p) => ({
        id: p.id,
        kind: p.kind,
        amount: p.amount,
        taxAmount: p.taxAmount,
        status: p.status,
        method: p.method,
        paidAt: p.paidAt?.toISOString() ?? null,
        stripeSessionId: p.stripeSessionId,
        refundedAmount: p.refundedAmount,
        refundedAt: p.refundedAt?.toISOString() ?? null,
        disputeStatus: p.disputeStatus,
        manuallyRefundable: isStripeCharge(p) ? 0 : refundableAmount(p),
        manualRefunds: p.manualRefunds.map((r) => ({
          id: r.id,
          amount: r.amount,
          refundedOn: r.refundedOn.toISOString(),
          taxPending: p.stripeTaxTransactionId !== null && r.stripeTaxReversalId === null,
        })),
      })),
    invoices: project.invoices.map((i) => ({
      id: i.id,
      invoiceNumber: i.invoiceNumber,
      type: i.type,
      total: i.total,
      status: i.status,
      issueDate: i.issueDate.toISOString(),
      pdfUrl: i.pdfUrl,
      email: toInvoiceEmailInfo(i, now),
    })),
    milestones: project.milestones.map(toMilestone),
    contact: project.contact,
    quote: project.quote,
    termsAcceptedAt: project.termsAcceptance?.acceptedAt.toISOString() ?? null,
    termsVersion: project.termsAcceptance?.termsVersion ?? null,
    hasBillingAddress: parseStoredBillingAddress(project.billingAddress) !== null,
  };
}
