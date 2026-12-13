import { describe, expect, it } from "vitest";
import { isBadRecipientError } from "./twilioErrors";

describe("isBadRecipientError", () => {
  it.each([21211, 21614])("treats %i as a bad phone number", (code) => {
    expect(isBadRecipientError(code)).toBe(true);
  });

  it.each([
    [20003, "authentication failed"],
    [20429, "too many requests"],
    [21606, "our own number cannot send SMS"],
    [21608, "trial account"],
    [30034, "carrier blocked the campaign"],
    [0, "network error with no code"],
  ])("does not blame the recipient for %i (%s)", (code) => {
    expect(isBadRecipientError(code)).toBe(false);
  });
});
