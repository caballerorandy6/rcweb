import { routing, type AppPathname } from "../i18n/routing";

/**
 * Pages whose URL carries customer data: an access token in the path, a
 * Stripe Checkout Session id, an email address or a project code in the query.
 * This is the one list everything else is built from:
 *
 * - their files live under `app/(private)/[locale]`, a root layout of its own
 *   with no analytics, no ad pixels and no visit tracking. Next.js does a full
 *   page load between two root layouts, so a tag loaded on a public page is
 *   never alive on one of these;
 * - next.config.ts sends `Referrer-Policy: no-referrer` for them;
 * - Sentry reports are masked before they leave (lib/privacy/scrubPrivateData).
 *
 * privateRoutes.test.ts fails when a page is added to that folder without
 * being listed here (or the other way round), and when routing.pathnames gets
 * a new page with a parameter that is neither here nor in
 * PUBLIC_DYNAMIC_PATHNAMES.
 *
 * Relative imports only: next.config.ts loads this file.
 */
export const PRIVATE_PATHNAMES = [
  "/quote/[token]",
  "/project/[accessToken]",
  "/pay/[token]",
  "/manage-subscription/[token]",
  "/payment-success",
  "/payment-complete",
  "/unsubscribe",
] as const satisfies readonly AppPathname[];

export type PrivatePathname = (typeof PRIVATE_PATHNAMES)[number];

/** Pages with a parameter in the URL that is public content, not a credential */
export const PUBLIC_DYNAMIC_PATHNAMES = [
  "/services/[slug]",
  "/blog/[slug]",
] as const satisfies readonly AppPathname[];

/**
 * Every way a private page is written in a URL, parameters still in brackets:
 * the internal pathname and its translation in each language
 * (`/quote/[token]`, `/presupuesto/[token]`). Longest first, so a longer
 * path is never cut short by a shorter one.
 */
export function privatePathTemplates(): string[] {
  const templates = new Set<string>();
  for (const pathname of PRIVATE_PATHNAMES) {
    templates.add(pathname);
    const entry: string | Record<string, string> = routing.pathnames[pathname];
    for (const localized of typeof entry === "string" ? [entry] : Object.values(entry)) {
      templates.add(localized);
    }
  }
  return [...templates].sort((a, b) => b.length - a.length);
}

/**
 * The public URLs of the private pages as next.config.ts `source` patterns:
 * `/quote/:token`, `/es/presupuesto/:token`…
 */
export function privateRouteSources(): string[] {
  return PRIVATE_PATHNAMES.flatMap((pathname) =>
    routing.locales.map((locale) => {
      const entry: string | Record<string, string> = routing.pathnames[pathname];
      const template = typeof entry === "string" ? entry : entry[locale];
      const prefix = locale === routing.defaultLocale ? "" : `/${locale}`;
      return `${prefix}${template.replace(/\[(\w+)\]/g, ":$1")}`;
    })
  );
}
