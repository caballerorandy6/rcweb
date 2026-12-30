"use server";

import { z } from "zod";
import { Resend } from "resend";
import { requireAdmin } from "@/lib/authGuard";
import { resendInvoice } from "@/lib/invoice/resendInvoice";
import { reportError } from "@/lib/reportError";
import type { ActionResult } from "@/types/common";

const ResendInvoiceSchema = z.object({
  invoiceId: z.uuid(),
  /** InvoiceEmailInfo.statusAt of the page the admin clicked on */
  seenStatusAt: z.iso.datetime().nullable(),
});

export type ResendInvoiceData = { invoiceNumber: string; customerEmail: string; pdfRegenerated: boolean };

/** "Resend" on an invoice: emails the customer the same invoice again */
export async function resendInvoiceAction(
  invoiceId: string,
  seenStatusAt: string | null
): Promise<ActionResult<ResendInvoiceData>> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }
    const parsed = ResendInvoiceSchema.safeParse({ invoiceId, seenStatusAt });
    if (!parsed.success) {
      return { success: false, error: "Invalid invoice" };
    }

    const result = await resendInvoice(
      parsed.data.invoiceId,
      parsed.data.seenStatusAt ? new Date(parsed.data.seenStatusAt) : null,
      new Resend(process.env.RESEND_API_KEY!)
    );

    switch (result.kind) {
      case "sent": {
        const { invoiceNumber, customerEmail, pdfRegenerated } = result;
        return { success: true, data: { invoiceNumber, customerEmail, pdfRegenerated } };
      }
      case "failed":
        return { success: false, error: `Not sent: ${result.error}` };
      case "not_found":
        return { success: false, error: "Invoice not found" };
      case "changed":
        return { success: false, error: "This invoice is being sent or was just sent. Reload the page" };
    }
  } catch (error) {
    reportError("Error resending an invoice", error, { tags: { feature: "invoices" } });
    return { success: false, error: "Failed to resend the invoice" };
  }
}
