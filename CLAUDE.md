# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## About

RC Web Solutions (rcweb.dev) — professional web development company site with admin CRM, blog, Stripe payments (50/50 split), email/SMS campaigns, and AI chat. Built for small businesses in Houston, TX.

There is no client portal and no registered clients: customers get token links (`/pay/[token]`, `/project/[accessToken]`) and invoices by email. One role: admin.

## Commands

```bash
npm run dev              # Dev server (localhost:3000)
npm run build            # Production build (uses --webpack flag)
npm run lint             # ESLint
npm test                 # Vitest unit tests (src/**/*.test.ts)
npm run test:e2e         # Playwright (chromium, port 3100, reads .env.test)
npx next typegen         # Regenerate next-env.d.ts (run before tsc in CI)
npx prisma generate      # Regenerate Prisma Client (also runs on postinstall)
npm run migrate          # Prisma migrate dev (creates a migration from schema changes)
npm run migrate:deploy   # Apply pending migrations (CI, Vercel build and prod)
npm run seed             # Seed database (tsx prisma/seed.ts)
npm run seed:dev         # Test admin account + sample project from .env.test (localhost DB only)
npm run email            # React Email preview (port 3001)
```

**Note:** Build runs `prisma migrate deploy` first, then `next build --webpack` (not Turbopack). React Compiler is enabled.

**Schema changes:** never `prisma db push` against a shared database. Edit `prisma/schema.prisma`, run `npm run migrate -- --name <change>`, commit the folder under `prisma/migrations/`. `prisma/migrations/0_baseline` is the baseline of the schema as of 2026-10-24; production and preview were marked as applied with `prisma migrate resolve --applied 0_baseline`.

## Skills — use them, don't work from memory

The stack moves fast (Next.js 16, React 19, Prisma 7, Tailwind 4, Zod 4). Before writing or reviewing code in an area, **invoke the matching skill** with the Skill tool; for library APIs, confirm against current docs with `context7`. Memory of older versions is not a source of truth.

| When you touch… | Invoke |
|---|---|
| Routing, Server Components/Actions, layouts, `proxy.ts`, hydration, metadata, `next/image`, fonts, scripts | the shipped docs in `node_modules/next/dist/docs/01-app/` (no plugin skill covers Next.js reference) |
| Any `.tsx` component (after editing, run the review checklist) | `vercel:react-best-practices` |
| Caching: `'use cache'`, `cacheLife`, `cacheTag`, PPR | `node_modules/next/dist/docs/01-app/01-getting-started/08-caching.md` and `02-guides/migrating-to-cache-components.md` |
| Prisma schema, migrations, queries, relations | `prisma-expert` |
| Stripe checkout, webhooks, invoices, API version bumps | `stripe:stripe-best-practices`, `stripe:upgrade-stripe` |
| Auth, input validation, anything OWASP | `secure-code-guardian` |
| Playwright / Vitest tests | `e2e-testing-patterns` |
| Tailwind classes, theme tokens in `globals.css` | `tailwind-css` |
| Accessibility, metadata/OG, animation performance | `fixing-accessibility`, `fixing-metadata`, `fixing-motion-performance` |
| UI review against web interface guidelines | `web-design-guidelines` |
| SEO audits, structured data | `seo-audit`, `schema-markup`, `seo-*` |
| Vercel env vars, deployments, CLI, previews with Deployment Protection | `vercel:env-vars`, `vercel:deployments-cicd`, `vercel:vercel-cli`, `vercel:access-protected-vercel-deployment` |
| Adding an external service (monitoring, email, search…) | `vercel:marketplace` |
| Upgrading Next.js majors | `vercel:knowledge-update`, then `node_modules/next/dist/docs/01-app/02-guides/upgrading/` |

`vercel:*` skills come from the Vercel plugin (always current). Stripe skills come from the Stripe plugin (`stripe:stripe-best-practices`, `stripe:upgrade-stripe`). The other unprefixed ones are checked in under `.claude/skills/`, so they work in any session; `.claude/settings.json` enables the `vercel`, `stripe` and `impeccable` plugins and turns off `posthog` and `frontend-design` (the site uses GA4 + Sentry, and Impeccable owns UI direction).

