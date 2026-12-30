import { beforeEach, describe, expect, it, vi } from "vitest";

const { manualRefund, createReversal } = vi.hoisted(() => ({
  manualRefund: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
  createReversal: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: { manualRefund } }));
vi.mock("@/lib/stripe", () => ({ default: { tax: { transactions: { createReversal } } } }));
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));

import { reverseRefundTax } from "./reverseRefundTax";

const refund = (amount: number, payment = {}, own = {}) => ({
  id: "r1",
  amount,
  stripeTaxReversalId: null,
  payment: {
    kind: "deposit",
    amount: 100000,
    taxAmount: 6600,
    stripeTaxTransactionId: "tax_1",
    project: { projectCode: "AB3K9Z" },
    manualRefunds: [{ id: "r1" }],
    ...payment,
  },
  ...own,
});

beforeEach(() => {
  vi.resetAllMocks();
  createReversal.mockResolvedValue({ id: "tax_rev_1" });
});

describe("reverseRefundTax", () => {
  it("reverses the whole sale when a single refund returned everything", async () => {
    manualRefund.findUniqueOrThrow.mockResolvedValue(refund(106600));

    expect(await reverseRefundTax("r1")).toBeNull();
    expect(createReversal).toHaveBeenCalledWith(
      { original_transaction: "tax_1", reference: expect.stringMatching(/-refund-r1$/), mode: "full" },
      { idempotencyKey: expect.stringContaining("refund-r1") }
    );
    expect(manualRefund.update).toHaveBeenCalledWith({
      where: { id: "r1" },
      data: { stripeTaxReversalId: "tax_rev_1" },
    });
  });

  it("reverses only the amount of a partial refund, and of the last of several", async () => {
    manualRefund.findUniqueOrThrow.mockResolvedValue(refund(40000));
    await reverseRefundTax("r1");
    manualRefund.findUniqueOrThrow.mockResolvedValue(refund(66600, { manualRefunds: [{ id: "r0" }, { id: "r1" }] }));
    await reverseRefundTax("r1");

    expect(createReversal.mock.calls.map(([params]) => [params.mode, params.flat_amount])).toEqual([
      ["partial", -40000],
      ["partial", -66600],
    ]);
  });

  it("tells the admin when the sale was never in Stripe Tax, only if it had tax", async () => {
    manualRefund.findUniqueOrThrow.mockResolvedValue(refund(40000, { stripeTaxTransactionId: null }));
    expect(await reverseRefundTax("r1")).toMatch(/not in Stripe Tax/);

    manualRefund.findUniqueOrThrow.mockResolvedValue(refund(40000, { stripeTaxTransactionId: null, taxAmount: 0 }));
    expect(await reverseRefundTax("r1")).toBeNull();
    expect(createReversal).not.toHaveBeenCalled();
  });

  it("tells the admin when Stripe Tax refuses, and leaves it pending", async () => {
    manualRefund.findUniqueOrThrow.mockResolvedValue(refund(40000));
    createReversal.mockRejectedValue(new Error("Stripe is down"));

    expect(await reverseRefundTax("r1")).toMatch(/still counts the tax.*Stripe is down/);
    expect(manualRefund.update).not.toHaveBeenCalled();
  });

  it("does not reverse the same refund twice", async () => {
    manualRefund.findUniqueOrThrow.mockResolvedValue(refund(40000, {}, { stripeTaxReversalId: "tax_rev_0" }));

    expect(await reverseRefundTax("r1")).toBeNull();
    expect(createReversal).not.toHaveBeenCalled();
  });
});
