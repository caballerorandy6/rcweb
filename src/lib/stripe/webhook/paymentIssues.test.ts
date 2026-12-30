import { afterEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const { prisma, sessionsList, chargesRetrieve, sendAdminPaymentIssueNotification, captureMessage } = vi.hoisted(() => ({
  prisma: {
    payment: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    quote: { findUnique: vi.fn() },
    subscription: { findFirst: vi.fn() },
  },
  sessionsList: vi.fn(),
  chargesRetrieve: vi.fn(),
  sendAdminPaymentIssueNotification: vi.fn(
    async (): Promise<{ success: boolean; error?: string }> => ({ success: true })
  ),
  captureMessage: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@/lib/stripe", () => ({
  default: { checkout: { sessions: { list: sessionsList } }, charges: { retrieve: chargesRetrieve } },
}));
vi.mock("@/lib/email", () => ({ sendAdminPaymentIssueNotification }));
vi.mock("@sentry/nextjs", () => ({ captureMessage }));
vi.mock("@/lib/projectUrl", () => ({ SITE_BASE_URL: "https://www.rcweb.dev" }));

import {
  handleChargeRefunded,
  handleDisputeClosed,
  handleDisputeCreated,
  reportUnrecordedDeposit,
  reportUnrecordedFinalPayment,
} from "./paymentIssues";

const resend = {} as never;
/** The write only matches the row the figures were computed from */
const unchanged = (fields: Record<string, unknown> = {}) => ({
  id: "pay-1",
  status: "paid",
  refundedAmount: 0,
  disputeId: null,
  disputeStatus: null,
  ...fields,
});
const openDispute = { disputeId: "dp_1", disputeStatus: "open" };
const now = new Date("2026-11-10T20:00:00Z");

const project = {
  id: "proj-1",
  projectCode: "AB3K9Z",
  name: "Ana",
  email: "ana@example.com",
  planName: "Website Redesign",
  status: "in_progress",
};

const payment = (overrides: Record<string, unknown> = {}) => ({
  id: "pay-1",
  kind: "deposit",
  amount: 100000,
  taxAmount: 6600,
  status: "paid",
  refundedAmount: 0,
  refundedAt: null,
  disputeLostAmount: 0,
  disputeId: null,
  disputeStatus: null,
  stripeSessionId: "cs_1",
  stripePaymentIntentId: "pi_1",
  project,
  ...overrides,
});

const charge = (overrides: Partial<Stripe.Charge> = {}) =>
  ({
    id: "ch_1",
    payment_intent: "pi_1",
    amount: 106600,
    amount_refunded: 106600,
    refunded: true,
    ...overrides,
  }) as Stripe.Charge;

const dispute = (overrides: Partial<Stripe.Dispute> = {}) =>
  ({
    id: "dp_1",
    payment_intent: "pi_1",
    amount: 106600,
    reason: "fraudulent",
    status: "needs_response",
    evidence_details: { due_by: 1794268800, has_evidence: false, past_due: false, submission_count: 0 },
    ...overrides,
  }) as Stripe.Dispute;

afterEach(() => vi.clearAllMocks());

describe("handleChargeRefunded", () => {
  it("marks the payment refunded and emails the admin", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(payment());

    const result = await handleChargeRefunded(charge(), resend, now);

    expect(result).toEqual({ received: true, updated: true });
    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: unchanged(),
      data: { status: "refunded", refundedAmount: 106600, refundedAt: now },
    });
    expect(sendAdminPaymentIssueNotification).toHaveBeenCalledWith(
      resend,
      expect.objectContaining({
        kind: "refund",
        projectCode: "AB3K9Z",
        chargeLabel: "Deposit (50%)",
        chargeTotal: 106600,
        amount: 106600,
        adminProjectUrl: "https://www.rcweb.dev/projects/proj-1",
        stripeUrl: "https://dashboard.stripe.com/payments/pi_1",
      })
    );
  });

  it("records a partial refund without changing the status", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(payment());

    await handleChargeRefunded(charge({ amount_refunded: 20000, refunded: false }), resend, now);

    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: unchanged(),
      data: { status: "paid", refundedAmount: 20000, refundedAt: now },
    });
  });

  it("does nothing on a retry that brings nothing new", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(payment({ refundedAmount: 20000, refundedAt: now }));

    const result = await handleChargeRefunded(charge({ amount_refunded: 20000, refunded: false }), resend, now);

    expect(result).toEqual({ received: true, updated: false });
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(sendAdminPaymentIssueNotification).not.toHaveBeenCalled();
  });

  it("finds an older payment through its Checkout Session and backfills the PaymentIntent", async () => {
    prisma.payment.findUnique
      .mockResolvedValueOnce(null) // by payment intent
      .mockResolvedValueOnce(payment({ stripePaymentIntentId: null })); // by session
    sessionsList.mockResolvedValueOnce({ data: [{ id: "cs_1" }] });
    prisma.payment.update.mockResolvedValueOnce(payment()); // backfill returns the row

    const result = await handleChargeRefunded(charge(), resend, now);

    expect(sessionsList).toHaveBeenCalledWith({ payment_intent: "pi_1", limit: 1 });
    expect(prisma.payment.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: "pay-1" },
      data: { stripePaymentIntentId: "pi_1" },
      include: expect.anything(),
    });
    expect(prisma.payment.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: unchanged(),
      data: { status: "refunded", refundedAmount: 106600, refundedAt: now },
    });
    expect(result).toEqual({ received: true, updated: true });
  });

  it("acknowledges a refund on a charge that is not a project payment (subscriptions, dashboard)", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(null);
    sessionsList.mockResolvedValueOnce({ data: [] });

    const result = await handleChargeRefunded(charge(), resend, now);

    expect(result).toEqual({ received: true, warning: "Refund on a charge that is not a project payment" });
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
  });

  it("asks Stripe to retry when our own session has not been processed yet (events are unordered)", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    sessionsList.mockResolvedValueOnce({ data: [{ id: "cs_1", metadata: { paymentType: "initial" } }] });

    const result = await handleChargeRefunded(charge(), resend, now);

    expect(result.retry).toBe(true);
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(sendAdminPaymentIssueNotification).not.toHaveBeenCalled();
  });

  it("asks Stripe to retry a final payment whose session has not been processed yet", async () => {
    prisma.payment.findUnique
      .mockResolvedValueOnce(null) // by payment intent
      .mockResolvedValueOnce(null) // by session
      .mockResolvedValueOnce({ status: "pending" }); // the project's final charge
    sessionsList.mockResolvedValueOnce({
      data: [{ id: "cs_f", metadata: { paymentType: "final", projectId: "proj-1" } }],
    });

    const result = await handleChargeRefunded(charge(), resend, now);

    expect(result.retry).toBe(true);
    expect(prisma.payment.findUnique).toHaveBeenLastCalledWith({
      where: { projectId_kind: { projectId: "proj-1", kind: "final" } },
      select: { status: true },
    });
  });

  it("acknowledges the refund of a second final payment, which was never recorded", async () => {
    prisma.payment.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ status: "paid" }); // settled by another session or by Zelle
    sessionsList.mockResolvedValueOnce({
      data: [{ id: "cs_dup", metadata: { paymentType: "final", projectId: "proj-1" } }],
    });

    const result = await handleChargeRefunded(charge(), resend, now);

    expect(result.retry).toBeUndefined();
    expect(result.warning).toMatch(/not a project payment/);
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
  });

  it("treats a subscription session without a payment row as foreign, not pending", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    sessionsList.mockResolvedValueOnce({ data: [{ id: "cs_sub", metadata: { paymentType: "subscription" } }] });

    const result = await handleChargeRefunded(charge(), resend, now);

    expect(result.retry).toBeUndefined();
    expect(result.warning).toMatch(/not a project payment/);
  });

  it("acknowledges a charge without a PaymentIntent without calling Stripe", async () => {
    const result = await handleChargeRefunded(charge({ payment_intent: null }), resend, now);

    expect(result.warning).toBeDefined();
    expect(sessionsList).not.toHaveBeenCalled();
  });

  it("reports an email failure without failing the event", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(payment());
    sendAdminPaymentIssueNotification.mockResolvedValueOnce({ success: false, error: "quota" });

    const result = await handleChargeRefunded(charge(), resend, now);

    expect(result).toEqual({ received: true, updated: true, emailError: "quota" });
  });
});

