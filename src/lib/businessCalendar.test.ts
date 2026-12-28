import { describe, expect, it } from "vitest";
import {
  businessDay,
  businessDayKey,
  businessYear,
  dayStartInstant,
  startOfBusinessMonth,
  startOfBusinessWeek,
} from "@/lib/businessCalendar";

describe("businessCalendar", () => {
  it("reads the day in Houston, not in UTC", () => {
    // 8 pm on Nov 30 in Houston is already Dec 1 in UTC
    const evening = new Date("2026-12-01T02:00:00Z");
    expect(businessDayKey(evening)).toBe("2026-11-30");
    expect(businessDay(evening).toISOString()).toBe("2026-11-30T00:00:00.000Z");
  });

  it("reads the year in Houston, not in UTC", () => {
    // 7 pm on Dec 31 in Houston is already Jan 1 in UTC
    expect(businessYear(new Date("2027-01-01T01:00:00Z"))).toBe(2026);
    // Midnight in Houston: the new year begins
    expect(businessYear(new Date("2027-01-01T06:00:00Z"))).toBe(2027);
  });

  it("starts a day at Houston midnight in and out of daylight time", () => {
    expect(dayStartInstant(new Date("2026-07-04T00:00:00Z")).toISOString()).toBe("2026-07-04T05:00:00.000Z");
    expect(dayStartInstant(new Date("2026-12-13T00:00:00Z")).toISOString()).toBe("2026-12-13T06:00:00.000Z");
  });

  it("starts the month at Houston midnight of the 1st", () => {
    // Dec 1 01:00 UTC is still November in Houston
    expect(startOfBusinessMonth(new Date("2026-12-01T01:00:00Z")).toISOString()).toBe("2026-11-01T05:00:00.000Z");
    expect(startOfBusinessMonth(new Date("2026-12-01T07:00:00Z")).toISOString()).toBe("2026-12-01T06:00:00.000Z");
  });

  it("starts the week on Sunday at Houston midnight", () => {
    // Sat Dec 12, 10 pm in Houston (Sun 04:00 UTC): the week began Sun Dec 6
    expect(startOfBusinessWeek(new Date("2026-12-13T04:00:00Z")).toISOString()).toBe("2026-12-06T06:00:00.000Z");
    // Sun Dec 13, 9 am in Houston: a new week
    expect(startOfBusinessWeek(new Date("2026-12-13T15:00:00Z")).toISOString()).toBe("2026-12-13T06:00:00.000Z");
  });
});
