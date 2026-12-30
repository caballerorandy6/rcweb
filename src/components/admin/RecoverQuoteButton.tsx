"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { WrenchScrewdriverIcon } from "@heroicons/react/24/outline";
import { recoverQuoteAction } from "@/actions/quotes/recoverQuoteAction";

/** The way out of a quote accepted without a project (see isQuoteStuck) */
export default function RecoverQuoteButton({ quoteId, label }: { quoteId: string; label: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const recover = () =>
    startTransition(async () => {
      const result = await recoverQuoteAction(quoteId);
      if (!result.success) toast.error(result.error);
      else if (result.data.outcome === "linked") toast.success(`Quote linked to project ${result.data.projectCode}`);
      else toast.success("Quote reopened: you can record its deposit again");
      router.refresh();
    });

  return (
    <button
      type="button"
      onClick={recover}
      disabled={isPending}
      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap bg-gold/10 text-gold border-gold/30 hover:bg-gold/20"
    >
      <WrenchScrewdriverIcon className="w-4 h-4" aria-hidden="true" />
      {isPending ? "Fixing…" : label}
    </button>
  );
}
