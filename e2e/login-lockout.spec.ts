import { expect, test, type Page } from "@playwright/test";

const adminEmail = process.env.TEST_ADMIN_EMAIL;
const adminPassword = process.env.TEST_ADMIN_PASSWORD;

// Failed attempts are counted per place (see src/lib/loginGuard.ts): each test
// says it comes from its own address, so it never locks the other suites
const place = (block: string) => ({
  "x-forwarded-for": `${block}.${Math.floor(Math.random() * 254) + 1}`,
});

const LOCKED = "Too many failed attempts. Please try again in 15 minutes.";

async function signIn(page: Page, email: string, password: string) {
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  const answer = page.waitForResponse((response) => response.url().includes("/api/auth/callback/credentials"));
  await page.getByRole("button", { name: "Sign In" }).click();
  await answer;
}

/** Five wrong passwords and a sixth that is refused */
async function lock(page: Page, email: string) {
  await page.goto("/admin/login");
  for (let attempt = 1; attempt <= 5; attempt++) {
    // 8+ characters so the form's own validation lets the request through
    await signIn(page, email, `wrong-password-${attempt}`);
    await expect(page.getByText("Invalid email or password").last()).toBeVisible();
  }
  await signIn(page, email, "wrong-password-6");
  await expect(page.getByText(LOCKED)).toBeVisible();
}

test("locks the sign-in after five failed attempts", async ({ browser }) => {
  const context = await browser.newContext({ extraHTTPHeaders: place("198.51.100") });
  await lock(await context.newPage(), `lockout-${Date.now()}@rcweb.test`);
  await context.close();
});

test("failing with the admin's email does not lock the admin out", async ({ browser }) => {
  test.skip(!adminEmail || !adminPassword, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set");

  const stranger = await browser.newContext({ extraHTTPHeaders: place("203.0.113") });
  await lock(await stranger.newPage(), adminEmail!);
  // Not even with the right password from there
  await signIn(stranger.pages()[0], adminEmail!, adminPassword!);
  await expect(stranger.pages()[0]).toHaveURL(/\/admin\/login$/);
  await stranger.close();

  // Typed the way a phone does, with a capital
  const admin = await browser.newContext({ extraHTTPHeaders: place("192.0.2") });
  const page = await admin.newPage();
  await page.goto("/admin/login");
  await signIn(page, adminEmail![0].toUpperCase() + adminEmail!.slice(1), adminPassword!);
  await expect(page).toHaveURL(/\/admin-dashboard$/, { timeout: 15_000 });

  // Only the sign-in endpoints get it, and scripts cannot read it
  const device = (await admin.cookies()).find((cookie) => cookie.name === "rcweb.login-device");
  expect(device).toMatchObject({ httpOnly: true, path: "/api/auth", sameSite: "Strict" });
  await admin.close();
});
