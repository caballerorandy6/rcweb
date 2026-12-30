import { beforeEach, describe, expect, it, vi } from "vitest";

const { quote, payment, closeQuoteCheckout, uniqueProjectCode, createProjectFromDeposit, reportError } = vi.hoisted(() => ({
  quote: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), updateMany: vi.fn() },
  payment: { update: vi.fn() },
  closeQuoteCheckout: vi.fn(),
  uniqueProjectCode: vi.fn(),
  createProjectFromDeposit: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: { quote, payment } }));
vi.mock("@/lib/authGuard", () => ({ requireAdmin: vi.fn(async () => ({ authorized: true, userId: "admin" })) }));
vi.mock("@/lib/quote/quoteCheckout", () => ({ closeQuoteCheckout }));
vi.mock("@/lib/project/uniqueProjectCode", () => ({ uniqueProjectCode }));
vi.mock("@/lib/project/createProjectFromDeposit", () => ({ createProjectFromDeposit }));
vi.mock("@/lib/tax/recordChargeTax", () => ({ recordChargeTax: vi.fn(async () => ({ warning: "not recorded" })) }));
vi.mock("@/lib/reportError", () => ({ reportError }));
vi.mock("resend", () => ({ Resend: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

import { QuoteUnavailableError } from "@/lib/quote/acceptQuote";
import { createProjectFromQuoteAction } from "./createProjectFromQuoteAction";

const ID = "6b1d2c3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const input = { method: "zelle", paidOn: "2026-11-17", taxCents: 0 } as const;
const sent = (overrides = {}) => ({
  id: ID,
  status: "sent",
  projectId: null,
  acceptedAt: null,
  totalAmount: 200000,
  email: "ana@example.com",
  name: "Ana",
  locale: "en",
  planName: "Website",
  checkoutSessionId: "cs_1",
  billingAddress: { line1: "1 Main St", city: "Houston", state: "TX", postalCode: "77002", country: "US" },
  termsAcceptedAt: null,
  ...overrides,
});
const created = {
  project: { id: "p1", projectCode: "AB3K9Z", payments: [{ id: "d", kind: "deposit" }, { id: "f", kind: "final" }] },
  created: true,
  emailErrors: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  quote.findUnique.mockResolvedValue(sent());
  quote.findUniqueOrThrow.mockResolvedValue({ id: ID, checkoutSessionId: null });
  closeQuoteCheckout.mockReset().mockResolvedValue("closed");
  uniqueProjectCode.mockReset().mockResolvedValue("AB3K9Z");
  createProjectFromDeposit.mockReset().mockResolvedValue(created);
});

describe("createProjectFromQuoteAction", () => {
  it("creates the project only from the quote the admin is looking at", async () => {
    expect(await createProjectFromQuoteAction(ID, input)).toMatchObject({ success: true, data: { projectCode: "AB3K9Z" } });
    expect(createProjectFromDeposit.mock.calls[0][0]).toMatchObject({ quoteId: ID, quoteMustBeOpen: true });
  });

  it("creates nothing when the customer has just paid the deposit by card", async () => {
    closeQuoteCheckout.mockResolvedValue("paid");

    const result = await createProjectFromQuoteAction(ID, input);

    expect(result).toMatchObject({ success: false, error: expect.stringContaining("by card") });
    expect(createProjectFromDeposit).not.toHaveBeenCalled();
  });

  it("leaves the quote untouched when a step before the project fails, so it can be tried again", async () => {
    closeQuoteCheckout.mockRejectedValueOnce(new Error("Stripe is down"));
    expect((await createProjectFromQuoteAction(ID, input)).success).toBe(false);

    uniqueProjectCode.mockRejectedValueOnce(new Error("database down"));
    expect((await createProjectFromQuoteAction(ID, input)).success).toBe(false);

    // Nothing was reserved, so there is nothing to give back
    expect(quote.updateMany).not.toHaveBeenCalled();
    expect((await createProjectFromQuoteAction(ID, input)).success).toBe(true);
  });

  it("explains it when a card payment or another confirmation won", async () => {
    createProjectFromDeposit.mockRejectedValueOnce(new QuoteUnavailableError(ID, "p-other"));
    expect(await createProjectFromQuoteAction(ID, input)).toMatchObject({
      success: false,
      error: expect.stringContaining("already has a project"),
    });

    createProjectFromDeposit.mockRejectedValueOnce(new QuoteUnavailableError(ID, null));
    expect(await createProjectFromQuoteAction(ID, input)).toMatchObject({
      success: false,
      error: expect.stringContaining("has just changed"),
    });
  });

  it("keeps the project when the Checkout opened meanwhile cannot be closed", async () => {
    closeQuoteCheckout.mockResolvedValueOnce("closed").mockRejectedValueOnce(new Error("Stripe is down"));

    expect((await createProjectFromQuoteAction(ID, input)).success).toBe(true);
    expect(reportError).toHaveBeenCalledOnce();
  });

  it("sends a quote left halfway to its fix", async () => {
    quote.findUnique.mockResolvedValue(sent({ status: "accepted" }));

    expect(await createProjectFromQuoteAction(ID, input)).toMatchObject({
      success: false,
      error: expect.stringContaining("left halfway"),
    });
  });
});
