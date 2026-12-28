// app/api/invoice/[invoiceNumber]/route.ts
// API endpoint para descargar invoices por número

import { reportError } from "@/lib/reportError";
import { NextRequest, NextResponse } from "next/server";
import { getInvoiceByNumber } from "@/lib/invoice/actions";
import { validateInvoiceNumber } from "@/lib/invoice/generateInvoiceNumber";
import { auth } from "@/lib/auth";
import { readInvoicePDF } from "@/lib/blob";

// Configuración para prevenir indexación
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * GET /api/invoice/[invoiceNumber]
 * Sirve el PDF de un invoice por su número (el store de Blob es privado)
 * Ejemplo: /api/invoice/INV-2025-001
 *
 * Security: Requires one of:
 * - Admin session
 * - token query param matching the project's accessToken (customer links)
 *
 * Invoice numbers are sequential, so anyone else gets the same 401 whether
 * the number exists or not: the answer must not tell how many were issued.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ invoiceNumber: string }> }
) {
  try {
    const { invoiceNumber } = await context.params;

    // Validar formato del invoice number
    if (!invoiceNumber || !validateInvoiceNumber(invoiceNumber)) {
      return NextResponse.json(
        { error: "Invalid invoice number format" },
        { status: 400 }
      );
    }

    const [invoice, session] = await Promise.all([getInvoiceByNumber(invoiceNumber), auth()]);

    // Option 1: Admin session
    const isAdmin = session?.user?.role === "ADMIN";

    // Option 2: accessToken del project (UUID no adivinable, para links de cliente).
    // El email plano no sirve como credencial: los números de invoice son
    // secuenciales y el email de un cliente no es secreto.
    const token = request.nextUrl.searchParams.get("token");
    const hasProjectToken = Boolean(token && invoice && invoice.project?.accessToken === token);

    if (!isAdmin && !hasProjectToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Only the admin gets this far without a matching invoice
    if (!invoice) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    const notAvailable = () =>
      NextResponse.json({ error: "Invoice PDF not available" }, { status: 404 });

    if (!invoice.pdfBlobKey) return notAvailable();

    // The store is private: the PDF is read with the server's credentials and
    // streamed to whoever passed the check above
    const pdf = await readInvoicePDF(invoice.pdfBlobKey);
    if (!pdf) return notAvailable();

    return new Response(pdf.stream, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(pdf.size),
        "Content-Disposition": `inline; filename="${invoice.invoiceNumber}.pdf"`,
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow, noarchive",
        "Cache-Control": "no-store, no-cache, must-revalidate, private",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    reportError("Error fetching invoice", error, { tags: { feature: "invoices" } });
    // The message stays in the logs: it can name tables or hosts
    return NextResponse.json({ error: "Failed to fetch invoice" }, { status: 500 });
  }
}
