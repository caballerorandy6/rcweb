import * as Sentry from "@sentry/nextjs";

type ReportOptions = {
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
};

/**
 * Logs an error the server handles itself and sends it to Sentry.
 *
 * Next's `onRequestError` only sees errors that escape. A Server Action that
 * answers `{ success: false }`, or a sender that never throws, has to report
 * its own failure or nobody hears about it.
 *
 * Call it where the error stops. Code that logs and rethrows leaves the
 * report to whoever finally catches, so one failure is one Sentry issue. Not
 * for expected outcomes (validation, rate limits, unsigned webhook calls).
 *
 * `context` is a fixed sentence without ids or customer data: a failure that
 * is not an Error is grouped by it. Details go in `extra`.
 */
export function reportError(context: string, error?: unknown, options: ReportOptions = {}): void {
  const { tags, extra } = options;
  const details = [error, extra].filter((part) => part !== undefined);
  console.error(details.length > 0 ? `${context}:` : context, ...details);

  if (error instanceof Error) {
    Sentry.captureException(error, { tags, extra: { ...extra, context } });
    return;
  }
  Sentry.captureMessage(context, {
    level: "error",
    tags,
    extra: error === undefined ? extra : { ...extra, detail: error },
  });
}
