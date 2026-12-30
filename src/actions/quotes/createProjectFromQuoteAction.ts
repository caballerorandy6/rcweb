"use server";

import { z } from "zod";
import { Resend } from "resend";
import * as Sentry from "@sentry/nextjs";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/authGuard";
import { LEGAL_LAST_UPDATED } from "@/lib/company";
import { getProjectCharges, splitDepositAmount } from "@/lib/project/charges";
import { uniqueProjectCode } from "@/lib/project/uniqueProjectCode";
import { createProjectFromDeposit } from "@/lib/project/createProjectFromDeposit";
import { QuoteUnavailableError } from "@/lib/quote/acceptQuote";
import { closeQuoteCheckout } from "@/lib/quote/quoteCheckout";
import { isQuoteStuck } from "@/lib/quote/quoteStatus";
import { reportError } from "@/lib/reportError";
import { isFutureManualDate, toManualDate } from "@/lib/project/manualDate";
import { MANUAL_PAYMENT_METHODS } from "@/lib/project/paymentMethod";
import { BillingAddressSchema, parseStoredBillingAddress } from "@/lib/tax/billingAddress";
import { OffStripeTaxSchema } from "@/lib/tax/offStripeTax";
import { recordChargeTax } from "@/lib/tax/recordChargeTax";
import type { ActionResult } from "@/types/common";

const CreateProjectFromQuoteSchema = z.object({
  method: z.enum(MANUAL_PAYMENT_METHODS),
  /** Calendar day the deposit arrived, YYYY-MM-DD */
  paidOn: z.iso.date(),
  /** Sales tax included in what the customer sent, in cents */
  taxCents: z.number().int().min(0).max(10_000_000),
  /** Calculated in the dialog for the typed address, recorded as is while the tax matches */
  calculation: OffStripeTaxSchema.optional(),
  /** Typed by the admin when the customer never gave one (no Zelle request) */
  billingAddress: BillingAddressSchema.optional(),
});

export type CreateProjectFromQuoteInput = z.input<typeof CreateProjectFromQuoteSchema>;

export type CreateProjectFromQuoteData = {
  projectId: string;
  projectCode: string;
  /** False when the customer never accepted the terms on the quote page */
  termsRecorded: boolean;
  invoiceErrors: string[];
  /** Why the sale is not in Stripe Tax, when it could not be recorded */
  taxWarning: string | null;
};

/**
 * The deposit of a sent quote arrived outside Stripe (Zelle, cash). Creates
 * the project exactly as the webhook would: deposit paid with its method,
 * balance pending, terms acceptance copied from the quote page when the
 * customer recorded one, quote accepted, lead won, initial invoice emailed.
 * The sale is then recorded in Stripe Tax from the billing address the
 * customer gave with the Zelle request.
 */
