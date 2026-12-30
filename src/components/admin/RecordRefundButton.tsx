"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowUturnLeftIcon } from "@heroicons/react/24/outline";
import Modal from "@/components/ui/Modal";
import { recordManualRefundAction } from "@/actions/payments/recordManualRefundAction";
import { PAYMENT_METHOD_LABELS } from "@/lib/project/paymentMethod";
import { formatCurrency } from "@/lib/utils";
import type { AdminProjectPayment } from "@/types/project";

type RecordRefundButtonProps = {
  payment: Pick<AdminProjectPayment, "id" | "method" | "refundedAmount" | "manuallyRefundable">;
  /** "Deposit (50%)" / "Final payment (50%)" */
  label: string;
};

const button =
  "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap";
const input =
  "w-full bg-gray-900/60 text-white px-3 py-2 rounded-lg border border-gray-600 focus:outline-hidden focus:border-gold font-inter text-sm";

/** Today as YYYY-MM-DD in the admin's timezone, for the date input */
function todayIso(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/**
 * Records money already returned on a charge collected outside Stripe. The
 * form only renders while the dialog is open so the default date is computed
 * in the browser, never during SSR.
 */
export default function RecordRefundButton({ payment, label }: RecordRefundButtonProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const amountRef = useRef<HTMLInputElement>(null);
  const id = `record-refund-${payment.id}`;
  const maxDollars = (payment.manuallyRefundable / 100).toFixed(2);

  const submit = (form: HTMLFormElement) => {
    const data = new FormData(form);
    const amountCents = Math.round(Number(data.get("amountDollars")) * 100);
    startTransition(async () => {
      const result = await recordManualRefundAction(payment.id, {
        amountCents,
        refundedOn: String(data.get("refundedOn")),
        seenRefundedCents: payment.refundedAmount,
        // The checkbox is required: the browser does not submit without it
        confirmed: true,
      });
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      setOpen(false);
      toast.success(result.data.refundedInFull ? "Refund recorded: charge refunded in full" : "Partial refund recorded");
      if (result.data.taxWarning) {
        toast.warning("Check the sales tax of this refund", {
          description: result.data.taxWarning,
          duration: 15_000,
        });
      }
      router.refresh();
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${button} bg-gray-700/40 text-gray-200 border-gray-600 hover:bg-gray-700/70`}
      >
        <ArrowUturnLeftIcon className="w-4 h-4" aria-hidden="true" />
        Record refund
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        preventClose={isPending}
        initialFocus={amountRef}
        aria-labelledby={id}
        className="m-auto w-[calc(100%-2rem)] max-w-sm bg-transparent p-0 text-inherit backdrop:bg-black/70 backdrop:backdrop-blur-xs"
      >
        {open ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit(event.currentTarget);
            }}
            className="bg-gray-900/95 rounded-2xl p-6 border border-gold/20 shadow-2xl space-y-4 font-inter"
          >
            <div>
              <h2 id={id} className="text-2xl text-gold font-iceland">
                Record a refund you made
              </h2>
              <p className="text-sm text-gray-300 mt-1">
                {label} · {PAYMENT_METHOD_LABELS[payment.method]}
              </p>
              <p className="text-sm text-gray-300 mt-2">
                This only writes it down: the website does not send any money or email the client. Return the
                money yourself first.
              </p>
            </div>

            <div className="space-y-1">
              <label htmlFor={`${id}-amount`} className="block text-xs text-gray-300">
                Amount returned, tax included (USD)
              </label>
              <input
                id={`${id}-amount`}
                ref={amountRef}
                name="amountDollars"
                type="number"
                inputMode="decimal"
                min="0.01"
                max={maxDollars}
                step="0.01"
                required
                aria-describedby={`${id}-amount-note`}
                className={input}
              />
              <p id={`${id}-amount-note`} className="text-xs text-gray-400">
                Up to {formatCurrency(payment.manuallyRefundable)}
                {payment.refundedAmount > 0 ? ` (${formatCurrency(payment.refundedAmount)} already refunded)` : ""}
              </p>
            </div>

            <div className="space-y-1">
              <label htmlFor={`${id}-date`} className="block text-xs text-gray-300">
                Date returned
              </label>
              <input
                id={`${id}-date`}
                name="refundedOn"
                type="date"
                required
                defaultValue={todayIso()}
                max={todayIso()}
                className={input}
              />
            </div>

            <label className="flex items-start gap-2 text-sm text-gray-200">
              <input type="checkbox" name="confirmed" required className="mt-0.5 h-4 w-4 shrink-0 accent-gold" />
              I have already returned this money to the client
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={isPending}
                className={`${button} bg-gray-700/40 text-gray-200 border-gray-600 hover:bg-gray-700/70`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className={`${button} bg-gold/10 text-gold border-gold/30 hover:bg-gold/20`}
              >
                {isPending ? "Recording…" : "Record refund"}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </>
  );
}
