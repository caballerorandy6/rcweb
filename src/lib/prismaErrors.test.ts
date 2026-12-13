import { describe, expect, it } from "vitest";
import { isSerializationConflict } from "./prismaErrors";

describe("isSerializationConflict", () => {
  it.each([
    [{ code: "P2034" }],
    [{ code: "40001" }],
    [new Error("TransactionWriteConflict")],
    [Object.assign(new Error("x"), { cause: { kind: "TransactionWriteConflict" } })],
  ])("recognises %o", (err) => {
    expect(isSerializationConflict(err)).toBe(true);
  });

  it("ignores other errors", () => {
    expect(isSerializationConflict(new Error("timeout"))).toBe(false);
    expect(isSerializationConflict({ code: "P2002" })).toBe(false);
    expect(isSerializationConflict(null)).toBe(false);
  });
});
