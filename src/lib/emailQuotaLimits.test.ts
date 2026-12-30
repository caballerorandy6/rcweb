import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_DAILY_LIMIT,
  DAILY_LIMIT,
  TRANSACTIONAL_RESERVE,
  campaignBatchCount,
  campaignDayStart,
  canSendNextCampaignBatch,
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
  const can = (last: string, now: string) => canSendNextCampaignBatch(new Date(last), new Date(now));

  it("waits for the next day, not for 24 hours", () => {
    expect(can("2026-12-30T16:40:00Z", "2026-12-30T23:59:59Z")).toBe(false);
    expect(can("2026-12-30T16:40:00Z", "2026-12-31T16:00:00Z")).toBe(true);
  });

  it("does not allow a second batch the same Houston evening, when the UTC day has changed", () => {
    // 10 am and 7 pm on December 30 in Houston
    expect(can("2026-12-30T16:00:00Z", "2026-12-31T01:00:00Z")).toBe(false);
    expect(can("2026-12-30T16:00:00Z", "2026-12-31T06:00:00Z")).toBe(true);
  });

  it("does not allow two batches in one UTC day, which shares one quota", () => {
    // 7 pm on December 30 and 10 am on December 31 in Houston
    expect(can("2026-12-31T01:00:00Z", "2026-12-31T16:00:00Z")).toBe(false);
    expect(can("2026-12-31T01:00:00Z", "2027-01-01T16:00:00Z")).toBe(true);
  });

  it("follows daylight time", () => {
    expect(campaignDayStart(new Date("2027-07-02T04:30:00Z")).toISOString()).toBe("2027-07-01T05:00:00.000Z");
    expect(campaignDayStart(new Date("2027-07-02T15:30:00Z")).toISOString()).toBe("2027-07-02T00:00:00.000Z");
  });

  it("lets a campaign that never sent a batch go out", () => {
    expect(canSendNextCampaignBatch(null)).toBe(true);
  });
});