describe("two events at once on the same payment", () => {
  // One row behind the mocks: the condition of each UPDATE is checked against it
  function sharedRow(overrides: Record<string, unknown> = {}) {
    const row: Record<string, unknown> = payment(overrides);
    prisma.payment.findUnique.mockImplementation(async () => ({ ...row }));
    prisma.payment.findUniqueOrThrow.mockImplementation(async () => ({ ...row }));
    prisma.payment.updateMany.mockImplementation((async ({ where, data }: Record<string, Record<string, unknown>>) => {
      if (Object.entries(where).some(([key, value]) => row[key] !== value)) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    }) as never);
    return row;
  }

  afterEach(() => {
    prisma.payment.findUnique.mockReset();
    prisma.payment.updateMany.mockReset().mockResolvedValue({ count: 1 });
  });

  it("keeps a partial refund and a partial lost dispute that land together", async () => {
    const row = sharedRow();

    await Promise.all([
      handleChargeRefunded(charge({ amount_refunded: 20000, refunded: false }), resend, now),
      handleDisputeClosed(dispute({ amount: 30000, status: "lost" }), resend, now),
    ]);

    expect(row).toMatchObject({ refundedAmount: 50000, disputeStatus: "lost", status: "paid" });
  });

  it("keeps the larger of two partial refunds, whichever is written last", async () => {
    const row = sharedRow();

    await Promise.all([
      handleChargeRefunded(charge({ amount_refunded: 50000, refunded: false }), resend, now),
      handleChargeRefunded(charge({ amount_refunded: 20000, refunded: false }), resend, now),
    ]);

    expect(row).toMatchObject({ refundedAmount: 50000, status: "paid" });
  });

  it("counts a lost dispute once when its event is delivered twice at the same time", async () => {
    const row = sharedRow(openDispute);
    const lost = () => handleDisputeClosed(dispute({ amount: 30000, status: "lost" }), resend, now);

    await Promise.all([lost(), lost()]);

    expect(row).toMatchObject({ refundedAmount: 30000, disputeLostAmount: 30000 });
    expect(sendAdminPaymentIssueNotification).toHaveBeenCalledOnce();
  });

  it("does not reopen a dispute that is closed while its opening is being recorded", async () => {
    const row = sharedRow();

    await Promise.all([
      handleDisputeClosed(dispute({ status: "won" }), resend, now),
      handleDisputeCreated(dispute(), resend),
    ]);

    expect(row).toMatchObject({ disputeStatus: "won" });
  });

  it("fails, so Stripe delivers it again, when the row never stops changing", async () => {
    sharedRow();
    prisma.payment.updateMany.mockResolvedValue({ count: 0 });

    await expect(handleChargeRefunded(charge(), resend, now)).rejects.toThrow(/kept changing/);
    expect(sendAdminPaymentIssueNotification).not.toHaveBeenCalled();
  });
});

