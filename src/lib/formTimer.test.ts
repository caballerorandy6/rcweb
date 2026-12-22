import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkFormStartToken, issueFormStartToken } from "./formTimer";

const start = Date.UTC(2026, 11, 21, 15, 0, 0);

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "test-secret");
});

describe("form start token", () => {
  it("accepts a form sent 3 seconds or more after it was opened", () => {
    const token = issueFormStartToken(start);

    expect(checkFormStartToken(token, start + 3000)).toBe("ok");
    expect(checkFormStartToken(token, start + 10 * 60_000)).toBe("ok");
  });

  it("flags a form sent in under 3 seconds", () => {
    expect(checkFormStartToken(issueFormStartToken(start), start + 2999)).toBe("tooFast");
  });

  it("rejects a token older than 12 hours", () => {
    const token = issueFormStartToken(start);

    expect(checkFormStartToken(token, start + 12 * 3_600_000)).toBe("ok");
    expect(checkFormStartToken(token, start + 12 * 3_600_000 + 1)).toBe("invalid");
  });

  it("rejects a token whose time was changed", () => {
    const [, signature] = issueFormStartToken(start).split(".");

    expect(checkFormStartToken(`${start - 60_000}.${signature}`, start)).toBe("invalid");
  });

  it("rejects a token signed with another secret", () => {
    const token = issueFormStartToken(start);
    vi.stubEnv("AUTH_SECRET", "other-secret");

    expect(checkFormStartToken(token, start + 5000)).toBe("invalid");
  });

  it("rejects a token from the future", () => {
    expect(checkFormStartToken(issueFormStartToken(start + 60_000), start)).toBe("invalid");
  });

  it.each([undefined, null, "", 42, "abc", "123", "123.", ".sig", "1.2.3", "x.sig"])(
    "rejects a malformed token: %s",
    (token) => {
      expect(checkFormStartToken(token, start)).toBe("invalid");
    }
  );
});
