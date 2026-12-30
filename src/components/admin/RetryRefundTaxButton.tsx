"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { retryRefundTaxAction } from "@/actions/payments/retryRefundTaxAction";

/** Takes the tax of a manual refund out of Stripe Tax when the first try failed */
export default function RetryRefundTaxButton({ refundId }: { refundId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const retry = () =>
    startTransition(async () => {
      const result = await retryRefundTaxAction(refundId);
      if (result.success) toast.success("Tax reversed in Stripe Tax");
      else toast.error(result.error, { duration: 15_000 });
      router.refresh();
    });

  return (
    <button
      type="button"
      onClick={retry}
      disabled={isPending}
      className="underline underline-offset-2 hover:text-amber-300 disabled:opacity-50"
    >
      {isPending ? "Reversing…" : "Reverse it now"}
    </button>
  );
}
