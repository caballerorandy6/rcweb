import type { Resend } from "resend";
import type Stripe from "stripe";
import * as Sentry from "@sentry/nextjs";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import stripe from "@/lib/stripe";
import { sendAdminPaymentIssueNotification } from "@/lib/email";
import type { PaymentIssueKind } from "@/lib/email";
import { chargeTotal } from "@/lib/project/charges";
import { applyLostDispute, applyRefund, toDisputeStatus } from "@/lib/project/refunds";
import { SITE_BASE_URL } from "@/lib/projectUrl";
import { ADMIN_ROUTES } from "@/config/adminRoutes";

/**
 * Refunds and disputes (chargebacks) on the two charges of a 50/50 project.
 * Stripe names the Charge and its PaymentIntent in these events, never the
 * Checkout Session, so the Payment row is found through
 * `stripePaymentIntentId` (filled since this code shipped) and, for older
 * rows, through the session that created that PaymentIntent.
 *
 * Every handler returns what the webhook answers to Stripe; it only throws
 * for a database error, so Stripe retries.
 */

export type PaymentIssueResult = {
  received: true;
  /** Why nothing was recorded; a 2xx with this is still the right answer to Stripe */
  warning?: string;
  /**
   * The charge belongs to one of our Checkout Sessions whose
   * `checkout.session.completed` has not been processed yet (Stripe does not
   * order events). The webhook answers non-2xx so Stripe retries later.
   */
  retry?: true;
  updated?: boolean;
  /** Nothing to record, but the admin was told: the charge is a maintenance plan payment */
  subscriptionNotified?: true;
  emailError?: string;
};

const NOT_YET_RECORDED: PaymentIssueResult = {
  received: true,
  retry: true,
  warning: "Project payment not recorded yet; retry",
};

const CHARGE_LABELS = { deposit: "Deposit (50%)", final: "Final payment (50%)" } as const;

const paymentInclude = {
  project: {
    select: { id: true, projectCode: true, name: true, email: true, planName: true, status: true },
  },
} as const;

type PaymentWithProject = NonNullable<
  Awaited<ReturnType<typeof findPaymentByPaymentIntent>>
>;

function findPaymentByPaymentIntent(paymentIntentId: string) {
  return prisma.payment.findUnique({
    where: { stripePaymentIntentId: paymentIntentId },
    include: paymentInclude,
  });
}

const MAX_WRITE_ATTEMPTS = 5;

/**
 * Applies what an event changes on a payment, computed from the row as it is.
 * Two events can work on the same row at once (two partial refunds, a refund
 * and a lost dispute), and the slower one must not write over the faster one
 * from figures it read before: the UPDATE only matches the row it was computed
 * from, and otherwise the row is read and computed again. Returns null when
 * the event brings nothing new.
 */
async function applyToPayment<Patch extends Prisma.PaymentUncheckedUpdateManyInput>(
  payment: PaymentWithProject,
  patchFor: (current: PaymentWithProject) => Patch | null
): Promise<Patch | null> {
  let current = payment;
  for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS; attempt++) {
    const patch = patchFor(current);
    if (!patch) return null;
    const { count } = await prisma.payment.updateMany({
      where: {
        id: current.id,
        status: current.status,
        refundedAmount: current.refundedAmount,
        disputeId: current.disputeId,
        disputeStatus: current.disputeStatus,
      },
      data: patch,
    });
    if (count === 1) return patch;
    current = await prisma.payment.findUniqueOrThrow({ where: { id: current.id }, include: paymentInclude });
  }
  // The webhook answers 500 and Stripe delivers the event again later
  throw new Error(`Payment ${payment.id} kept changing while an event was being recorded`);
}

function idOf(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}

export type ChargeLookup =
  | { kind: "found"; payment: PaymentWithProject }
  /** One of our project sessions, but its completed event has not been processed yet */
  | { kind: "pending" }
  /** Subscriptions, Payment Links, Dashboard charges… nothing to record */
  | { kind: "foreign" };

/**
 * A deposit of a quote that already has another project is a second payment: it
 * was never recorded (reportUnrecordedDeposit) and never will be, so its refund
 * has no row to wait for.
 */
