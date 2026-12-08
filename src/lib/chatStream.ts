/** The parts of a model stream this module reads (AI SDK TextStreamPart) */
type StreamPart = { type: string; text?: string; error?: unknown };

export type FirstTextResult =
  | { ok: true; stream: ReadableStream<Uint8Array> }
  | { ok: false; error: unknown };

/**
 * The AI SDK starts streaming at once and turns provider failures (bad key,
 * no credits, quota) into an error part instead of throwing. Waiting for the
 * first piece of text lets the route answer 500 for those, so the visitor
 * sees the error message and Sentry hears about it, instead of an empty reply.
 *
 * After the first text the response has started: a later error ends the
 * stream and goes to `onLateError`.
 */
export async function firstTextOrError(
  parts: AsyncIterable<StreamPart>,
  onLateError: (error: unknown) => void
): Promise<FirstTextResult> {
  const iterator = parts[Symbol.asyncIterator]();

  let first: string | null = null;
  while (first === null) {
    const { done, value } = await iterator.next();
    if (done) return { ok: false, error: new Error("The model returned no text") };
    if (value.type === "error") return { ok: false, error: value.error };
    if (value.type === "text-delta" && value.text) first = value.text;
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(first));
    },
    async pull(controller) {
      try {
        while (true) {
          const { done, value } = await iterator.next();
          if (done) return controller.close();
          if (value.type === "error") {
            onLateError(value.error);
            await iterator.return?.();
            return controller.close();
          }
          if (value.type === "text-delta" && value.text) {
            return controller.enqueue(encoder.encode(value.text));
          }
        }
      } catch (error) {
        onLateError(error);
        controller.close();
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });

  return { ok: true, stream };
}
