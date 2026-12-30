import { describe, expect, it } from "vitest";
import vercelConfig from "../../../vercel.json";
import { formatDateTime } from "@/lib/utils";
import { CAMPAIGN_CRON_HOUR_UTC, nextAutomaticBatch } from "./schedule";

const next = (now: string, lastBatchSentAt: string | null, skippedAt?: string) =>
  nextAutomaticBatch(
    { lastBatchSentAt: lastBatchSentAt ? new Date(lastBatchSentAt) : null, skippedAt: skippedAt ? new Date(skippedAt) : null },
    new Date(now)
  ).toISOString();

describe("nextAutomaticBatch", () => {
  it("is the hour the cron really runs at, every day", () => {
    const cron = vercelConfig.crons.find(({ path }) => path === "/api/cron/campaigns");
    expect(cron?.schedule).toBe(`0 ${CAMPAIGN_CRON_HOUR_UTC} * * *`);
  });

  it("is today before the run and tomorrow after the batch", () => {
    expect(next("2026-12-31T12:00:00Z", "2026-12-30T16:10:00Z")).toBe("2026-12-31T16:00:00.000Z");
    expect(next("2026-12-31T16:20:00Z", "2026-12-31T16:12:00Z")).toBe("2027-01-01T16:00:00.000Z");
  });

  it("still expects today's run until the hour is over", () => {
    expect(next("2026-12-31T16:30:00Z", "2026-12-30T16:10:00Z")).toBe("2026-12-31T16:00:00.000Z");
    expect(next("2026-12-31T17:00:00Z", "2026-12-30T16:10:00Z")).toBe("2027-01-01T16:00:00.000Z");
  });

  it("is tomorrow once today's run could not send", () => {
    expect(next("2026-12-31T16:30:00Z", "2026-12-30T16:10:00Z", "2026-12-31T16:05:00Z")).toBe("2027-01-01T16:00:00.000Z");
  });

  it("skips a day after a batch sent in the evening, already the next UTC day", () => {
    expect(next("2026-12-31T01:30:00Z", "2026-12-31T01:00:00Z")).toBe("2027-01-01T16:00:00.000Z");
  });

  it("reads 10 am in Houston in winter and 11 am in summer", () => {
    expect(formatDateTime(new Date("2026-12-31T16:00:00Z"))).toContain("10:00");
    expect(formatDateTime(new Date("2027-07-01T16:00:00Z"))).toContain("11:00");
  });
});