async function isUnrecordedDeposit(metadata: Stripe.Metadata | null): Promise<boolean> {
  if (!metadata?.quoteId) return false;
  const quote = await prisma.quote.findUnique({
    where: { id: metadata.quoteId },
    select: { project: { select: { projectCode: true } } },
  });
  return Boolean(quote?.project && quote.project.projectCode !== metadata.projectCode);
}

/**
 * The Payment behind a Stripe charge. Rows created before the PaymentIntent
 * was stored are matched through their Checkout Session and backfilled.
 */
export async function findPaymentForCharge(paymentIntentId: string | null): Promise<ChargeLookup> {
  if (!paymentIntentId) return { kind: "foreign" };

  const byIntent = await findPaymentByPaymentIntent(paymentIntentId);
  if (byIntent) return { kind: "found", payment: byIntent };

  const sessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 });
  const session = sessions.data[0];
  if (!session) return { kind: "foreign" };

  const bySession = await prisma.payment.findUnique({
    where: { stripeSessionId: session.id },
    include: paymentInclude,
  });
  if (!bySession) {
    const paymentType = session.metadata?.paymentType;
    if (paymentType === "initial") {
      return (await isUnrecordedDeposit(session.metadata)) ? { kind: "foreign" } : { kind: "pending" };
    }
    if (paymentType !== "final") return { kind: "foreign" };

    // A final payment whose charge is settled by something else is a second
    // payment: it was never recorded (reportUnrecordedFinalPayment) and never
    // will be, so its refund has no row to wait for
    const projectId = session.metadata?.projectId;
    const final = projectId
      ? await prisma.payment.findUnique({
          where: { projectId_kind: { projectId, kind: "final" } },
          select: { status: true },
        })
      : null;
    return final?.status === "pending" ? { kind: "pending" } : { kind: "foreign" };
  }

  const payment = await prisma.payment.update({
    where: { id: bySession.id },
    data: { stripePaymentIntentId: paymentIntentId },
    include: paymentInclude,
  });
  return { kind: "found", payment };
}

function notFound(lookup: Exclude<ChargeLookup, { kind: "found" }>, what: string): PaymentIssueResult {
  return lookup.kind === "pending"
    ? NOT_YET_RECORDED
    : { received: true, warning: `${what} on a charge that is not a project payment` };
}

/**
 * A refund or a dispute of a monthly maintenance payment. Those charges have
 * no row here (Stripe keeps the invoices), so nothing is recorded, but the
 * admin must hear about it: a dispute has a deadline. Returns null when the
 * charge is not from a customer with a maintenance plan.
 */
async function reportSubscriptionChargeIssue(
  resend: Resend,
  kind: PaymentIssueKind,
  charge: { customerId: string | null; total: number },
  details: { amount: number; reason?: string; respondBy?: Date; stripeUrl: string }
): Promise<PaymentIssueResult | null> {
  if (!charge.customerId) return null;
  const subscription = await prisma.subscription.findFirst({
    where: { stripeCustomerId: charge.customerId },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, email: true, planName: true },
  });
  if (!subscription) return null;

  const result = await sendAdminPaymentIssueNotification(resend, {
    kind,
    subject: "subscription",
    customerName: subscription.name,
    customerEmail: subscription.email,
    planName: subscription.planName,
    chargeLabel: "Monthly payment",
    chargeTotal: charge.total,
    adminProjectUrl: `${SITE_BASE_URL}${ADMIN_ROUTES.subscriptions}/${subscription.id}`,
    ...details,
  });
  return {
    received: true,
    updated: false,
    subscriptionNotified: true,
    ...(!result.success && result.error && { emailError: result.error }),
  };
}

/** The charge a dispute is about: the event names it but does not carry its customer */
async function chargeOfDispute(dispute: Stripe.Dispute): Promise<{ customerId: string | null; total: number }> {
  const charge = typeof dispute.charge === "string" ? await stripe.charges.retrieve(dispute.charge) : dispute.charge;
  return { customerId: idOf(charge.customer), total: charge.amount };
}

async function notify(
  resend: Resend,
  payment: PaymentWithProject,
  kind: PaymentIssueKind,
  details: { amount: number; reason?: string; respondBy?: Date; stripeUrl: string }
): Promise<string | undefined> {
  const result = await sendAdminPaymentIssueNotification(resend, {
    kind,
    projectCode: payment.project.projectCode,
    customerName: payment.project.name,
    customerEmail: payment.project.email,
    planName: payment.project.planName,
    chargeLabel: CHARGE_LABELS[payment.kind],
    chargeTotal: chargeTotal(payment),
    adminProjectUrl: `${SITE_BASE_URL}${ADMIN_ROUTES.projects}/${payment.project.id}`,
    ...details,
  });
  return result.success ? undefined : result.error;
}

