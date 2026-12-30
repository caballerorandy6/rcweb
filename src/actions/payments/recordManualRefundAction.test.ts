import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, manualRefund, reverseRefundTax } = vi.hoisted(() => ({
  db: { findUnique: vi.fn(), updateMany: vi.fn() },
  manualRefund: { create: vi.fn() },
  reverseRefundTax: vi.fn(),
}));

vi.mock("@/lib/prisma", () => {
  const tx = { payment: db, manualRefund };
  return { prisma: { ...tx, $transaction: (work: (t: typeof tx) => unknown) => work(tx) } };
});
vi.mock("@/lib/authGuard", () => ({ requireAdmin: vi.fn(async () => ({ authorized: true, userId: "admin" })) }));
vi.mock("@/lib/tax/reverseRefundTax", () => ({ reverseRefundTax }));
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));

import { requireAdmin } from "@/lib/authGuard";
import { recordManualRefundAction } from "./recordManualRefundAction";

const ID = "6b1d2c3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const input = { amountCents: 40000, refundedOn: "2026-12-01", seenRefundedCents: 0, confirmed: true } as const;

let row: Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  row = {
    id: ID,
    status: "paid",
    method: "zelle",
    amount: 100000,
    taxAmount: 6600,
    refundedAmount: 0,
    refundedAt: null,
    disputeLostAmount: 0,
    paidAt: new Date("2026-11-17T12:00:00Z"),
    stripeSessionId: null,
    stripePaymentIntentId: null,
  };
  db.findUnique.mockImplementation(async () => ({ ...row }));
  // One row behind the mocks: the condition of each UPDATE is checked against it
  db.updateMany.mockImplementation(async ({ where, data }) => {
    if (row.status !== where.status || row.refundedAmount !== where.refundedAmount) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  });
  manualRefund.create.mockResolvedValue({ id: "refund-1" });
  reverseRefundTax.mockResolvedValue(null);
});

describe("recordManualRefundAction", () => {
  it("records a partial refund: the charge stays paid, like a partial refund in Stripe", async () => {
    expect(await recordManualRefundAction(ID, input)).toEqual({
      success: true,
      data: { refundedInFull: false, taxWarning: null },
    });
    const refundedOn = new Date("2026-12-01T12:00:00Z");
    expect(row).toMatchObject({ status: "paid", refundedAmount: 40000, refundedAt: refundedOn });
    expect(manualRefund.create).toHaveBeenCalledWith({ data: { paymentId: ID, amount: 40000, refundedOn } });
    expect(reverseRefundTax).toHaveBeenCalledWith("refund-1");
  });

  it("marks the charge refunded once everything went back, tax included", async () => {
    await recordManualRefundAction(ID, input);
    const result = await recordManualRefundAction(ID, { ...input, amountCents: 66600, seenRefundedCents: 40000 });

    expect(result).toMatchObject({ success: true, data: { refundedInFull: true } });
    expect(row).toMatchObject({ status: "refunded", refundedAmount: 106600 });
  });

  it("records one of two refunds sent at the same time", async () => {
    const results = await Promise.all([
      recordManualRefundAction(ID, { ...input, amountCents: 60000 }),
      recordManualRefundAction(ID, { ...input, amountCents: 60000 }),
    ]);

    expect(results.filter((r) => r.success)).toHaveLength(1);
    expect(row.refundedAmount).toBe(60000);
    expect(manualRefund.create).toHaveBeenCalledOnce();
  });

  it("does not record it again from a page loaded before the last refund", async () => {
    await recordManualRefundAction(ID, input);

    expect((await recordManualRefundAction(ID, input)).success).toBe(false);
    expect(row.refundedAmount).toBe(40000);
  });

  it("refuses charges paid through Stripe", async () => {
    for (const stripe of [{ method: "stripe" }, { stripeSessionId: "cs_1" }, { stripePaymentIntentId: "pi_1" }]) {
      Object.assign(row, { method: "zelle", stripeSessionId: null, stripePaymentIntentId: null }, stripe);
      expect(await recordManualRefundAction(ID, input)).toMatchObject({
        success: false,
        error: expect.stringContaining("Stripe dashboard"),
      });
    }
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it("refuses more than what was collected, and charges that are not paid", async () => {
    expect(await recordManualRefundAction(ID, { ...input, amountCents: 106601 })).toMatchObject({
      success: false,
      error: expect.stringContaining("$1,066.00"),
    });
    row.status = "pending";
    expect((await recordManualRefundAction(ID, input)).success).toBe(false);
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it("refuses dates before the payment or in the future, bad amounts and a missing confirmation", async () => {
    const wrong = [
      { refundedOn: "2026-11-16" },
      { refundedOn: "2999-01-01" },
      { amountCents: 0 },
      { amountCents: -100 },
      { amountCents: 10.5 },
      { confirmed: false },
    ];
    for (const change of wrong) {
      expect((await recordManualRefundAction(ID, { ...input, ...change } as never)).success).toBe(false);
    }
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it("is recorded even when its tax could not be reversed, and says so", async () => {
    reverseRefundTax.mockResolvedValue("Stripe Tax still counts it");

    expect(await recordManualRefundAction(ID, input)).toMatchObject({
      success: true,
      data: { taxWarning: "Stripe Tax still counts it" },
    });
  });

  it("is only for the admin", async () => {
    vi.mocked(requireAdmin).mockResolvedValueOnce({ authorized: false, error: "Unauthorized" } as never);

    expect(await recordManualRefundAction(ID, input)).toEqual({ success: false, error: "Unauthorized" });
    expect(db.findUnique).not.toHaveBeenCalled();
  });
});
