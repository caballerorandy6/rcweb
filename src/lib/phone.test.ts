import { describe, expect, it } from "vitest";
import { toE164 } from "./phone";

describe("toE164", () => {
  it.each([
    ["3463757534"],
    ["(346) 375-7534"],
    ["346.375.7534"],
    ["1 346 375 7534"],
    ["1-346-375-7534"],
    ["+13463757534"],
    ["+1 (346) 375-7534"],
    ["  346\u{a0}375\u{2011}7534 "],
    ["\u{202a}+1 (346) 375-7534\u{202c}"],
  ])("reads %s as a US number", (typed) => {
    expect(toE164(typed)).toBe("+13463757534");
  });

  it.each([
    ["+34 612 34 56 78", "+34612345678"],
    ["+52 55 1234 5678", "+525512345678"],
    ["+503 2222-3333", "+50322223333"],
  ])("keeps the country code of %s", (typed, expected) => {
    expect(toE164(typed)).toBe(expected);
  });

  it.each([
    ["nothing", ""],
    ["no value", undefined],
    ["too few digits", "375-7534"],
    ["a foreign number without its country code", "612345678"],
    ["11 digits that do not start with 1", "23463757534"],
    ["an area code that starts with 0 or 1", "1234567890"],
    ["an exchange that starts with 0 or 1", "346 175 7534"],
    ["a +1 number with a digit missing", "+1 346 375 753"],
    ["a country code that starts with 0", "+0 346 375 7534"],
    ["more than 15 digits", "+3461234567890123"],
    ["an extension", "346 375 7534 ext 2"],
    ["letters", "346 FLOWERS"],
    ["a plus sign in the middle", "346+3757534"],
    ["a trunk zero in parentheses", "+44 (0)20 7946 0958"],
  ])("rejects %s", (_label, typed) => {
    expect(toE164(typed)).toBeNull();
  });

  it("leaves a normalized number as it is", () => {
    expect(toE164(toE164("(346) 375-7534"))).toBe("+13463757534");
  });
});