**MCP servers** — query them instead of guessing: `sentry` for production errors, traces and logs; `resend` for sent emails, domains and quota (asks before every call, since it can send); the Stripe plugin's MCP for payments, sessions and webhooks; the Vercel plugin's MCP for deployments, env vars and runtime logs; `prisma-local` (`.mcp.json`) for migration status against the local database (`migrate-reset` is denied); `context7` for library docs. The Stripe CLI is logged into the main account while `.env` uses the sandbox key, so forward webhooks with `stripe listen --api-key <STRIPE_SECRET_KEY from .env> --forward-to localhost:3000/api/webhooks/stripe`.

Also read the Next.js docs shipped with the installed version (`node_modules/next/dist/docs/`) when an API looks different from what you expect — see the block at the end of [AGENTS.md](./AGENTS.md).

## Architecture

### Key Patterns

- **Next.js 16 App Router** with Server Components by default. `'use client'` only when state/effects/browser APIs are needed.
- **Server Actions** live in `src/actions/` (not colocated with components), organized by domain. Named with `Action` suffix: `createContactAction`, `sendNewsletterAction`.
- **Auth:** NextAuth v5 with a single Credentials provider. Use `auth()` in Server Components, `requireAdmin()` from `src/lib/authGuard.ts` in Server Actions. Login lockout: 5 failures / 15 min per email (`src/lib/auth.ts`).
- **Rate limiting:** Postgres sliding window in `src/lib/rateLimit.ts` (`rateLimiters.chat|contact|api|login`, fail-open to Sentry). No Redis.
- **Action return types:** `ActionResult<T>` (with data) or `ActionResultSimple` (void) from `src/types/common.ts`.
- **Prisma Client** is generated to `src/generated/prisma/` — import types from `@/generated/prisma/client`, not `@prisma/client`. Config in `prisma.config.ts`; DB over TLS with pinned CA (`src/lib/dbSsl.ts`).
- **Forms:** React Hook Form + Zod resolver. Schemas in `src/lib/zod.ts`. Toast notifications via Sonner.
- **State:** Zustand store at `src/store/rcweb-store.ts`.
- **Email:** Resend with daily quota control (`src/lib/sendEmailWithQuota.ts`; a send over the quota fails, never "succeeds" silently). Campaigns stop 20 emails below the daily limit (`TRANSACTIONAL_RESERVE` in `src/lib/emailQuota.ts`) and carry one-click `List-Unsubscribe` headers served by `/api/unsubscribe`. React Email templates in `src/lib/email/templates/`, one sender per email in `src/lib/email/senders/` (customer emails go out from `contactus@` with reply-to the admin inbox).
- **i18n:** next-intl v4. English is the default with the historical URLs; Spanish lives under `/es` with translated slugs, all declared once in `src/i18n/routing.ts` (`pathnames`). Public pages sit under `src/app/[locale]/`, the admin under `(backoffice)`. Copy lives in `src/messages/{en,es}.json` (typed); client components only receive the namespaces listed in `src/i18n/clientMessages.ts` or wrapped in `<PageMessages>`. `genPageMetadata({ locale, pathname })` emits canonical + hreflang; `src/app/sitemap.ts` and `robots.ts` derive both languages from `routing.pathnames`.
- **Customer language:** `locale` on `Contact`, `Quote`, `Project` and `Subscription` (default `en`) decides the language of emails and invoices, which run with no request locale: copy in the `Emails` namespace, read with `emailTranslator(locale)` from `src/lib/email/i18n.ts`. It comes from the page the customer used (contact form, Checkout metadata); the admin sets it on a quote and can change it on a project. Admin notifications and marketing campaigns stay in English.
- **Blog:** Markdown in `/content/blog/<slug>.md` (English, canonical: slug, dates, author), parsed with gray-matter via `src/lib/blog.ts`. A Spanish translation is `/content/blog/es/<slug>.md` with only `title`, `description` and `tags` in its front matter; without it the post is absent from `/es/blog` and has no hreflang. Internal links inside a Spanish post use the Spanish URLs (`/es/agendar`). Code blocks keep the same code; only their comments and example texts are translated.
- **Legal pages:** Markdown in `/content/legal/{en,es}/{privacy-policy,terms-of-service,refund-policy}.md`, same sections and anchors in both languages (a vitest checks it), rendered by `src/components/legal/LegalDocument.tsx`. `## Heading {#id}` sets the anchor, `> [!note|warning|danger|success]` makes a callout, `<!-- slot:analytics-opt-out -->` inserts the measurement switch. The "Last updated" date is `LEGAL_LAST_UPDATED` in `src/lib/company.ts`.
- **Invoice PDFs:** private Vercel Blob stores, `rcweb-invoices` (production) and `rcweb-invoices-dev` (preview and local), connected with the `INVOICES` prefix (`INVOICES_STORE_ID`; `INVOICES_READ_WRITE_TOKEN` only for the dev store). `src/lib/blob.ts` is the only module that talks to Blob. A PDF is never linked by its Blob URL: `/api/invoice/[invoiceNumber]` streams it to an admin session or to `?token=<accessToken>`.
- **Errors:** Sentry (`@sentry/nextjs`, tunnel `/monitoring`, `src/instrumentation*.ts`, `src/app/error.tsx`, `global-error.tsx`).
- **Dates:** the business runs on Houston time (`BUSINESS_TIME_ZONE`). Dashboard boundaries ("this month", "this week", chart days) come from `src/lib/businessCalendar.ts`, never from the server clock, which is UTC on Vercel.
- **Runtime:** Node.js everywhere. Do not add `export const runtime = "edge"`.

