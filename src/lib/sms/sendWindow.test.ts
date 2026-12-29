import { describe, expect, it } from "vitest";
import { closedWindowMessage, smsSendWindow } from "./sendWindow";

const at = (iso: string) => smsSendWindow(new Date(iso));
const opensAt = (iso: string) => ({ open: false, opensAt: new Date(iso) });
const closesAt = (iso: string) => ({ open: true, closesAt: new Date(iso) });

describe("smsSendWindow", () => {
  // Winter: Houston is UTC-6. 2026-12-28 is a Monday
  it("opens at 11:00 from Monday to Saturday", () => {
    expect(at("2026-12-28T16:59:59.999Z")).toEqual(opensAt("2026-12-28T17:00:00Z"));
    expect(at("2026-12-28T17:00:00Z")).toEqual(closesAt("2026-12-29T02:00:00Z"));
    expect(at("2027-01-02T17:00:00Z")).toEqual(closesAt("2027-01-03T02:00:00Z")); // Saturday
  });

  it("takes the last campaign five minutes before 20:00, so that it also ends in time", () => {
    expect(at("2026-12-29T01:54:59Z").open).toBe(true);
    expect(at("2026-12-29T01:55:00Z")).toEqual(opensAt("2026-12-29T17:00:00Z"));
    expect(at("2026-12-29T02:00:00Z").open).toBe(false);
  });

  it("opens at 14:00 on Sunday", () => {
    expect(at("2027-01-03T17:00:00Z")).toEqual(opensAt("2027-01-03T20:00:00Z")); // 11:00
    expect(at("2027-01-03T20:00:00Z")).toEqual(closesAt("2027-01-04T02:00:00Z"));
  });

  it("points a Saturday night to Sunday at 14:00 and a Sunday night to Monday at 11:00", () => {
    expect(at("2027-01-03T03:00:00Z")).toEqual(opensAt("2027-01-03T20:00:00Z"));
    expect(at("2027-01-04T03:00:00Z")).toEqual(opensAt("2027-01-04T17:00:00Z"));
  });

  it("follows Houston's clock on the days it changes", () => {
    // Sunday 2027-03-14: clocks go forward, 14:00 is already UTC-5
    expect(at("2027-03-14T18:59:00Z")).toEqual(opensAt("2027-03-14T19:00:00Z"));
    expect(at("2027-03-14T19:00:00Z")).toEqual(closesAt("2027-03-15T01:00:00Z"));
    // Saturday 2027-11-06 is UTC-5; Sunday the 7th clocks go back to UTC-6
    expect(at("2027-11-06T16:00:00Z")).toEqual(closesAt("2027-11-07T01:00:00Z"));
    expect(at("2027-11-07T19:59:00Z")).toEqual(opensAt("2027-11-07T20:00:00Z"));
  });

  it("falls inside 9:00-21:00 (12:00-21:00 on Sunday) in every continental time zone", () => {
    const zones = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles"];
    const clocks = zones.map((timeZone) => ({
      timeZone,
      format: new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "numeric", hourCycle: "h23" }),
    }));
    for (let hour = 0; hour < 24 * 365; hour++) {
      const now = new Date(Date.UTC(2027, 0, 1, hour));
      const window = smsSendWindow(now);
      if (!window.open) continue;
      for (const { timeZone, format } of clocks) {
        const local = (instant: Date) => {
          const parts = format.formatToParts(instant);
          return {
            hour: Number(parts.find((p) => p.type === "hour")?.value),
            sunday: parts.find((p) => p.type === "weekday")?.value === "Sun",
          };
        };
        const start = local(now);
        expect(start.hour, `${timeZone} ${now.toISOString()}`).toBeGreaterThanOrEqual(start.sunday ? 12 : 9);
        expect(start.hour, `${timeZone} ${now.toISOString()}`).toBeLessThan(21);
        expect(local(window.closesAt).hour, `${timeZone} ${now.toISOString()}`).toBeLessThanOrEqual(21);
      }
    }
  });

  it("explains the hours and when the next campaign can start", () => {
    const message = closedWindowMessage(new Date("2027-01-03T20:00:00Z"));
    expect(message).toMatch(/11:00 AM to 8:00 PM/);
    expect(message).toMatch(/Sunday, January 3 at 2:00 PM/);
  });
});
