import { describe, expect, it, vi } from "vitest";
import { firstTextOrError } from "./chatStream";

type Part = { type: string; text?: string; error?: unknown };

async function* parts(...items: Part[]) {
  for (const item of items) yield item;
}

async function read(stream: ReadableStream<Uint8Array>) {
  return new Response(stream).text();
}

describe("firstTextOrError", () => {
  it("streams every text delta once the first one arrives", async () => {
    const result = await firstTextOrError(
      parts({ type: "start" }, { type: "text-delta", text: "Hola" }, { type: "text-delta", text: ", Ana" }, { type: "finish" }),
      vi.fn()
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(await read(result.stream)).toBe("Hola, Ana");
  });

  it("returns the error when the model fails before any text (no credits, bad key)", async () => {
    const failure = new Error("quota exceeded");

    const result = await firstTextOrError(parts({ type: "start" }, { type: "error", error: failure }), vi.fn());

    expect(result).toEqual({ ok: false, error: failure });
  });

  it("treats a reply with no text as a failure", async () => {
    const result = await firstTextOrError(parts({ type: "start" }, { type: "finish" }), vi.fn());

    expect(result.ok).toBe(false);
  });

  it("ends the stream and reports an error that comes after some text", async () => {
    const onLateError = vi.fn();
    const failure = new Error("connection reset");

    const result = await firstTextOrError(
      parts({ type: "text-delta", text: "Hola" }, { type: "error", error: failure }, { type: "text-delta", text: "never" }),
      onLateError
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(await read(result.stream)).toBe("Hola");
    expect(onLateError).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it("skips empty deltas and non-text parts", async () => {
    const result = await firstTextOrError(
      parts({ type: "reasoning-delta", text: "thinking" }, { type: "text-delta", text: "" }, { type: "text-delta", text: "Hi" }),
      vi.fn()
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(await read(result.stream)).toBe("Hi");
  });
});