### Route Groups

- `(admin)/` — protected admin dashboard, CRM, quotes, campaign management. `/projects/[id]` is the project detail (customer, charges, invoices, token links, milestones edited in place); list and detail are Server Components with small client islands that call `router.refresh()` after a Server Action.
- `quote/[token]` — public quote page (accept terms → deposit Checkout)
- `pay/[token]` — Stripe payment pages
- `project/[accessToken]` — public project view links

### Payment Flow (50/50)

Client accepts terms → Stripe Checkout (50%) → Webhook creates `Project` with two `Payment` rows (`deposit` paid, `final` pending) → Invoice PDF generated → Project starts → Admin marks ready → Final 50% payment via `/pay/[token]` → `final` paid, project `completed`.

`Project` holds the customer, plan, status and tokens; `Payment` is one row per charge (`kind`, `amount`, `status`, `method`, `stripeSessionId`, `paidAt`). Invoice, Milestone and TermsAcceptance belong to `Project`. Use `getProjectCharges()` from `src/lib/project/charges.ts` to read the deposit/final rows. A charge paid outside Stripe (Zelle, cash) is recorded by the admin with `recordManualPaymentAction()` from the project detail: it marks the row paid with its `method`, completes the project when it is the final payment and sends the same invoices as the webhook. A project is never completed by hand.

**Sales tax:** Stripe Tax adds it at Checkout (`automatic_tax`, registered in Texas, default code Website Design). `Payment.amount` is before tax, so it is the revenue; `Payment.taxAmount` is what was collected, from `session.total_details.amount_tax` or typed by the admin on a manual payment. Invoices use those values, never a fixed rate.

**Quotes:** the three "Get a Quote" offers (and anything custom) are sold through a `Quote` row the admin writes at `/quotes/new` (draft → sent, 30-day validity, "expired" derived from `expiresAt`, see `src/lib/quote/`). The customer reads it at `/quote/[token]`, accepts the terms and pays the deposit through `acceptQuoteAction()` → `createInitialPaymentCheckout()` with `quoteId` in the metadata; the webhook creates the `Project` as usual and `markQuoteAccepted()` links the quote and marks the lead WON. Sending a quote moves the lead to PROPOSAL_SENT.

