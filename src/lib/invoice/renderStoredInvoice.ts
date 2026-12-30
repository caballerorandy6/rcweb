import type { Invoice } from "@/generated/prisma/client";
import { emailTranslator } from "@/lib/email/i18n";
import { getProjectCharges, type ProjectWithPayments } from "@/lib/project/charges";
import { generateInvoicePDF, generateInvoiceSummaryPDF } from "./generateInvoicePDF";

/**
 * The PDF of an invoice that was already issued, rebuilt from its row: same
 * number, dates and amounts. Only the two lines of a summary come from the
 * project's charges, since the row keeps their total.
 */
export async function renderStoredInvoice(invoice: Invoice, project: ProjectWithPayments): Promise<Buffer> {
  const common = {
    invoiceNumber: invoice.invoiceNumber,
    type: invoice.type,
    customerName: invoice.customerName,
    locale: project.locale,
    customerEmail: invoice.customerEmail,
    projectCode: invoice.projectCode,
    planName: invoice.planName,
    subtotal: invoice.subtotal,
    taxRate: invoice.taxRate,
    taxAmount: invoice.taxAmount,
    total: invoice.total,
    currency: invoice.currency,
    status: invoice.status,
    issueDate: invoice.issueDate,
    paidDate: invoice.paidDate ?? undefined,
    paymentMethod: invoice.paymentMethod,
  };

  if (invoice.type !== "summary") {
    return generateInvoicePDF({
      ...common,
      description: invoice.description,
      dueDate: invoice.dueDate ?? undefined,
      stripeSessionId: invoice.stripeSessionId ?? undefined,
    });
  }

  const t = emailTranslator(project.locale);
  const { deposit, final } = getProjectCharges(project.payments);
  const line = (key: "pdf.depositLine" | "pdf.finalLine", charge: typeof deposit) => ({
    description: t(key, { planName: invoice.planName }),
    amount: charge.amount,
    paidDate: charge.paidAt ?? invoice.paidDate ?? invoice.issueDate,
    paymentMethod: charge.method,
  });
  return generateInvoiceSummaryPDF({
    ...common,
    items: [line("pdf.depositLine", deposit), line("pdf.finalLine", final)],
  });
}
