import { describe, expect, it } from "vitest";
import { buildLeadsTrend, leadsTrendWindow } from "@/lib/leadsTrend";

// Sun Dec 13 2026, 10 am in Houston
const now = new Date("2026-12-13T16:00:00Z");

describe("leadsTrend", () => {
  it("covers the last 7 Houston days, today included", () => {
    const points = buildLeadsTrend([], "7d", now);
    expect(points.map((p) => p.date)).toEqual([
      "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13",
    ]);
    expect(points[6].label).toBe("Dec 13");
    expect(leadsTrendWindow("7d", now).since.toISOString()).toBe("2026-12-07T06:00:00.000Z");
  });

  it("counts an evening lead on its Houston day", () => {
    const points = buildLeadsTrend(
      [
        // Dec 12, 9 pm in Houston = Dec 13 03:00 UTC
        { createdAt: new Date("2026-12-13T03:00:00Z"), leadStatus: "WON" },
        { createdAt: new Date("2026-12-13T15:00:00Z"), leadStatus: "NEW" },
      ],
      "7d",
      now
    );
    expect(points.find((p) => p.date === "2026-12-12")).toMatchObject({ leads: 1, conversions: 1 });
    expect(points.find((p) => p.date === "2026-12-13")).toMatchObject({ leads: 1, conversions: 0 });
  });

  it("groups 90 days by week from Sunday", () => {
    const points = buildLeadsTrend(
      [{ createdAt: new Date("2026-12-10T18:00:00Z"), leadStatus: "NEW" }],
      "90d",
      now
    );
    expect(points.at(-1)).toMatchObject({ date: "2026-12-13", label: "Dec 13 - 19", leads: 0 });
    expect(points.at(-2)).toMatchObject({ date: "2026-12-06", label: "Dec 6 - 12", leads: 1 });
    expect(points.every((p) => new Date(p.date).getUTCDay() === 0)).toBe(true);
  });

  it("ignores leads before the window", () => {
    const points = buildLeadsTrend([{ createdAt: new Date("2026-12-01T18:00:00Z"), leadStatus: "NEW" }], "7d", now);
    expect(points.reduce((sum, p) => sum + p.leads, 0)).toBe(0);
  });
});
