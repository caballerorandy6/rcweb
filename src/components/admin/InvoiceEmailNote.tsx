import { ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import type { InvoiceEmailInfo } from "@/lib/invoice/emailState";
import { formatDate } from "@/lib/utils";

/** Whether the customer got the invoice. Silent for invoices older than this record. */
export default function InvoiceEmailNote({ email }: { email: InvoiceEmailInfo }) {
  const emailedOn = email.emailedAt ? formatDate(email.emailedAt) : null;

  switch (email.state) {
    case "unknown":
      return null;
    case "sending":
      return <p className="text-xs text-gray-400 mt-1">Being emailed…</p>;
    case "sent":
      return <p className="text-xs text-gray-400 mt-1">Emailed {emailedOn}</p>;
    case "resend_failed":
      return (
        <p className="text-xs text-gray-400 mt-1 break-words">
          Emailed {emailedOn}. The last resend failed: {email.error}
        </p>
      );
    case "undelivered":
      return (
        <p className="flex items-start gap-1 text-xs text-amber-400 mt-1">
          <ExclamationTriangleIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">Not emailed to the customer: {email.error}</span>
        </p>
      );
  }
}