`createProjectFromDeposit()` in `src/lib/project/createProjectFromDeposit.ts` is the **only** place that creates a `Project`: the Stripe webhook calls it when a deposit session completes, and `createProjectFromQuoteAction()` (admin, "Deposit received" on a sent quote) when the deposit arrived by Zelle or cash. A customer can choose Zelle on `/quote/[token]` (`requestZellePaymentAction()` records the terms acceptance on the `Quote` and emails the admin; the option only shows while `ZELLE_PAYMENT.contact` in `src/lib/company.ts` is set). `/payment-success` just reads (waits briefly for the webhook, then shows a "finishing up" state). Checkout Session metadata is defined once in `src/lib/checkoutMetadata.ts` (Zod): actions build it from the `*Input` types, the webhook parses it before touching the database. One lookup key per flow: webhook by `projectCode` (initial) / `projectId` (final), success page by the deposit's `stripeSessionId`, public pages by `accessToken`, manual form by email + code. The deposit session is built by `createInitialPaymentCheckout()` in `src/lib/project/initialPaymentCheckout.ts` (catalogue checkout and quotes); the final-payment session by `openFinalPaymentCheckout()` in `src/lib/project/finalPaymentCheckout.ts`, shared by the form action and `/pay/[token]`. A charge is paid once: a quote (`Quote.checkoutSessionId`) and a final payment (`Payment.checkoutSessionId`) keep a single open Checkout Session, returned on every new visit and expired when the sale changes or is paid another way. A second payment of a settled final charge is never recorded: the webhook emails the admin to refund it (`reportUnrecordedFinalPayment()`).

## Testing

- **Vitest** for pure logic (`src/lib/*.test.ts`); mock Prisma/Sentry with `vi.hoisted` + `vi.mock`.
- **Playwright** in `e2e/` against `next dev -p 3100`; admin tests use `TEST_ADMIN_*` from `.env.test` (never real credentials). The test server starts with a fake Resend key, no Blob token, no Sentry DSN and its own webhook secret (`webServer.env` in `playwright.config.ts`), so the suite never reaches a real service. Stop any other `next dev` in the repo first: Next allows one per directory.
- **Money flow:** `src/app/api/webhooks/stripe/route.test.ts` drives the webhook route with signed events (everything else mocked); `e2e/payment-journey.spec.ts` walks quote → deposit → ready → final payment → completed against the real database, delivering the two `checkout.session.completed` events signed (`e2e/support/payments.ts`) instead of paying in Stripe Checkout.
- **CI** (`.github/workflows/ci.yml`): lint → `next typegen` → tsc → vitest, then e2e with a Postgres service. Keep it green before merging.

## Code Conventions

- **TypeScript only**, strict mode
- **Imports:** `@/*` maps to `./src/*`
- **Files:** camelCase for modules in `src/lib` and `src/actions` (`checkoutMetadata.ts`, `rateLimit.ts`); kebab-case for routes and MDX. **Components:** PascalCase. **Actions:** camelCase + `Action` suffix.
- **Styling:** Tailwind CSS v4, mobile-first; theme tokens (`--color-*`, `--animate-*`) in `src/app/globals.css`. No styled-jsx. Headless UI for interactive components. Heroicons for icons. Framer Motion for animations.
- **Validation:** Always validate with Zod before DB operations.
- **Data fetching:** Use `Promise.all()` for independent parallel fetches — never waterfall.

## Performance Rules

Follow Vercel Engineering's React Best Practices (64 rules, v1.0.0) via the `vercel:react-best-practices` skill, ordered CRITICAL → LOW. Priority summary in [AGENTS.md](./AGENTS.md). Key ones: eliminate waterfalls, defer awaits, parallel fetching, proper `'use client'` boundaries, no barrel imports.

## Git

- Descriptive commits in English
- **DO NOT** include mentions of Claude, AI, or "Generated with" in commits
- **DO NOT** add Co-Authored-By from Claude/Anthropic

## Shorthand Commands

- `sr` → respond only (no tool execution)
- `rv` → review and respond (no code modification)
