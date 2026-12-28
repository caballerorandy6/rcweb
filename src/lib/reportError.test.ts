import { beforeEach, describe, expect, it, vi } from "vitest";

const { captureException, captureMessage } = vi.hoisted(() => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({ captureException, captureMessage }));

import { reportError } from "./reportError";

let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("reportError", () => {
  it("sends an Error as an exception, keeping its stack, tags and context", () => {
    const error = new Error("connection refused");

    reportError("Error fetching quotes", error, { tags: { feature: "quotes" }, extra: { quoteId: "q1" } });

    expect(captureException).toHaveBeenCalledTimes(1);
    expect(captureException).toHaveBeenCalledWith(error, {
      tags: { feature: "quotes" },
      extra: { quoteId: "q1", context: "Error fetching quotes" },
    });
    expect(captureMessage).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledWith("Error fetching quotes:", error, { quoteId: "q1" });
  });

  it("sends anything else as an error message grouped by the context", () => {
    const detail = { name: "validation_error", message: "Invalid `to` field" };

    reportError("Unsubscribe confirmation not sent", detail, { tags: { feature: "campaigns" } });

    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage).toHaveBeenCalledWith("Unsubscribe confirmation not sent", {
      level: "error",
      tags: { feature: "campaigns" },
      extra: { detail },
    });
    expect(captureException).not.toHaveBeenCalled();
  });

  it("logs a bare context when there is nothing else to say", () => {
    reportError("Forwarding number is not set");

    expect(logged).toHaveBeenCalledWith("Forwarding number is not set");
    expect(captureMessage).toHaveBeenCalledWith("Forwarding number is not set", {
      level: "error",
      tags: undefined,
      extra: undefined,
    });
  });

  it("reports a failure that has no error object", () => {
    reportError("Forwarding number is not set", undefined, { extra: { route: "voice" } });

    expect(captureMessage).toHaveBeenCalledWith("Forwarding number is not set", {
      level: "error",
      tags: undefined,
      extra: { route: "voice" },
    });
    expect(logged).toHaveBeenCalledWith("Forwarding number is not set:", { route: "voice" });
  });
});
