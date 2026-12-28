import * as Sentry from "@sentry/nextjs";
import { scrubPrivateData } from "@/lib/privacy/scrubPrivateData";

// Node.js runtime (Server Components, Server Actions, route handlers).
// Errors only: tracing is tree-shaken out via bundleSizeOptimizations.
Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV,
  // Customer tokens, Checkout Session ids and emails never leave in a report:
  // the URL of a private page is sent as its route (see scrubPrivateData)
  beforeSend: scrubPrivateData,
});
