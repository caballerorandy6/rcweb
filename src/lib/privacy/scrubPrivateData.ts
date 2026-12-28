import { privatePathTemplates } from "@/config/privateRoutes";
import { routing } from "@/i18n/routing";

/**
 * Takes customer credentials out of anything sent to a third party (today:
 * Sentry error reports). Two rules, applied to every string:
 *
 * 1. A private page's URL (config/privateRoutes) becomes its route:
 *    `/quote/8f3c…?x=1` → `/quote/[token]`, in every language, with or
 *    without host and locale prefix. The query goes too. `/api/unsubscribe`
 *    is not a page, so rule 2 covers it.
 * 2. Anywhere else, the value of a query parameter that names a credential or
 *    a person (`token`, `session_id`, `email`, `code`) becomes `[redacted]`:
 *    `/api/unsubscribe?email=…&token=…`, the invoice download link, the OAuth
 *    callback.
 *
 * Pure and dependency-free: it runs in the browser, in Node.js and at the edge.
 */

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A path segment / a query string, as far as they go inside free text
const SEGMENT = `[^/?#\\s"'<>]+`;
const QUERY = `(?:\\?[^\\s"'<>#]*)?`;
// Where a URL path can begin: the start of the text, after a host, or after a
// space, quote, bracket, "=" or comma. A file path in a stack trace
// (`src/lib/quote/sendQuote.ts`) is none of those and stays readable.
const PATH_START = `(^|[\\s"'(=,]|https?://[^/?#\\s"'<>]+)`;
const LOCALE_PREFIX = `((?:/(?:${routing.locales.join("|")}))?)`;

const PRIVATE_URLS = privatePathTemplates().map((template) => {
  const path = template
    .split("/")
    .map((segment) => (/^\[\w+\]$/.test(segment) ? SEGMENT : escapeRegExp(segment)))
    .join("/");
  return {
    template,
    // Not followed by more of the same word: /unsubscribe is not /unsubscribed
    pattern: new RegExp(`${PATH_START}${LOCALE_PREFIX}${path}(?![\\w-])${QUERY}`, "g"),
  };
});

const SENSITIVE_PARAMS = ["token", "session_id", "email", "code"];
// As the name of a field, `code` is usually an error code worth reading
const SENSITIVE_KEYS = ["token", "session_id", "email"];
const SENSITIVE_QUERY = new RegExp(`((?:^|[?&])(?:${SENSITIVE_PARAMS.join("|")})=)[^&#\\s"'<>]+`, "gi");
const REDACTED = "[redacted]";

/** The text with private URLs replaced by their route and credentials in queries redacted */
export function maskPrivateUrls(text: string): string {
  let masked = text;
  for (const { template, pattern } of PRIVATE_URLS) {
    masked = masked.replace(pattern, (_match, start: string, locale: string) => `${start}${locale}${template}`);
  }
  return masked.replace(SENSITIVE_QUERY, `$1${REDACTED}`);
}

const MAX_DEPTH = 12;

function scrubValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") return maskPrivateUrls(value);
  if (value === null || typeof value !== "object" || depth >= MAX_DEPTH) return value;

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const item: unknown = value[i];
      // Query strings also travel as [name, value] pairs
      if (i === 1 && value.length === 2 && isSensitiveKey(value[0]) && typeof item === "string") {
        value[i] = REDACTED;
      } else {
        value[i] = scrubValue(item, depth + 1);
      }
    }
    return value;
  }

  // Plain data only: an Error or a DOM node is left as it is
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;

  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const item = record[key];
    record[key] = isSensitiveKey(key) && typeof item === "string" ? REDACTED : scrubValue(item, depth + 1);
  }
  return value;
}

function isSensitiveKey(key: unknown): boolean {
  return typeof key === "string" && SENSITIVE_KEYS.includes(key.toLowerCase());
}

/**
 * The same object with every string in it masked (in place): request URL and
 * headers, breadcrumbs, tags, extras, messages. Used as Sentry's `beforeSend`
 * in the three runtimes.
 */
export function scrubPrivateData<T>(data: T): T {
  return scrubValue(data, 0) as T;
}
