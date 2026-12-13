import { beforeEach, describe, expect, it, vi } from "vitest";

const { quote, expireQuoteCheckout } = vi.hoisted(() => ({
  quote: { findUnique: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
  expireQuoteCheckout: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: { quote } }));
vi.mock("@/lib/authGuard", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ authorized: true, userId: "admin" }),
}));
vi.mock("@/lib/quote/quoteCheckout", () => ({ expireQuoteCheckout }));
vi.mock("@/lib/quote/toAdminQuote", () => ({ toAdminQuote: (q: unknown) => q }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { cancelQuoteAction } from "./cancelQuoteAction";

const ID = "6b1d2c3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";

beforeEach(() => vi.clearAllMocks());

describe("cancelQuoteAction", () => {
  it("cancels only while the quote is still open and has no project", async () => {
    quote.findUnique.mockResolvedValue({ status: "sent" });
    quote.updateMany.mockResolvedValue({ count: 1 });
    quote.findUniqueOrThrow.mockResolvedValue({ id: ID, status: "cancelled" });

    const result = await cancelQuoteAction(ID);

    expect(result.success).toBe(true);
    expect(quote.updateMany).toHaveBeenCalledWith({
      where: { id: ID, status: { in: ["draft", "sent"] }, projectId: null },
      data: { status: "cancelled" },
    });
    expect(expireQuoteCheckout).toHaveBeenCalled();
  });

  it("loses to a deposit recorded at the same moment", async () => {
    quote.findUnique.mockResolvedValue({ status: "sent" });
    quote.updateMany.mockResolvedValue({ count: 0 });

    const result = await cancelQuoteAction(ID);

    expect(result.success).toBe(false);
    expect(expireQuoteCheckout).not.toHaveBeenCalled();
  });
});
