"use server";

import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { toInvoiceEmailInfo, type InvoiceEmailInfo } from "@/lib/invoice/emailState";
import type { ActionResult } from "@/types/common";
import type { InvoiceStatus, InvoiceType } from "@/generated/prisma/enums";

export type AdminInvoice = {
  id: string;
  invoiceNumber: string;
  type: InvoiceType;
  status: InvoiceStatus;
  customerName: string;
  customerEmail: string;
  projectId: string;
  projectCode: string;
  planName: string;
  /** Cents */
  total: number;
  /** Cents */
  taxAmount: number;
  issueDate: Date;
  pdfUrl: string | null;
  /** Where a resend goes: the project's current email */
  sendTo: string;
  email: InvoiceEmailInfo;
};

/** Every invoice, newest first, with just the columns the admin list shows */
export async function getInvoicesAction(): Promise<
  ActionResult<{ invoices: AdminInvoice[] }>
> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }

    const invoices = await prisma.invoice.findMany({
      orderBy: { issueDate: "desc" },
      select: {
        id: true,
        invoiceNumber: true,
        type: true,
        status: true,
        customerName: true,
        customerEmail: true,
        projectId: true,
        projectCode: true,
        planName: true,
        total: true,
        taxAmount: true,
        issueDate: true,
        pdfUrl: true,
        emailStatus: true,
        emailStatusAt: true,
        emailError: true,
        emailedAt: true,
        project: { select: { email: true } },
      },
    });

    const now = new Date();
    return {
      success: true,
      data: {
        invoices: invoices.map(({ emailStatus, emailStatusAt, emailError, emailedAt, project, ...invoice }) => ({
          ...invoice,
          sendTo: project.email,
          email: toInvoiceEmailInfo({ emailStatus, emailStatusAt, emailError, emailedAt }, now),
        })),
      },
    };
  } catch (error) {
    reportError("Error fetching invoices", error, { tags: { feature: "invoices" } });
    return { success: false, error: "Failed to fetch invoices" };
  }
}
