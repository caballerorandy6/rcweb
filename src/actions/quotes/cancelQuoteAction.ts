"use server";

import { reportError } from "@/lib/reportError";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { isQuoteOpen } from "@/lib/quote/quoteStatus";
import { expireQuoteCheckout } from "@/lib/quote/quoteCheckout";
import { toAdminQuote } from "@/lib/quote/toAdminQuote";
import type { AdminQuote } from "@/types/quote";
import type { ActionResult } from "@/types/common";

/** Withdraws a draft or sent quote; the public link stops offering payment. */
export async function cancelQuoteAction(
  quoteId: string
): Promise<ActionResult<{ quote: AdminQuote }>> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }

    const current = await prisma.quote.findUnique({
      where: { id: quoteId },
      select: { status: true },
    });
    if (!current) {
      return { success: false, error: "Quote not found" };
    }
    if (!isQuoteOpen(current)) {
      return { success: false, error: `A ${current.status} quote cannot be cancelled` };
    }

    // Conditional on the quote still being open and without a project: a
    // "Deposit received" or a paid Checkout landing at the same moment wins
    const { count } = await prisma.quote.updateMany({
      where: { id: quoteId, status: { in: ["draft", "sent"] }, projectId: null },
      data: { status: "cancelled" },
    });
    if (count === 0) {
      return { success: false, error: "This quote changed meanwhile (it may have just been paid); reload the page" };
    }
    const quote = await prisma.quote.findUniqueOrThrow({
      where: { id: quoteId },
      include: { project: { select: { projectCode: true } } },
    });

    // A Checkout Session the customer left open must not be payable any more
    await expireQuoteCheckout(quote);

    revalidatePath("/quotes");

    return { success: true, data: { quote: toAdminQuote(quote) } };
  } catch (error) {
    reportError("Error cancelling quote", error, { tags: { feature: "quotes" } });
    return { success: false, error: "Failed to cancel quote" };
  }
}