describe("a deposit paid by card when the quote already had its project", () => {
  const depositSession = {
    data: [{ id: "cs_dup", metadata: { paymentType: "initial", projectCode: "SECOND", quoteId: "q-1" } }],
  };

  it("acknowledges its refund: there is no row to wait for", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    sessionsList.mockResolvedValueOnce(depositSession);
    prisma.quote.findUnique.mockResolvedValueOnce({ project: { projectCode: "AB3K9Z" } });

    const result = await handleChargeRefunded(charge(), resend, now);

    expect(result.retry).toBeUndefined();
    expect(result.warning).toMatch(/not a project payment/);
  });

  it("still waits when the quote has no project yet", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    sessionsList.mockResolvedValueOnce(depositSession);
    prisma.quote.findUnique.mockResolvedValueOnce({ project: null });

    expect((await handleChargeRefunded(charge(), resend, now)).retry).toBe(true);
  });

  it("tells the admin to refund it", async () => {
    const emailError = await reportUnrecordedDeposit(resend, {
      project,
      deposit: { amount: 100000, taxAmount: 6600, stripeSessionId: null, method: "zelle", status: "paid" },
      sessionId: "cs_dup",
      amountPaid: 106600,
      paymentIntentId: "pi_dup",
    });

    expect(emailError).toBeUndefined();
    expect(captureMessage).toHaveBeenCalledWith(
      "Deposit paid twice: second payment not recorded",
      expect.objectContaining({ level: "error" })
    );
    expect(sendAdminPaymentIssueNotification).toHaveBeenCalledWith(
      resend,
      expect.objectContaining({
        kind: "duplicate_payment",
        projectCode: "AB3K9Z",
        chargeLabel: "Deposit (50%)",
        stripeUrl: "https://dashboard.stripe.com/payments/pi_dup",
      })
    );
  });
});