const paymentUrl = (paymentIntentId: string) => `https://dashboard.stripe.com/payments/${paymentIntentId}`;
const disputeUrl = (disputeId: string) => `https://dashboard.stripe.com/disputes/${disputeId}`;

type SettledCharge = {
  amount: number;
  taxAmount: number;
  stripeSessionId: string | null;
  method: string;
  status: string;
};

type UnrecordedPayment = {
  /** The project whose charge was already settled */
  project: { id: string; projectCode: string; name: string; email: string; planName: string };
  sessionId: string;
  /** Cents the customer paid in this session, tax included */
  amountPaid: number;
  paymentIntentId?: string;
};

/**
 * A Checkout Session for the final payment was paid, but the charge was
 * already settled: by another session, outside Stripe (Zelle, cash) or by a
 * payment since refunded. One open session per charge makes this rare
 * (openFinalPaymentCheckout), not impossible. The money is real and has no
 * row to live on, so nothing is recorded and the admin is told to refund it.
 */
export async function reportUnrecordedFinalPayment(
  resend: Resend,
  { final, ...details }: UnrecordedPayment & { final: SettledCharge }
): Promise<string | undefined> {
  return reportUnrecordedPayment(resend, "final", final, details);
}

/**
 * The deposit of a quote was paid by card when the quote already had its
 * project: the admin had recorded it as Zelle or cash at that moment, or the
 * customer paid from two sessions. Same outcome as a second final payment.
 */
export async function reportUnrecordedDeposit(
  resend: Resend,
  { deposit, ...details }: UnrecordedPayment & { deposit: SettledCharge }
): Promise<string | undefined> {
  return reportUnrecordedPayment(resend, "deposit", deposit, details);
}

async function reportUnrecordedPayment(
  resend: Resend,
  kind: keyof typeof CHARGE_LABELS,
  settled: SettledCharge,
  { project, sessionId, amountPaid, paymentIntentId }: UnrecordedPayment
): Promise<string | undefined> {
  const what = kind === "final" ? "Final payment" : "Deposit";
  Sentry.captureMessage(`${what} paid twice: second payment not recorded`, {
    level: "error",
    tags: { feature: "stripe-webhook" },
    extra: {
      projectId: project.id,
      projectCode: project.projectCode,
      sessionId,
      paymentIntentId,
      amountPaid,
      recordedSessionId: settled.stripeSessionId,
      recordedMethod: settled.method,
      recordedStatus: settled.status,
    },
  });

  const result = await sendAdminPaymentIssueNotification(resend, {
    kind: "duplicate_payment",
    projectCode: project.projectCode,
    customerName: project.name,
    customerEmail: project.email,
    planName: project.planName,
    chargeLabel: CHARGE_LABELS[kind],
    chargeTotal: chargeTotal(settled),
    amount: amountPaid,
    adminProjectUrl: `${SITE_BASE_URL}${ADMIN_ROUTES.projects}/${project.id}`,
    stripeUrl: paymentIntentId ? paymentUrl(paymentIntentId) : "https://dashboard.stripe.com/payments",
  });
  return result.success ? undefined : result.error;
}

/** `charge.refunded`: Stripe sends the cumulative amount, so this is idempotent */
export async function handleChargeRefunded(
  charge: Stripe.Charge,
  resend: Resend,
  now = new Date()
): Promise<PaymentIssueResult> {
  const paymentIntentId = idOf(charge.payment_intent);
  const lookup = await findPaymentForCharge(paymentIntentId);
  if (lookup.kind === "foreign") {
    const reported = await reportSubscriptionChargeIssue(
      resend,
      "refund",
      { customerId: idOf(charge.customer), total: charge.amount },
      {
        amount: charge.amount_refunded,
        stripeUrl: paymentIntentId ? paymentUrl(paymentIntentId) : "https://dashboard.stripe.com/payments",
      }
    );
    if (reported) return reported;
  }
  if (lookup.kind !== "found") return notFound(lookup, "Refund");
  const { payment } = lookup;

  const patch = await applyToPayment(payment, (current) =>
    applyRefund(current, { amountRefunded: charge.amount_refunded, refunded: charge.refunded }, now)
  );
  if (!patch) {
    return { received: true, updated: false };
  }

  const emailError = await notify(resend, payment, "refund", {
    amount: patch.refundedAmount,
    stripeUrl: paymentUrl(paymentIntentId as string),
  });
  return { received: true, updated: true, ...(emailError && { emailError }) };
}

