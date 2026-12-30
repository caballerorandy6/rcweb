"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PaperAirplaneIcon } from "@heroicons/react/24/outline";
import { resendInvoiceAction } from "@/actions/invoices/resendInvoiceAction";
import type { InvoiceEmailInfo } from "@/lib/invoice/emailState";

type ResendInvoiceButtonProps = {
  invoice: { id: string; invoiceNumber: string; email: InvoiceEmailInfo };
  /** Where it goes: the project's current email */
  customerEmail: string;
};

const button =
  "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap";

/** Emails the same invoice again, after a confirmation that names who gets it */
export default function ResendInvoiceButton({ invoice, customerEmail }: ResendInvoiceButtonProps) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [isPending, startTransition] = useTransition();

  const { state, statusAt } = invoice.email;
  // Its first email is on its way: nothing to repeat yet
  if (state === "sending") return null;

  const resend = () =>
    startTransition(async () => {
      const result = await resendInvoiceAction(invoice.id, statusAt);
      if (result.success) {
        toast.success(`Invoice ${result.data.invoiceNumber} sent to ${result.data.customerEmail}`, {
          description: result.data.pdfRegenerated ? "Its PDF was missing and has been generated again." : undefined,
        });
      } else {
        toast.error(result.error);
      }
      setConfirming(false);
      router.refresh();
    });

  if (!confirming) {
    const label = state === "undelivered" ? "Send again" : "Resend";
    return (
      <button
        type="button"
        aria-label={`${label} invoice ${invoice.invoiceNumber}`}
        onClick={() => setConfirming(true)}
        className={`${button} bg-gold/10 text-gold border-gold/30 hover:bg-gold/20`}
      >
        <PaperAirplaneIcon className="w-4 h-4" aria-hidden="true" />
        {label}
      </button>
    );
  }

  return (
    <span className="flex flex-wrap items-center gap-2 text-xs text-gray-300 basis-full">
      <span className="basis-full min-w-0 break-words">Email it to {customerEmail}?</span>
      <button
        type="button"
        onClick={resend}
        disabled={isPending}
        className={`${button} bg-gold/10 text-gold border-gold/30 hover:bg-gold/20`}
      >
        {isPending ? "Sending…" : "Yes, send"}
      </button>
      <button
        type="button"
        onClick={() => setConfirming(false)}
        disabled={isPending}
        className={`${button} bg-gray-700/40 text-gray-300 border-gray-600 hover:bg-gray-700/70`}
      >
        Cancel
      </button>
    </span>
  );
}