describe("handleDisputeCreated", () => {
  it("stores the open dispute and emails the admin with the deadline", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(payment());

    const result = await handleDisputeCreated(dispute(), resend);

    expect(result).toEqual({ received: true, updated: true });
    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: unchanged(),
      data: { disputeId: "dp_1", disputeStatus: "open" },
    });
    expect(sendAdminPaymentIssueNotification).toHaveBeenCalledWith(
      resend,
      expect.objectContaining({
        kind: "dispute_opened",
        amount: 106600,
        reason: "fraudulent",
        respondBy: new Date(1794268800 * 1000),
        stripeUrl: "https://dashboard.stripe.com/disputes/dp_1",
      })
    );
  });

  it("asks for a retry when the dispute arrives before the session was processed", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    sessionsList.mockResolvedValueOnce({ data: [{ id: "cs_1", metadata: { paymentType: "initial" } }] });

    const result = await handleDisputeCreated(dispute(), resend);

    expect(result.retry).toBe(true);
  });

  it("is idempotent for the same dispute", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(payment({ disputeId: "dp_1", disputeStatus: "open" }));

    const result = await handleDisputeCreated(dispute(), resend);

    expect(result).toEqual({ received: true, updated: false });
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
  });

  it("ignores the created event when it arrives after the dispute was closed (events are unordered)", async () => {
    for (const disputeStatus of ["won", "lost"]) {
      prisma.payment.findUnique.mockResolvedValueOnce(payment({ disputeId: "dp_1", disputeStatus }));

      const result = await handleDisputeCreated(dispute(), resend);

      expect(result).toEqual({ received: true, updated: false });
    }
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(sendAdminPaymentIssueNotification).not.toHaveBeenCalled();
  });
});

describe("handleDisputeClosed", () => {
  it("keeps the charge paid when the dispute is won", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(payment({ disputeId: "dp_1", disputeStatus: "open" }));

    const result = await handleDisputeClosed(dispute({ status: "won" }), resend, now);

    expect(result).toEqual({ received: true, updated: true });
    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: unchanged(openDispute),
      data: { disputeId: "dp_1", disputeStatus: "won" },
    });
    expect(sendAdminPaymentIssueNotification).toHaveBeenCalledWith(
      resend,
      expect.objectContaining({ kind: "dispute_won" })
    );
  });

  it("counts a lost dispute as a refund", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(payment({ disputeId: "dp_1", disputeStatus: "open" }));

    await handleDisputeClosed(dispute({ status: "lost" }), resend, now);

    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: unchanged(openDispute),
      data: {
        disputeId: "dp_1",
        disputeStatus: "lost",
        status: "refunded",
        refundedAmount: 106600,
        refundedAt: now,
        disputeLostAmount: 106600,
      },
    });
    expect(sendAdminPaymentIssueNotification).toHaveBeenCalledWith(
      resend,
      expect.objectContaining({ kind: "dispute_lost", amount: 106600 })
    );
  });

  it("treats an inquiry closed without a chargeback as won", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(payment({ disputeId: "dp_1", disputeStatus: "open" }));

    await handleDisputeClosed(dispute({ status: "warning_closed" }), resend, now);

    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: unchanged(openDispute),
      data: { disputeId: "dp_1", disputeStatus: "won" },
    });
  });

  it("flags a closed event whose status is still open instead of guessing", async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(payment());

    const result = await handleDisputeClosed(dispute({ status: "under_review" }), resend, now);

    expect(result.warning).toMatch(/under_review/);
    expect(captureMessage).toHaveBeenCalled();
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
  });
});

