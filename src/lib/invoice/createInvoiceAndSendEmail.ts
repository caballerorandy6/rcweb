// lib/invoice/createInvoiceAndSendEmail.ts
// Función helper para crear invoices y enviar emails con PDFs adjuntos

import { Resend } from "resend";
import { createInvoice, createInvoiceSummary, type CreatedInvoice } from "./actions";
import { deliverInvoice } from "./deliverInvoice";
import { InvoiceAlreadyExistsError } from "./saveInvoice";
import { InvoiceType } from "./types";
import { emailTranslator } from "@/lib/email/i18n";
import { getProjectCharges, type ProjectWithPayments } from "@/lib/project/charges";

interface CreateInvoiceAndSendEmailParams {
  project: ProjectWithPayments;
  type: InvoiceType;
  resend: Resend;
  stripeSessionId?: string;
}

type InvoiceResult = Omit<CreatedInvoice, "pdfBuffer">;

/**
 * Crea un invoice, genera el PDF y lo envía por email.
 * La llaman el webhook de Stripe y recordManualPaymentAction; el método y la
 * fecha de pago salen del cobro (Payment) correspondiente.
 *
 * Si el proyecto ya tiene esa factura (otra entrega del mismo evento o un
 * segundo clic la guardó primero) devuelve la existente y no envía nada: el
 * correo es de quien la creó.
 */
export async function createInvoiceAndSendEmail({
  project,
  type,
  resend,
  stripeSessionId,
}: CreateInvoiceAndSendEmailParams): Promise<InvoiceResult> {
  try {
    const { deposit, final } = getProjectCharges(project.payments);
    let invoiceResult: CreatedInvoice;

    // Crear invoice según el tipo
    if (type === "summary") {
      invoiceResult = await createInvoiceSummary(project.id);
    } else {
      const charge = type === "initial" ? deposit : final;
      const amount = charge.amount;
      const description = emailTranslator(project.locale)(
        type === "initial" ? "pdf.depositLine" : "pdf.finalLine",
        { planName: project.planName }
      );

      invoiceResult = await createInvoice({
        projectId: project.id,
        type,
        customerName: project.name,
        locale: project.locale,
        customerEmail: project.email,
        projectCode: project.projectCode,
        planName: project.planName,
        description,
        subtotal: amount,
        taxAmount: charge.taxAmount,
        paymentMethod: charge.method,
        stripeSessionId: charge.method === "stripe" ? stripeSessionId : undefined,
        paidDate: charge.paidAt ?? new Date(),
      });
    }

    const { pdfBuffer, ...created } = invoiceResult;

    // Si el correo falla, el invoice ya existe (fila + PDF): queda anotado en
    // la fila, el panel lo avisa y se reenvía desde allí. Además se lanza para
    // que el que llama también se entere.
    const sent = await deliverInvoice({
      project,
      invoice: { id: created.invoiceId, invoiceNumber: created.invoiceNumber, type },
      pdfBuffer,
      resend,
    });
    if (!sent.success) {
      throw new Error(
        `${invoiceResult.invoiceNumber} was created but the email failed: ${sent.error ?? "unknown error"}`
      );
    }

    return created;
  } catch (error) {
    if (error instanceof InvoiceAlreadyExistsError) {
      return {
        invoiceId: error.existing.id,
        invoiceNumber: error.existing.invoiceNumber,
        pdfUrl: error.existing.pdfUrl ?? "",
      };
    }
    console.error("Error creating invoice and sending email:", error);
    throw new Error(
      `Failed to create invoice and send email: ${
        error instanceof Error ? error.message : "Unknown error"
      }`
    );
  }
}
