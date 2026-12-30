import type { Invoice, Prisma } from "@/generated/prisma/client";

/**
 * How long an invoice can be "being sent" before it counts as interrupted: the
 * longest a function runs on Vercel. After that nobody is working on it.
 */
export const INVOICE_SENDING_MS = 5 * 60 * 1000;

export type InvoiceEmailState =
  /** Issued before the outcome was recorded: say nothing */
  | "unknown"
  | "sending"
  | "sent"
  /** It never reached the customer, as far as we know */
  | "undelivered"
  /** It reached the customer once; the last resend failed */
  | "resend_failed";

type InvoiceEmailFields = Pick<Invoice, "emailStatus" | "emailStatusAt" | "emailError" | "emailedAt">;

/** Serializable: it crosses the server → client boundary */
export type InvoiceEmailInfo = {
  state: InvoiceEmailState;
  /** Identifies the state the admin is looking at; a resend sends it back */
  statusAt: string | null;
  emailedAt: string | null;
  error: string | null;
};

function isInterrupted({ emailStatusAt }: InvoiceEmailFields, now: Date): boolean {
  return !emailStatusAt || emailStatusAt.getTime() <= now.getTime() - INVOICE_SENDING_MS;
}

export function toInvoiceEmailInfo(invoice: InvoiceEmailFields, now: Date = new Date()): InvoiceEmailInfo {
  const notSent = invoice.emailedAt ? "resend_failed" : "undelivered";
  const info = {
    statusAt: invoice.emailStatusAt?.toISOString() ?? null,
    emailedAt: invoice.emailedAt?.toISOString() ?? null,
    error: null,
  };
  switch (invoice.emailStatus) {
    case null:
      return { ...info, state: "unknown" };
    case "sent":
      return { ...info, state: "sent" };
    case "failed":
      return { ...info, state: notSent, error: invoice.emailError };
    case "pending":
      return isInterrupted(invoice, now)
        ? { ...info, state: notSent, error: "Sending was interrupted, so it is not known whether it went out" }
        : { ...info, state: "sending" };
  }
}

/** The invoices whose state is "undelivered", as a query */
export function undeliveredInvoicesWhere(now: Date = new Date()): Prisma.InvoiceWhereInput {
  return {
    emailedAt: null,
    OR: [
      { emailStatus: "failed" },
      { emailStatus: "pending", emailStatusAt: { lte: new Date(now.getTime() - INVOICE_SENDING_MS) } },
    ],
  };
}
