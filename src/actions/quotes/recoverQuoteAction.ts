"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { reportError } from "@/lib/reportError";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { markQuoteAccepted } from "@/lib/quote/markQuoteAccepted";
import { findProjectOfStuckQuote } from "@/lib/quote/quoteRecovery";
import { isQuoteStuck, STUCK_QUOTES_WHERE } from "@/lib/quote/quoteStatus";
import type { ActionResult } from "@/types/common";

export type RecoverQuoteData =
  /** The project existed: the quote now points at it */
  | { outcome: "linked"; projectId: string; projectCode: string }
  /** No project: the quote is sent again and the deposit can be recorded */
  | { outcome: "reopened" };

/** The way out of a quote left as accepted without a project (see isQuoteStuck) */
export async function recoverQuoteAction(quoteId: string): Promise<ActionResult<RecoverQuoteData>> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }
    if (!z.uuid().safeParse(quoteId).success) {
      return { success: false, error: "Invalid quote" };
    }

    const quote = await prisma.quote.findUnique({ where: { id: quoteId } });
    if (!quote) {
      return { success: false, error: "Quote not found" };
    }
    if (!isQuoteStuck(quote)) {
      return { success: false, error: "This quote does not need fixing. Reload the page" };
    }

    // Reopening a quote whose project exists would let the deposit create a second one
    const project = await findProjectOfStuckQuote(quote);
    if (project) {
      if (!(await markQuoteAccepted(quote.id, project.id))) {
        return { success: false, error: "The quote could not be linked to its project. Reload the page" };
      }
      revalidatePath("/quotes");
      return {
        success: true,
        data: { outcome: "linked", projectId: project.id, projectCode: project.projectCode },
      };
    }

    // Conditional: a card payment landing now accepts the quote for real
    const { count } = await prisma.quote.updateMany({
      where: { id: quote.id, ...STUCK_QUOTES_WHERE },
      data: { status: "sent" },
    });
    if (count === 0) {
      return { success: false, error: "This quote has just changed. Reload the page" };
    }
    revalidatePath("/quotes");
    return { success: true, data: { outcome: "reopened" } };
  } catch (error) {
    reportError("Error recovering a quote", error, { tags: { feature: "quotes" }, extra: { quoteId } });
    return { success: false, error: "Failed to fix the quote" };
  }
}
