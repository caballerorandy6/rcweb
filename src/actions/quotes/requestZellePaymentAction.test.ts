import { beforeEach, describe, expect, it, vi } from "vitest";

const { quote, limit, sendAdminZelleRequestNotification } = vi.hoisted(() => ({
  quote: { findUnique: vi.fn(), update: vi.fn() },
  limit: vi.fn(),
  sendAdminZelleRequestNotification: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: { quote } }));
vi.mock("@/lib/rateLimit", () => ({ checkActionRateLimit: limit, rateLimiters: { api: {} } }));
vi.mock("@/lib/email/senders", () => ({ sendAdminZelleRequestNotification }));
vi.mock("@/lib/tax/stripeTax", () => ({ calculateOffStripeTax: vi.fn() }));
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));
vi.mock("resend", () => ({ Resend: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn().mockResolvedValue(new Headers()) }));
// The key itself stands for the message: the test reads which one was chosen
vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn().mockResolvedValue((key: string) => key),
  getLocale: vi.fn().mockResolvedValue("en"),
}));

import { requestZellePaymentAction } from "./requestZellePaymentAction";
import { ZELLE_PAYMENT, isZelleAvailable } from "@/lib/company";

const TOKEN = "6b1d2c3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const ADDRESS = { line1: "1 Main St", city: "Houston", state: "TX", postalCode: "77002", country: "US" };

beforeEach(() => vi.clearAllMocks());

describe("requestZellePaymentAction with Zelle switched off", () => {
  it("is the state the site ships in", () => {
    expect(ZELLE_PAYMENT.contact).toBeNull();
    expect(isZelleAvailable()).toBe(false);
  });

  it("refuses the request before reading or writing the quote", async () => {
    const result = await requestZellePaymentAction(TOKEN, ADDRESS);

    expect(result).toEqual({ success: false, error: "quote.zelleUnavailable" });
    expect(limit).not.toHaveBeenCalled();
    expect(quote.findUnique).not.toHaveBeenCalled();
    expect(quote.update).not.toHaveBeenCalled();
    expect(sendAdminZelleRequestNotification).not.toHaveBeenCalled();
  });
});