export async function createProjectFromQuoteAction(
  quoteId: string,
  input: CreateProjectFromQuoteInput
): Promise<ActionResult<CreateProjectFromQuoteData>> {
  try {
    const authCheck = await requireAdmin();
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error };
    }
    if (!z.uuid().safeParse(quoteId).success) {
      return { success: false, error: "Invalid quote" };
    }
    const parsed = CreateProjectFromQuoteSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: z.prettifyError(parsed.error) };
    }
    const { method, paidOn, taxCents, calculation: typedCalculation, billingAddress: typedAddress } = parsed.data;
    const paidAt = toManualDate(paidOn);
    if (isFutureManualDate(paidAt)) {
      return { success: false, error: "The payment date cannot be in the future" };
    }

    const quote = await prisma.quote.findUnique({ where: { id: quoteId } });
    if (!quote) {
      return { success: false, error: "Quote not found" };
    }
    if (isQuoteStuck(quote)) {
      return { success: false, error: "This quote was left halfway. Open it from Quotes and fix it first" };
    }
    if (quote.projectId || quote.status === "accepted") {
      return { success: false, error: "This quote already has a project" };
    }
    // An expired quote can still be honoured: the money is in the bank
    if (quote.status !== "sent") {
      return { success: false, error: `A ${quote.status} quote cannot be turned into a project` };
    }

    // Sales tax depends on where the customer is: never record a deposit blind
    const storedAddress = parseStoredBillingAddress(quote.billingAddress);
    const billingAddress = storedAddress ?? typedAddress ?? null;
    if (!billingAddress) {
      return { success: false, error: "Enter the customer's billing address to calculate the sales tax" };
    }

    // The deposit arrived another way: the card payment must not go through too
    if ((await closeQuoteCheckout(quote)) === "paid") {
      return {
        success: false,
        error:
          "The customer has just paid this deposit by card, so its project is being created. If they also sent the money another way, return it to them",
      };
    }

    const { deposit, balance } = splitDepositAmount(quote.totalAmount);
    const projectCode = await uniqueProjectCode();

    const { project, emailErrors } = await createProjectFromDeposit(
      {
        projectCode,
        customerEmail: quote.email,
        customerName: quote.name,
        locale: quote.locale,
        planName: quote.planName,
        totalAmount: quote.totalAmount,
        firstPaymentAmount: deposit,
        secondPaymentAmount: balance,
        deposit: { method, paidAt, taxAmount: taxCents },
        terms: quote.termsAcceptedAt
          ? {
              acceptedAt: quote.termsAcceptedAt,
              termsVersion: LEGAL_LAST_UPDATED.version,
              ipAddress: quote.termsIp ?? "quote-page",
              userAgent: quote.termsUserAgent ?? "quote-page",
            }
          : null,
        quoteId: quote.id,
        quoteMustBeOpen: true,
        billingAddress,
      },
      new Resend(process.env.RESEND_API_KEY!)
    );

    // The customer may have opened Checkout while the project was being
    // created. If they manage to pay it, the webhook reports a second deposit
    await prisma.quote
      .findUniqueOrThrow({ where: { id: quote.id }, select: { id: true, checkoutSessionId: true } })
      .then(closeQuoteCheckout)
      .catch((error) =>
        reportError("Checkout of a quote paid outside Stripe may still be open", error, {
          tags: { feature: "quotes" },
          extra: { quoteId: quote.id },
        })
      );

    // After the project exists: a Stripe Tax problem must not lose the deposit
    const taxResult = await recordChargeTax({
      projectCode: project.projectCode,
      kind: "deposit",
      amount: deposit,
      taxAmount: taxCents,
      address: billingAddress,
      // The calculation the customer saw with the Zelle request, or the one
      // the admin just made for the address they typed
      calculation:
        storedAddress && quote.zelleTaxCalculationId && quote.zelleRequestedAt
          ? {
              id: quote.zelleTaxCalculationId,
              taxAmount: quote.zelleTaxAmount ?? 0,
              calculatedAt: quote.zelleRequestedAt,
            }
          : typedCalculation
            ? { id: typedCalculation.calculationId, taxAmount: typedCalculation.taxAmount, calculatedAt: new Date() }
            : null,
    });
    if ("transactionId" in taxResult) {
      await prisma.payment.update({
        where: { id: getProjectCharges(project.payments).deposit.id },
        data: { stripeTaxTransactionId: taxResult.transactionId },
      });
    }

    return {
      success: true,
      data: {
        projectId: project.id,
        projectCode: project.projectCode,
        termsRecorded: quote.termsAcceptedAt !== null,
        invoiceErrors: emailErrors,
        taxWarning: "warning" in taxResult ? taxResult.warning : null,
      },
    };
  } catch (error) {
    // Another confirmation of the same deposit, a card payment or an edit won
    if (error instanceof QuoteUnavailableError) {
      return {
        success: false,
        error: error.projectId
          ? "This quote already has a project: the deposit was confirmed or paid by card at the same time. If the customer paid twice, return one of the payments"
          : "This quote has just changed. Reload the page and check it before trying again",
      };
    }
    console.error("Error creating project from quote:", error);
    Sentry.captureException(error, { tags: { feature: "quotes" }, extra: { quoteId } });
    return { success: false, error: "Failed to create the project" };
  }
}
