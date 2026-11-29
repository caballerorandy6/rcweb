import { describe, expect, it } from "vitest";
import { isSessionCurrent } from "./sessionVersion";

const admin = (sessionVersion: number, isActive = true) => ({ isActive, sessionVersion });

describe("isSessionCurrent", () => {
  it("accepts a cookie issued at the admin's current version", () => {
    expect(isSessionCurrent(3, admin(3))).toBe(true);
  });

  it("rejects a cookie issued before the last sign-out", () => {
    expect(isSessionCurrent(2, admin(3))).toBe(false);
  });

  it("treats a cookie from before versions existed as version 0", () => {
    expect(isSessionCurrent(undefined, admin(0))).toBe(true);
    expect(isSessionCurrent(undefined, admin(1))).toBe(false);
  });

  it("rejects the session of a deactivated or deleted admin", () => {
    expect(isSessionCurrent(0, admin(0, false))).toBe(false);
    expect(isSessionCurrent(0, null)).toBe(false);
  });

  it("rejects a version that is not the stored number", () => {
    expect(isSessionCurrent("0", admin(0))).toBe(false);
    expect(isSessionCurrent(null, admin(0))).toBe(false);
  });
});
