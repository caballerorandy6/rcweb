import type { Resend } from "resend";
import type { Invoice } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { ProjectWithPayments } from "@/lib/project/charges";
import { reportError } from "@/lib/reportError";
import { readInvoicePDF, uploadInvoicePDF } from "../blob";
import { deliverInvoice, recordInvoiceEmail } from "./deliverInvoice";
import { INVOICE_SENDING_MS } from "./emailState";
import { renderStoredInvoice } from "./renderStoredInvoice";

export type ResendInvoiceResult =
  | { kind: "sent"; invoiceNumber: string; customerEmail: string; pdfRegenerated: boolean }
  | { kind: "failed"; error: string }
  | { kind: "not_found" }
  /** Someone else is sending it, or did since the admin loaded the page */
  | { kind: "changed" };

/** The stored PDF, or a new one with the same number when the store no longer has it */
async function getInvoicePDF(
  invoice: Invoice,
  project: ProjectWithPayments
): Promise<{ pdfBuffer: Buffer; regenerated: boolean }> {
  if (invoice.pdfBlobKey) {
    const stored = await readInvoicePDF(invoice.pdfBlobKey);
    if (stored) {
      return { pdfBuffer: Buffer.from(await new Response(stored.stream).arrayBuffer()), regenerated: false };
    }
  }

  const pdfBuffer = await renderStoredInvoice(invoice, project);
  const { url, pathname } = await uploadInvoicePDF(`${invoice.invoiceNumber}.pdf`, pdfBuffer);
  await prisma.invoice.update({ where: { id: invoice.id }, data: { pdfUrl: url, pdfBlobKey: pathname } });
  return { pdfBuffer, regenerated: true };
}

/**
 * Emails an existing invoice again: same row, same number, same PDF.
 *
 * `seenStatusAt` is the state the admin was looking at. The UPDATE that takes
 * the job only matches that state, so a double click, a second tab or a stale
 * page cannot email the customer twice.
 */
export async function resendInvoice(
  invoiceId: string,
  seenStatusAt: Date | null,
  resend: Resend,
  now: Date = new Date()
): Promise<ResendInvoiceResult> {
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: { project: { include: { payments: true } } },
  });
  if (!invoice) return { kind: "not_found" };

  const { count } = await prisma.invoice.updateMany({
    where: {
      id: invoiceId,
      emailStatusAt: seenStatusAt,
      OR: [
        { emailStatus: null },
        { emailStatus: { in: ["sent", "failed"] } },
        // Interrupted long ago: nobody is sending it any more
        { emailStatusAt: { lte: new Date(now.getTime() - INVOICE_SENDING_MS) } },
      ],
    },
    data: { emailStatus: "pending", emailStatusAt: now },
  });
  if (count === 0) return { kind: "changed" };

  const { project } = invoice;
  let pdf: Awaited<ReturnType<typeof getInvoicePDF>>;
  try {
    pdf = await getInvoicePDF(invoice, project);
  } catch (error) {
    reportError("The PDF of an invoice could not be prepared", error, {
      tags: { feature: "invoices" },
      extra: { invoiceId },
    });
    const message = `The PDF could not be prepared: ${error instanceof Error ? error.message : "unknown error"}`;
    await recordInvoiceEmail(invoiceId, { success: false, error: message });
    return { kind: "failed", error: message };
  }

  const sent = await deliverInvoice({ project, invoice, pdfBuffer: pdf.pdfBuffer, resend });
  if (!sent.success) {
    reportError("Invoice not resent", new Error(sent.error ?? "Unknown error"), {
      tags: { feature: "invoices" },
      extra: { invoiceId },
    });
    return { kind: "failed", error: sent.error ?? "Unknown error" };
  }
  return {
    kind: "sent",
    invoiceNumber: invoice.invoiceNumber,
    customerEmail: project.email,
    pdfRegenerated: pdf.regenerated,
  };
}
