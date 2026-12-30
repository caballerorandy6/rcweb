import { describe, expect, it } from "vitest";
import { INVOICE_SENDING_MS, toInvoiceEmailInfo } from "./emailState";

const now = new Date("2026-12-30T18:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const row = (overrides = {}) => ({ emailStatus: null, emailStatusAt: null, emailError: null, emailedAt: null, ...overrides });
const stateOf = (overrides = {}) => toInvoiceEmailInfo(row(overrides), now).state;

describe("toInvoiceEmailInfo", () => {
  it("does not take an invoice older than this record for a failed one", () => {
    expect(stateOf()).toBe("unknown");
  });

  it("tells one being sent from one whose sending was interrupted", () => {
    expect(stateOf({ emailStatus: "pending", emailStatusAt: ago(1000) })).toBe("sending");
    expect(stateOf({ emailStatus: "pending", emailStatusAt: ago(INVOICE_SENDING_MS) })).toBe("undelivered");
  });

  it("shows why it failed", () => {
    expect(toInvoiceEmailInfo(row({ emailStatus: "failed", emailStatusAt: ago(1000), emailError: "Invalid address" }), now)).toEqual({
      state: "undelivered",
      statusAt: ago(1000).toISOString(),
      emailedAt: null,
      error: "Invalid address",
    });
  });

  it("does not raise the alarm for a failed resend of an invoice the customer has", () => {
    expect(stateOf({ emailStatus: "failed", emailStatusAt: ago(1000), emailedAt: ago(9999) })).toBe("resend_failed");
    expect(stateOf({ emailStatus: "sent", emailStatusAt: ago(1000), emailedAt: ago(1000) })).toBe("sent");
  });
});
