import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_DAILY_LIMIT,
  DAILY_LIMIT,
  TRANSACTIONAL_RESERVE,
  campaignBatchCount,
  canSendNextCampaignBatch,
  nextQuotaReset,
} from "./emailQuotaLimits";

describe("campaign limits", () => {
  it("leaves the transactional reserve out of a campaign's day", () => {
    expect(CAMPAIGN_DAILY_LIMIT).toBe(DAILY_LIMIT - TRANSACTIONAL_RESERVE);
    expect(CAMPAIGN_DAILY_LIMIT).toBeGreaterThan(0);
  });

  it("counts one batch per day of campaign quota", () => {
    expect(campaignBatchCount(0)).toBe(0);
    expect(campaignBatchCount(1)).toBe(1);
    expect(campaignBatchCount(CAMPAIGN_DAILY_LIMIT)).toBe(1);
    expect(campaignBatchCount(CAMPAIGN_DAILY_LIMIT + 1)).toBe(2);
    expect(campaignBatchCount(CAMPAIGN_DAILY_LIMIT * 3)).toBe(3);
  });
});

describe("next campaign batch", () => {
  const sent = new Date("2026-12-29T23:50:00Z");

  it("resets at the next midnight UTC", () => {
    expect(nextQuotaReset(sent).toISOString()).toBe("2026-12-30T00:00:00.000Z");
    expect(nextQuotaReset(new Date("2026-12-31T00:00:00Z")).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("waits for the rest of the UTC day, not for 24 hours", () => {
    expect(canSendNextCampaignBatch(sent, new Date("2026-12-29T23:59:59Z"))).toBe(false);
    expect(canSendNextCampaignBatch(sent, new Date("2026-12-30T00:00:00Z"))).toBe(true);
  });

  it("lets a campaign that never sent a batch go out", () => {
    expect(canSendNextCampaignBatch(null)).toBe(true);
  });
});
