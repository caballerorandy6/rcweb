import { expect, test, type Browser, type Page } from "@playwright/test";
import { db, disconnect, hasLocalDatabase } from "./support/payments";

// What the browser does with a form when React is not there to send it: the
// scripts are still on their way, or JavaScript is off. Without a `method` it
// is a GET that writes every field, password included, in the address. See
// src/lib/forms/notSent.ts.
const email = process.env.TEST_ADMIN_EMAIL;
const password = process.env.TEST_ADMIN_PASSWORD;

const NOT_SIGNED_IN = /You are not signed in: the page was still loading/;
const NOT_SAVED = /Nothing was saved: the page was still loading/;

/** Every address the page asks for from now on, redirects included */
function addresses(page: Page) {
  const seen: string[] = [];
  page.on("request", (request) => seen.push(request.url()));
  page.on("framenavigated", (frame) => seen.push(frame.url()));
  return seen;
}

/** Holds back the scripts until the returned function is called */
async function delayScripts(page: Page) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await released;
    // The page that asked for it may be gone by now
    await route.continue().catch(() => {});
  });
  return release;
}

async function fillSignIn(page: Page, secret: string) {
  await page.getByPlaceholder("Email").fill(email!);
  await page.getByPlaceholder("Password").fill(secret);
  await page.getByRole("button", { name: "Sign In" }).click();
}

