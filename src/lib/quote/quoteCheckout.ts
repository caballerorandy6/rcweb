import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import stripe from "@/lib/stripe";
import type { Quote } from "@/generated/prisma/client";
import type { Locale } from "@/i18n/routing";
import { createInitialPaymentCheckout } from "@/lib/project/initialPaymentCheckout";

/**
 * A quote is paid once. Every Checkout Session is payable on its own, so a
 * quote keeps a single open one (`Quote.checkoutSessionId`): asking again
 * returns it, and anything that changes or closes the quote expires it.
 */

type QuoteForCheckout = Pick<
  Quote,
  "id" | "planName" | "totalAmount" | "name" | "email" | "checkoutSessionId"
>;

interface QuoteCheckoutOptions {
  description: string;
  cancelUrl: string;
  locale: Locale;
}

export type QuoteCheckout =
  | { kind: "open"; sessionUrl: string }
  /** The last session was paid; the webhook is about to accept the quote */
  | { kind: "paid" };

async function retrieveSession(sessionId: string): Promise<Stripe.Checkout.Session | null> {
  try {
    return await stripe.checkout.sessions.retrieve(sessionId);
  } catch {
    // Unknown to this Stripe account (another environment) or deleted
    return null;
  }
}

/** Like retrieveSession, but an answer Stripe could not give is not taken for "no session" */
async function retrieveSessionOrThrow(sessionId: string): Promise<Stripe.Checkout.Session | null> {
  try {
    return await stripe.checkout.sessions.retrieve(sessionId);
  } catch (error) {
    // Unknown to this Stripe account (another environment) or deleted
    if ((error as { code?: string }).code === "resource_missing") return null;
    throw error;
  }
}

async function expireSession(sessionId: string): Promise<void> {
  try {
    await stripe.checkout.sessions.expire(sessionId);
  } catch {
    // Only open sessions can be expired: it was paid or had expired already
  }
}

/** Still sells what the quote says now? The admin may have edited it meanwhile */
function matchesQuote(session: Stripe.Checkout.Session, quote: QuoteForCheckout): boolean {
  return (
    session.metadata?.totalAmount === String(quote.totalAmount) &&
    session.metadata?.planName === quote.planName &&
    session.metadata?.customerEmail === quote.email
  );
}

/** The Checkout Session where the customer pays the deposit of this quote */
export async function openQuoteCheckout(
  quote: QuoteForCheckout,
  options: QuoteCheckoutOptions
): Promise<QuoteCheckout> {
  if (quote.checkoutSessionId) {
    const session = await retrieveSession(quote.checkoutSessionId);
    if (session?.status === "complete") return { kind: "paid" };
    if (session?.status === "open") {
      if (session.url && matchesQuote(session, quote)) {
        return { kind: "open", sessionUrl: session.url };
      }
      await expireSession(session.id);
    }
  }

  const created = await createInitialPaymentCheckout({
    planName: quote.planName,
    totalAmount: quote.totalAmount,
    customerName: quote.name,
    customerEmail: quote.email,
    quoteId: quote.id,
    ...options,
  });

  // Remembered only if nobody else opened one since the quote was read and
  // the quote is still for sale (the admin may have just recorded the deposit)
  const { count } = await prisma.quote.updateMany({
    where: { id: quote.id, status: "sent", checkoutSessionId: quote.checkoutSessionId },
    data: { checkoutSessionId: created.sessionId },
  });
  if (count === 1) return { kind: "open", sessionUrl: created.sessionUrl };

  // Two requests at once (two tabs) or no longer for sale: withdraw this one
  await expireSession(created.sessionId);
  const current = await prisma.quote.findUniqueOrThrow({
    where: { id: quote.id },
    select: { checkoutSessionId: true },
  });
  const theirs = current.checkoutSessionId ? await retrieveSession(current.checkoutSessionId) : null;
  if (theirs?.status === "complete") return { kind: "paid" };
  if (theirs?.status === "open" && theirs.url) return { kind: "open", sessionUrl: theirs.url };
  throw new Error("Could not open a Checkout Session for the quote");
}

/** The quote changed, was cancelled or was paid another way: its open session must not be payable */
export async function expireQuoteCheckout(
  quote: Pick<Quote, "id" | "checkoutSessionId">
): Promise<void> {
  if (!quote.checkoutSessionId) return;
  await expireSession(quote.checkoutSessionId);
  await prisma.quote.updateMany({
    where: { id: quote.id, checkoutSessionId: quote.checkoutSessionId },
    data: { checkoutSessionId: null },
  });
}

/**
 * The deposit arrived another way (Zelle, cash): the open session must stop
 * being payable before the project is created. Returns "paid" when the customer
 * has just paid it by card, so the admin does not record the deposit twice.
 * Throws when Stripe cannot say: a session that may be paid is not "closed".
 */
export async function closeQuoteCheckout(
  quote: Pick<Quote, "id" | "checkoutSessionId">
): Promise<"closed" | "paid"> {
  if (!quote.checkoutSessionId) return "closed";

  let session = await retrieveSessionOrThrow(quote.checkoutSessionId);
  if (session?.status === "open") {
    await expireSession(session.id);
    // Paid in the instant between reading it and expiring it?
    session = await retrieveSessionOrThrow(session.id);
  }
  if (session?.status === "complete") return "paid";
  if (session?.status === "open") throw new Error("The Checkout Session of the quote could not be closed");

  await prisma.quote.updateMany({
    where: { id: quote.id, checkoutSessionId: quote.checkoutSessionId },
    data: { checkoutSessionId: null },
  });
  return "closed";
}
