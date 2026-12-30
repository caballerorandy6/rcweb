import { describe, expect, it } from "vitest";
import {
  BOUNCE_RATE_LIMIT,
  NO_DELIVERY,
  bounceRate,
  countDelivery,
  deliveryStatusFor,
  deliveryTotal,
  formatRate,
  isOverBounceLimit,
} from "./deliveryRules";

describe("deliveryStatusFor", () => {
  it("records what is final", () => {
    expect(deliveryStatusFor("delivered")).toBe("delivered");
    expect(deliveryStatusFor("opened")).toBe("delivered");
    expect(deliveryStatusFor("clicked")).toBe("delivered");
    expect(deliveryStatusFor("bounced")).toBe("bounced");
    expect(deliveryStatusFor("complained")).toBe("complained");
    expect(deliveryStatusFor("suppressed")).toBe("suppressed");
  });

  it("leaves a delay or an email still on its way as it is", () => {
    for (const event of ["delivery_delayed", "sent", "queued", "scheduled", "failed", "canceled", ""]) {
      expect(deliveryStatusFor(event)).toBeNull();
    }
  });
});

describe("countDelivery", () => {
  it("adds up a batch and leaves out what Resend never accepted", () => {
    const counts = countDelivery([
      { status: "sent", count: 3 },
      { status: "pending", count: 1 },
      { status: "delivered", count: 70 },
      { status: "bounced", count: 8 },
      { status: "complained", count: 1 },
      { status: "suppressed", count: 1 },
      { status: "failed", count: 5 },
    ]);
    expect(counts).toEqual({ awaiting: 4, delivered: 70, bounced: 8, complained: 1, suppressed: 1 });
    expect(deliveryTotal(counts)).toBe(84);
  });
});

describe("the bounce limit", () => {
  const batch = (bounced: number, total: number) => ({ ...NO_DELIVERY, bounced, delivered: total - bounced });

  it("is 5% of the last batch", () => {
    expect(BOUNCE_RATE_LIMIT).toBe(0.05);
  });

  it("lets a batch at the limit through and stops one above it", () => {
    expect(isOverBounceLimit(batch(4, 80))).toBe(false); // exactly 5%
    expect(isOverBounceLimit(batch(5, 80))).toBe(true);
    expect(isOverBounceLimit(batch(8, 80))).toBe(true); // the batch of 2026-12-30: 10%
  });

  it("does not stop a campaign with no batch yet", () => {
    expect(bounceRate(NO_DELIVERY)).toBe(0);
    expect(isOverBounceLimit(NO_DELIVERY)).toBe(false);
  });

  it("prints the rate", () => {
    expect(formatRate(bounceRate(batch(8, 80)))).toBe("10%");
    expect(formatRate(bounceRate(batch(5, 80)))).toBe("6.3%");
    expect(formatRate(BOUNCE_RATE_LIMIT)).toBe("5%");
  });
});
