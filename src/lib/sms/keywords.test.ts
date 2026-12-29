import { describe, expect, it } from "vitest";
import { smsCommand } from "./keywords";

describe("smsCommand", () => {
  it("reads Twilio's opt-out words whatever the case and punctuation", () => {
    for (const text of ["STOP", "stop", " Stop. ", "STOPALL", "unsubscribe", "Cancel!", "end", "QUIT", "revoke", "OPTOUT"]) {
      expect(smsCommand(text)).toBe("OPT_OUT");
    }
  });

  it("reads the opt-in and help words", () => {
    expect(smsCommand("start")).toBe("OPT_IN");
    expect(smsCommand("UNSTOP")).toBe("OPT_IN");
    expect(smsCommand("help?")).toBe("HELP");
    expect(smsCommand("info")).toBe("HELP");
  });

  it("treats YES as a message: it confirms an appointment, not marketing texts", () => {
    expect(smsCommand("YES")).toBeNull();
    expect(smsCommand("Yes!")).toBeNull();
  });

  it("treats a sentence as a message, not a command", () => {
    expect(smsCommand("stop texting me please")).toBeNull();
    expect(smsCommand("Hi, I need a website")).toBeNull();
    expect(smsCommand("")).toBeNull();
    expect(smsCommand(null)).toBeNull();
  });
});