/** `charge.dispute.created`: record it and get the admin to respond in time */
export async function handleDisputeCreated(
  dispute: Stripe.Dispute,
  resend: Resend
): Promise<PaymentIssueResult> {
  const lookup = await findPaymentForCharge(idOf(dispute.payment_intent));
  if (lookup.kind === "foreign") {
    const dueBy = dispute.evidence_details?.due_by;
    const reported = await reportSubscriptionChargeIssue(resend, "dispute_opened", await chargeOfDispute(dispute), {
      amount: dispute.amount,
      reason: dispute.reason,
      respondBy: dueBy ? new Date(dueBy * 1000) : undefined,
      stripeUrl: disputeUrl(dispute.id),
    });
    if (reported) return reported;
  }
  if (lookup.kind !== "found") return notFound(lookup, "Dispute");
  const { payment } = lookup;

  const status = toDisputeStatus(dispute.status);
  const patch = await applyToPayment(payment, (current) => {
    if (current.disputeId === dispute.id) {
      // Stripe does not order events: this one can arrive after the dispute was
      // closed, and its snapshot (still open) must not undo the outcome
      const alreadyClosed = current.disputeStatus === "won" || current.disputeStatus === "lost";
      if (alreadyClosed || current.disputeStatus === status) return null;
    }
    return { disputeId: dispute.id, disputeStatus: status };
  });
  if (!patch) return { received: true, updated: false };

  const dueBy = dispute.evidence_details?.due_by;
  const emailError = await notify(resend, payment, "dispute_opened", {
    amount: dispute.amount,
    reason: dispute.reason,
    respondBy: dueBy ? new Date(dueBy * 1000) : undefined,
    stripeUrl: disputeUrl(dispute.id),
  });
  return { received: true, updated: true, ...(emailError && { emailError }) };
}

/** `charge.dispute.closed`: won keeps the charge paid, lost counts as money returned */
export async function handleDisputeClosed(
  dispute: Stripe.Dispute,
  resend: Resend,
  now = new Date()
): Promise<PaymentIssueResult> {
  const lookup = await findPaymentForCharge(idOf(dispute.payment_intent));
  if (lookup.kind === "foreign") {
    const outcome = toDisputeStatus(dispute.status);
    const reported =
      outcome === "open"
        ? null
        : await reportSubscriptionChargeIssue(
            resend,
            outcome === "won" ? "dispute_won" : "dispute_lost",
            await chargeOfDispute(dispute),
            { amount: dispute.amount, reason: dispute.reason, stripeUrl: disputeUrl(dispute.id) }
          );
    if (reported) return reported;
  }
  if (lookup.kind !== "found") return notFound(lookup, "Dispute");
  const { payment } = lookup;

  const status = toDisputeStatus(dispute.status);
  if (status === "open") {
    // Stripe closes a dispute as won or lost; anything else is unexpected
    Sentry.captureMessage("Dispute closed with an open status", {
      level: "warning",
      extra: { disputeId: dispute.id, status: dispute.status },
    });
    return { received: true, warning: `Dispute closed with status ${dispute.status}` };
  }
  const patch = await applyToPayment(payment, (current) => {
    if (current.disputeId === dispute.id && current.disputeStatus === status) return null;
    const refund = status === "lost" ? applyLostDispute(current, dispute.amount, now) : null;
    return { disputeId: dispute.id, disputeStatus: status, ...refund };
  });
  if (!patch) return { received: true, updated: false };

  const emailError = await notify(resend, payment, status === "won" ? "dispute_won" : "dispute_lost", {
    amount: dispute.amount,
    reason: dispute.reason,
    stripeUrl: disputeUrl(dispute.id),
  });
  return { received: true, updated: true, ...(emailError && { emailError }) };
}