test.describe("admin sign-in before React", () => {
  test.skip(!email || !password, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set");

  async function expectNothingLeaked(seen: string[]) {
    expect(seen.some((url) => url.includes("/api/form-not-sent"))).toBe(true);
    for (const url of seen) {
      expect(url).not.toContain("password=");
      expect(url).not.toContain("email=");
    }
  }

  test("without JavaScript it stays on the login page and says so", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/admin/login");
    await expect(page.getByText(NOT_SIGNED_IN)).toBeHidden();

    const seen = addresses(page);
    // Twice: the person can try again
    for (let attempt = 1; attempt <= 2; attempt++) {
      await fillSignIn(page, "fake-password-1");
      await expect(page).toHaveURL(/\/admin\/login#login-not-sent$/);
      await expect(page.getByText(NOT_SIGNED_IN)).toBeVisible();
      await expect(page.getByPlaceholder("Password")).toHaveValue("");
    }
    await expectNothingLeaked(seen);
    expect((await context.cookies()).filter((cookie) => cookie.name.includes("session-token"))).toEqual([]);
    await context.close();
  });

  test("with the scripts delayed it asks again, and then signs in", async ({ page }) => {
    const releaseScripts = await delayScripts(page);
    await page.goto("/admin/login", { waitUntil: "commit" });
    const seen = addresses(page);

    await fillSignIn(page, "fake-password-1");
    await expect(page).toHaveURL(/\/admin\/login#login-not-sent$/);
    await expect(page.getByText(NOT_SIGNED_IN)).toBeVisible();

    releaseScripts();
    await page.waitForLoadState("load");
    // The button that shows the password only answers once React runs
    const secret = page.getByPlaceholder("Password");
    await expect(async () => {
      if ((await secret.getAttribute("type")) === "password") await secret.locator("..").getByRole("button").click();
      await expect(secret).toHaveAttribute("type", "text", { timeout: 500 });
    }).toPass({ timeout: 15_000 });

    await fillSignIn(page, password!);
    await expect(page).toHaveURL(/\/admin-dashboard$/, { timeout: 15_000 });
    await expectNothingLeaked(seen);
  });
});

test.describe("new contact before React", () => {
  test.skip(!email || !password, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set");
  test.skip(!hasLocalDatabase, "counts contacts by hand: local database only");
  // A name per block: another worker may be in the middle of the other one
  test.afterAll(async () => {
    await db().contact.deleteMany({ where: { name: { startsWith: "E2E Early " } } });
    await disconnect();
  });

  test("says that nothing was saved, and then saves", async ({ page }) => {
    const stamp = Date.now().toString();
    const contactEmail = `early-e2e-${stamp}@rcweb.test`;
    const saved = () => db().contact.count({ where: { emails: { some: { email: contactEmail } } } });

    await page.goto("/admin/login");
    await fillSignIn(page, password!);
    await expect(page).toHaveURL(/\/admin-dashboard$/, { timeout: 15_000 });

    const fillContact = async () => {
      await page.getByLabel("Name", { exact: true }).fill(`E2E Early ${stamp}`);
      await page.getByLabel("Email", { exact: true }).fill(contactEmail);
      await page.getByLabel("Phone", { exact: true }).fill(`7135${stamp.slice(-6)}`);
      await page.getByRole("button", { name: "Save contact" }).click();
    };

    const releaseScripts = await delayScripts(page);
    await page.goto("/contacts?action=new", { waitUntil: "commit" });
    await fillContact();
    await expect(page).toHaveURL(/\/contacts\?action=new#new-contact-not-sent$/);
    await expect(page.getByText(NOT_SAVED)).toBeVisible();
    expect(await saved()).toBe(0);

    releaseScripts();
    await page.waitForLoadState("load");
    // The form's own button only answers once React runs
    const toggle = page.getByRole("button", { name: /^(Close form|\+ Add Contact)$/ });
    await expect(async () => {
      if ((await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "false", { timeout: 500 });
    }).toPass({ timeout: 15_000 });
    await toggle.click();

    await fillContact();
    await expect(page.getByText(NOT_SAVED)).toBeHidden();
    await expect(page.getByRole("heading", { level: 2, name: "New contact" })).toBeHidden({ timeout: 15_000 });
    expect(await saved()).toBe(1);
  });
});

test.describe("typed before React, sent after", () => {
  test.skip(!email || !password, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set");
  test.skip(!hasLocalDatabase, "counts contacts by hand: local database only");
  test.afterAll(async () => {
    await db().contact.deleteMany({ where: { name: { startsWith: "E2E Typed " } } });
    await disconnect();
  });

  test("the new contact keeps what was typed", async ({ page }) => {
    const stamp = Date.now().toString();
    const contactEmail = `typed-e2e-${stamp}@rcweb.test`;
    await page.goto("/admin/login");
    await fillSignIn(page, password!);
    await expect(page).toHaveURL(/\/admin-dashboard$/, { timeout: 15_000 });

    const releaseScripts = await delayScripts(page);
    await page.goto("/contacts?action=new", { waitUntil: "commit" });
    await page.getByLabel("Name", { exact: true }).fill(`E2E Typed ${stamp}`);
    await page.getByLabel("Email", { exact: true }).fill(contactEmail);
    await page.getByLabel("Phone", { exact: true }).fill(`2815${stamp.slice(-6)}`);
    await page.getByLabel("Preferred channel").selectOption("whatsapp");
    await page.getByLabel("Marketing emails").check();
    releaseScripts();
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Save contact" }).click();

    await expect(page.getByRole("heading", { level: 2, name: "New contact" })).toBeHidden({ timeout: 15_000 });
    const contact = await db().contact.findFirst({ where: { emails: { some: { email: contactEmail } } } });
    expect(contact).toMatchObject({ preferredChannel: "whatsapp", marketingConsent: true });
  });
});

test("the newsletter form sees an address typed before React", async ({ page }) => {
  // Never reaches the action, which would send a real email
  await page.route("**/blog", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  const releaseScripts = await delayScripts(page);
  await page.goto("/blog", { waitUntil: "commit" });
  const form = page.locator("form");
  const address = form.locator("input[name=email]");
  await address.fill("typed@example.com");
  releaseScripts();
  await page.waitForLoadState("networkidle");
  await form.locator("button[type=submit]").click();

  await expect(page.getByText("Subscribing").or(page.locator("[data-sonner-toast]")).first()).toBeVisible();
  await expect(address).not.toHaveAttribute("aria-invalid", "true");
  await expect(address).toHaveValue("typed@example.com");
});

test.describe("public forms without JavaScript", () => {
  const TYPED = "early@example.com";

  async function sendWithoutJavaScript(browser: Browser, path: string, notice: RegExp) {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(path);
    const count = await page.locator("form").count();
    expect(count).toBeGreaterThan(0);

    for (let i = 0; i < count; i++) {
      await page.goto(path);
      const form = page.locator("form").nth(i);
      const seen = addresses(page);
      await form.locator("input[name=email]").fill(TYPED);
      await form.locator("button[type=submit]").click();

      await expect(form.getByText(notice)).toBeVisible();
      expect(new URL(page.url()).pathname).toBe(path);
      for (const url of seen) expect(url).not.toMatch(/early(@|%40)example/);
    }
    await context.close();
  }

  for (const path of ["/", "/schedule", "/blog", "/blog/signs-houston-business-website-needs-redesign", "/manage-subscription"]) {
    test(`${path} keeps the details out of the address`, async ({ browser }) => {
      await sendWithoutJavaScript(browser, path, /I did not get this: the page was still loading/);
    });
  }

  test("/es says it in Spanish", async ({ browser }) => {
    await sendWithoutJavaScript(browser, "/es", /No me llegó: la página todavía se estaba cargando/);
  });
});
