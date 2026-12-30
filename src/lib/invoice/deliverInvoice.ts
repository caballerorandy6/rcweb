import type { Resend } from "resend";
import type { InvoiceType } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { reportError } from "@/lib/reportError";
import { sendInvoiceEmail } from "@/lib/email/senders";
import { chargeTotal, getProjectCharges, type ProjectWithPayments } from "@/lib/project/charges";
import { getProjectUrl } from "@/lib/projectUrl";

const MAX_ERROR_LENGTH = 300;

/**
 * Writes down how the last attempt ended. Never throws: the email has already
 * gone out (or not), and an outcome that could not be saved stays "pending",
 * which the admin sees as not confirmed.
 */
export async function recordInvoiceEmail(
  invoiceId: string,
  result: { success: boolean; error?: string }
): Promise<void> {
  const now = new Date();
  try {
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: result.success
        ? { emailStatus: "sent", emailStatusAt: now, emailedAt: now, emailError: null }
        : {
            emailStatus: "failed",
            emailStatusAt: now,
            emailError: (result.error ?? "Unknown error").slice(0, MAX_ERROR_LENGTH),
          },
    });
  } catch (error) {
    reportError("The outcome of an invoice email was not saved", error, {
      tags: { feature: "invoices" },
      extra: { invoiceId, sent: result.success },
    });
  }
}

/** Emails an invoice that already exists, with its PDF, and records the outcome. Never throws. */
export async function deliverInvoice({
  project,
  invoice,
  pdfBuffer,
  resend,
}: {
  project: ProjectWithPayments;
  invoice: { id: string; invoiceNumber: string; type: InvoiceType };
  pdfBuffer: Buffer;
  resend: Resend;
}): Promise<{ success: boolean; error?: string }> {
  const { deposit, final } = getProjectCharges(project.payments);
  const { type } = invoice;

  const sent = await sendInvoiceEmail(resend, {
    customerEmail: project.email,
    customerName: project.name,
    locale: project.locale,
    planName: project.planName,
    invoiceNumber: invoice.invoiceNumber,
    firstPayment: deposit.amount,
    depositTax: deposit.taxAmount,
    // The final and summary emails state what was paid, tax included; the
    // initial one still shows the balance and the project before tax
    secondPayment: type === "initial" ? final.amount : chargeTotal(final),
    totalAmount: type === "summary" ? chargeTotal(deposit) + chargeTotal(final) : project.totalAmount,
    type,
    pdfBuffer,
    projectUrl: getProjectUrl(project.accessToken, project.locale),
  });
  await recordInvoiceEmail(invoice.id, sent);
  return sent;
}
