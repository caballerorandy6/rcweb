import { chromium, type FullConfig } from "@playwright/test";

// `next dev` compiles each route the first time it is requested. When that
// happens while tests run in parallel, the dev server rebuilds mid-test
// ("Fast Refresh rebuilding", "Connection closed"): a Server Action is lost or
// router.refresh() never lands, and a correct test fails at random. Visiting
// every route the suite uses once, before any test starts, compiles them all
// up front (server and client code), so the tests only meet warm routes.
//
// Runs as globalSetup: the config-level webServer is already up by then.
// One URL per route file is enough; the status does not matter (a 404 still
// compiles the route).
const publicPaths = [
  "/",
  "/es",
  "/services",
  "/services/web-design-houston",
  "/about",
  "/blog",
  "/blog/how-much-does-a-website-cost-houston-2026",
  "/schedule",
  "/projects-portfolio",
  "/privacy-policy",
  "/terms-of-service",
  "/refund-policy",
  "/es/casos-de-exito/clinica-gessner",
  "/this-page-does-not-exist",
  "/quote/00000000-0000-4000-8000-000000000000",
  "/pay/00000000-0000-4000-8000-000000000000",
  "/project/00000000-0000-4000-8000-000000000000",
  "/final-payment",
  "/payment-complete",
  "/unsubscribe",
  "/es/presupuesto/00000000-0000-4000-8000-000000000000",
  "/admin/login",
];

const adminPaths = [
  "/admin-dashboard",
  "/contacts?action=new",
  "/quotes",
  "/quotes/new",
  "/projects",
  "/projects/00000000-0000-4000-8000-000000000000",
  "/manage-invoices",
];

export default async function warmup(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL;
  if (!baseURL) return;

  const browser = await chromium.launch();
  const page = await browser.newPage({ baseURL });
  const visit = async (path: string) => {
    try {
      await page.goto(path, { waitUntil: "load", timeout: 120_000 });
    } catch (error) {
      // A route that fails here will fail its own test with a clear message
      console.warn(`[warmup] ${path}: ${error instanceof Error ? error.message : error}`);
    }
  };

  const started = Date.now();
  for (const path of publicPaths) await visit(path);

  const email = process.env.TEST_ADMIN_EMAIL;
  const password = process.env.TEST_ADMIN_PASSWORD;
  if (email && password) {
    // Same login as the specs; one success does not touch the lockout counter
    await visit("/admin/login");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password").fill(password);
    await page.getByRole("button", { name: "Sign In" }).click();
    await page.waitForURL(/\/admin-dashboard$/, { timeout: 120_000 }).catch(() => {
      console.warn("[warmup] admin login did not reach the dashboard");
    });
    for (const path of adminPaths) await visit(path);
  }

  await browser.close();
  console.log(`[warmup] ${publicPaths.length + adminPaths.length} routes compiled in ${Math.round((Date.now() - started) / 1000)}s`);
}