describe("maintenance plan payments", () => {
  const plan = { id: "sub-row-1", name: "Ana", email: "ana@example.com", planName: "Monthly Maintenance" };
  const planCharge = { id: "ch_sub", customer: "cus_plan", amount: 21650 };

  // Not a project payment: no row by PaymentIntent and no Checkout Session behind it
  function foreignCharge() {
    prisma.payment.findUnique.mockResolvedValueOnce(null);
    sessionsList.mockResolvedValueOnce({ data: [] });
  }

  it("tells the admin about a refund of a monthly payment without recording anything", async () => {
    foreignCharge();
    prisma.subscription.findFirst.mockResolvedValueOnce(plan);

    const result = await handleChargeRefunded(
      charge({ customer: "cus_plan", amount: 21650, amount_refunded: 21650 }),
      resend,
      now
    );

    expect(result).toEqual({ received: true, updated: false, subscriptionNotified: true });
    expect(prisma.subscription.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { stripeCustomerId: "cus_plan" } })
    );
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(sendAdminPaymentIssueNotification).toHaveBeenCalledWith(resend, {
      kind: "refund",
      subject: "subscription",
      customerName: "Ana",
      customerEmail: "ana@example.com",
      planName: "Monthly Maintenance",
      chargeLabel: "Monthly payment",
      chargeTotal: 21650,
      amount: 21650,
      adminProjectUrl: "https://www.rcweb.dev/subscriptions/sub-row-1",
      stripeUrl: "https://dashboard.stripe.com/payments/pi_1",
    });
  });

  it("tells the admin about a dispute of a monthly payment, with the deadline", async () => {
    foreignCharge();
    chargesRetrieve.mockResolvedValueOnce(planCharge);
    prisma.subscription.findFirst.mockResolvedValueOnce(plan);

    const result = await handleDisputeCreated(dispute({ charge: "ch_sub", amount: 21650 }), resend);

    expect(result).toEqual({ received: true, updated: false, subscriptionNotified: true });
    expect(chargesRetrieve).toHaveBeenCalledWith("ch_sub");
    expect(sendAdminPaymentIssueNotification.mock.calls[0]).toMatchObject([
      resend,
      {
        kind: "dispute_opened",
        subject: "subscription",
        chargeTotal: 21650,
        amount: 21650,
        reason: "fraudulent",
        respondBy: new Date(1794268800 * 1000),
        stripeUrl: "https://dashboard.stripe.com/disputes/dp_1",
      },
    ]);
  });

  it.each([
    ["won", "dispute_won"],
    ["lost", "dispute_lost"],
  ] as const)("tells the admin when a dispute of a monthly payment is %s", async (status, kind) => {
    foreignCharge();
    chargesRetrieve.mockResolvedValueOnce(planCharge);
    prisma.subscription.findFirst.mockResolvedValueOnce(plan);

    const result = await handleDisputeClosed(dispute({ charge: "ch_sub", status }), resend, now);

    expect(result).toMatchObject({ subscriptionNotified: true });
    expect(sendAdminPaymentIssueNotification).toHaveBeenCalledWith(
      resend,
      expect.objectContaining({ kind, subject: "subscription" })
    );
  });

  it("stays a warning when the customer of the charge has no maintenance plan", async () => {
    foreignCharge();
    prisma.subscription.findFirst.mockResolvedValueOnce(null);

    const result = await handleChargeRefunded(charge({ customer: "cus_other" }), resend, now);

    expect(result).toEqual({ received: true, warning: "Refund on a charge that is not a project payment" });
    expect(sendAdminPaymentIssueNotification).not.toHaveBeenCalled();
  });

  it("carries an email that could not be sent in the answer", async () => {
    foreignCharge();
    prisma.subscription.findFirst.mockResolvedValueOnce(plan);
    sendAdminPaymentIssueNotification.mockResolvedValueOnce({ success: false, error: "quota" });

    const result = await handleChargeRefunded(charge({ customer: "cus_plan" }), resend, now);

    expect(result).toMatchObject({ subscriptionNotified: true, emailError: "quota" });
  });
});

describe("reportUnrecordedFinalPayment", () => {
  it("tells the admin to refund the second payment and leaves the charge alone", async () => {
    const emailError = await reportUnrecordedFinalPayment(resend, {
      project,
      final: { amount: 100000, taxAmount: 6600, stripeSessionId: "cs_first", method: "stripe", status: "paid" },
      sessionId: "cs_second",
      amountPaid: 106600,
      paymentIntentId: "pi_second",
    });

    expect(emailError).toBeUndefined();
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(captureMessage).toHaveBeenCalledWith(
      "Final payment paid twice: second payment not recorded",
      expect.objectContaining({ level: "error" })
    );
    expect(sendAdminPaymentIssueNotification).toHaveBeenCalledWith(
      resend,
      expect.objectContaining({
        kind: "duplicate_payment",
        projectCode: "AB3K9Z",
        chargeLabel: "Final payment (50%)",
        chargeTotal: 106600,
        amount: 106600,
        stripeUrl: "https://dashboard.stripe.com/payments/pi_second",
      })
    );
  });

  it("returns the email error so the webhook can report it", async () => {
    sendAdminPaymentIssueNotification.mockResolvedValueOnce({ success: false, error: "quota" });

    const emailError = await reportUnrecordedFinalPayment(resend, {
      project,
      final: { amount: 100000, taxAmount: 0, stripeSessionId: null, method: "zelle", status: "paid" },
      sessionId: "cs_second",
      amountPaid: 100000,
    });

    expect(emailError).toBe("quota");
  });
});
