import * as Sentry from "@sentry/nextjs";
import { scrubPrivateData } from "@/lib/privacy/scrubPrivateData";

// Browser side. Without NEXT_PUBLIC_SENTRY_DSN (local development) the SDK
// stays disabled. Errors only: tracing is tree-shaken out of the bundle via
// bundleSizeOptimizations.excludeTracing in next.config.ts.
Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.NODE_ENV,
  // Customer tokens, Checkout Session ids and emails never leave in a report:
  // the URL of a private page (page address, Referer, navigation breadcrumbs)
  // is sent as its route (see scrubPrivateData)
  beforeSend: scrubPrivateData,
});
