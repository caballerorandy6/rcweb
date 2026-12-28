import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { quote: { findMany } } }));

import { generateQuoteNumber, nextQuoteNumber } from "./quoteNumber";

describe("nextQuoteNumber", () => {
  it("starts the year at 001", () => {
    expect(nextQuoteNumber([], 2026)).toBe("Q-2026-001");
  });

  it("follows the highest number of the year, ignoring other years and malformed values", () => {
    expect(
      nextQuoteNumber(["Q-2025-500", "Q-2026-002", "Q-2026-011", "Q-2026-abc", "garbage"], 2026)
    ).toBe("Q-2026-012");
  });

  it("goes past 999", () => {
    expect(nextQuoteNumber(["Q-2026-999", "Q-2026-1000"], 2026)).toBe("Q-2026-1001");
  });
});

describe("generateQuoteNumber", () => {
  beforeEach(() => {
    findMany.mockReset().mockResolvedValue([]);
  });

  it("takes the year from the Houston day, not from the UTC clock", async () => {
    // 7 pm on Dec 31, 2026 in Houston: the server clock is already in 2027
    findMany.mockResolvedValue([{ quoteNumber: "Q-2026-007" }]);

    await expect(generateQuoteNumber(new Date("2027-01-01T01:00:00Z"))).resolves.toBe(
      "Q-2026-008"
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { quoteNumber: { startsWith: "Q-2026-" } } })
    );
  });

  it("starts the new year at Houston midnight", async () => {
    await expect(generateQuoteNumber(new Date("2027-01-01T06:00:00Z"))).resolves.toBe(
      "Q-2027-001"
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { quoteNumber: { startsWith: "Q-2027-" } } })
    );
  });
});
