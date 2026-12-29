import { describe, expect, it } from "vitest";
import { visitorReplyTo } from "./replyTo";

describe("visitorReplyTo", () => {
  it("returns a valid address, trimmed", () => {
    expect(visitorReplyTo(" ana@example.com ")).toBe("ana@example.com");
  });

  it("returns nothing when no address was left", () => {
    for (const empty of [undefined, null, "", "   "]) expect(visitorReplyTo(empty)).toBeUndefined();
  });

  it("returns nothing for text that is not one address", () => {
    for (const bad of [
      "ana",
      "ana@example",
      "ana@example.com, eve@example.com",
      "Ana <ana@example.com>",
      "ana@example.com\r\nBcc: eve@example.com",
    ]) {
      expect(visitorReplyTo(bad)).toBeUndefined();
    }
  });
});
