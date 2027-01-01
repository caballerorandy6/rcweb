import { expect, test, type Page } from "@playwright/test";
import { db, disconnect, hasLocalDatabase } from "./support/payments";

// Admin contacts and invoices: the dashboard shortcut opens the "new contact"
// form, a hand-made lead gets a pipeline status and can be deleted after an
// inline confirmation; the invoices page shares the dashboard's revenue figure.
// Uses the local test admin from .env.test (created by `npm run seed:dev`).
const email = process.env.TEST_ADMIN_EMAIL;
const password = process.env.TEST_ADMIN_PASSWORD;

async function signIn(page: Page) {
  await page.goto("/admin/login");
  await page.getByPlaceholder("Email").fill(email!);
  await page.getByPlaceholder("Password").fill(password!);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/admin-dashboard$/, { timeout: 15_000 });
}

/**
 * Waits until React runs on /contacts. After a full page load the server has
 * already sent everything, the open form included: typing before React starts is
 * lost, and "Save contact" submits the form natively without saving anything.
 * The button that opens and closes the form only answers once React runs, so it
 * is pressed until it does, and then once more to leave the form as it was.
 */
async function contactsReady(page: Page) {
  const toggle = page.getByRole("button", { name: /^(Close form|\+ Add Contact)$/ });
  const initial = (await toggle.getAttribute("aria-expanded"))!;
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) === initial) await toggle.click();
    await expect(toggle).not.toHaveAttribute("aria-expanded", initial, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", initial);
}

test.describe("admin contacts", () => {
  test.skip(!email || !password, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set");

  test("adds a lead by hand, moves it through the pipeline and deletes it", async ({ page }) => {
    const stamp = Date.now().toString();
    const name = `E2E Lead ${stamp}`;
    const contactEmail = `lead-e2e-${stamp}@rcweb.test`;
    // Phones are unique in the database: one per run
    const phone = `3465${stamp.slice(-6)}`;

    await signIn(page);

    await test.step("the dashboard shortcut opens the form", async () => {
      await page.getByRole("link", { name: /Add contact/i }).click();
      await expect(page).toHaveURL(/\/contacts\?action=new$/);
      await expect(page.getByRole("heading", { level: 1, name: "Contacts" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: "New contact" })).toBeVisible();
      // The click may beat React on the dashboard too, and then it is a full load
      await contactsReady(page);
      await expect(page.getByRole("heading", { level: 2, name: "New contact" })).toBeVisible();
    });

    await test.step("save the contact", async () => {
      await page.getByLabel("Name", { exact: true }).fill(name);
      await page.getByLabel("Email", { exact: true }).fill(contactEmail);
      await page.getByLabel("Phone", { exact: true }).fill(phone);
      await page.getByLabel("Interested in").selectOption("website-redesign");
      await page.getByLabel(/Marketing texts/).check();
      await page.getByRole("button", { name: "Save contact" }).click();

      await expect(page.getByRole("heading", { level: 2, name: "New contact" })).toBeHidden({ timeout: 15_000 });
    });

    const row = page.getByRole("row", { name: new RegExp(contactEmail) });

    await test.step("the new lead is listed as manual and new", async () => {
      await expect(row).toBeVisible({ timeout: 15_000 });
      await expect(row).toContainText("Manual entry");
      await expect(row).toContainText("Website Redesign");
      await expect(row.getByLabel(`Lead status for ${name}`)).toHaveValue("NEW");
    });

    await test.step("email and SMS permissions change separately", async () => {
      await expect(row).toContainText("EmailNo");
      await expect(row).toContainText("SMS Yes");
      await row.getByRole("button", { name: "Edit" }).click();
      await row.getByLabel("Email", { exact: true }).check();
      await row.getByLabel(`SMS +1${phone}`).uncheck();
      await row.getByRole("button", { name: "Save" }).click();
      await expect(row).toContainText("EmailYes", { timeout: 15_000 });
      await expect(row).toContainText("SMS No");
    });

    await test.step("change the lead status", async () => {
      await row.getByLabel(`Lead status for ${name}`).selectOption("CONTACTED");
      await expect(page.getByText(`${name}: Contacted`)).toBeVisible({ timeout: 15_000 });
      await page.reload();
      await expect(row.getByLabel(`Lead status for ${name}`)).toHaveValue("CONTACTED");
      await contactsReady(page);
    });

    await test.step("the search narrows the list", async () => {
      const search = page.getByLabel("Search contacts");
      await search.fill(contactEmail);
      await expect(row).toBeVisible();
      await expect(page.getByRole("row")).toHaveCount(2); // header + the lead

      await search.fill("nobody-matches-this@rcweb.test");
      await expect(page.getByText("No contacts match that search.")).toBeVisible();
      await search.clear();
      await expect(row).toBeVisible();
    });

    await test.step("deleting asks for confirmation first", async () => {
      await row.getByRole("button", { name: "Delete" }).click();
      await expect(row.getByText(`Delete ${name}?`)).toBeVisible();
      await row.getByRole("button", { name: "Keep" }).click();
      await expect(row.getByRole("button", { name: "Delete" })).toBeVisible();

      await row.getByRole("button", { name: "Delete" }).click();
      await row.getByRole("button", { name: "Yes, delete" }).click();
      await expect(row).toHaveCount(0, { timeout: 15_000 });
    });
  });
});

test.describe("admin contact pages", () => {
  test.skip(!email || !password, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set");
  test.skip(!hasLocalDatabase, "writes test contacts by hand: local database only");

  const stamp = Date.now().toString();
  const tag = `E2E Page ${stamp}`;

  test.beforeAll(async () => {
    await db().contact.createMany({
      data: Array.from({ length: 53 }, (_, i) => ({
        // "a_b" and "a-b": the search takes "_" literally
        name: `${tag} ${i === 0 ? "a_b" : i === 1 ? "a-b" : i}`,
        source: "manual",
        // Old, so they do not push the other tests' contacts off the first page
        createdAt: new Date("2020-01-01T00:00:00Z"),
      })),
    });
  });

  test.afterAll(async () => {
    await db().contact.deleteMany({ where: { name: { startsWith: tag } } });
    await disconnect();
  });

  test("shows 50 at a time and keeps the search in the address", async ({ page }) => {
    await signIn(page);
    await page.goto("/contacts");
    await contactsReady(page);
    const search = page.getByLabel("Search contacts");
    const rows = page.getByRole("row");

    await search.fill(tag);
    await expect(page.getByText("1–50 of 53 matches")).toBeVisible({ timeout: 15_000 });
    await expect(rows).toHaveCount(51); // header + 50

    await page.getByRole("link", { name: "Next" }).click();
    await expect(page.getByText("51–53 of 53 matches")).toBeVisible({ timeout: 15_000 });
    await expect(rows).toHaveCount(4);
    await expect(page.getByText("Page 2 of 2")).toBeVisible();
    await expect(page.getByRole("link", { name: "Next" })).toHaveCount(0);

    await page.reload();
    await expect(search).toHaveValue(tag);
    await expect(rows).toHaveCount(4);
    await contactsReady(page);

    await page.goBack();
    await expect(rows).toHaveCount(51);

    await search.fill(`${tag} a_b`);
    await expect(rows).toHaveCount(2);
    await expect(page.getByRole("navigation", { name: "Contact pages" })).toHaveCount(0);

    // Past the last page: the last one
    await page.goto(`/contacts?q=${encodeURIComponent(tag)}&page=99`);
    await expect(page.getByText("51–53 of 53 matches")).toBeVisible({ timeout: 15_000 });
  });
});

test.describe("admin contact messages", () => {
  test.skip(!email || !password, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set");
  test.skip(!hasLocalDatabase, "writes test contacts by hand: local database only");

  const stamp = Date.now().toString();
  const writer = { name: `E2E Writer ${stamp}`, email: `writer-e2e-${stamp}@rcweb.test`, phone: `+13466${stamp.slice(-6)}` };
  const silent = { name: `E2E Silent ${stamp}`, email: `silent-e2e-${stamp}@rcweb.test`, phone: `+13467${stamp.slice(-6)}` };
  const newest = "We need a new site.\nCall after 5pm <b>please</b>";

  test.beforeAll(async () => {
    await db().contact.create({
      data: {
        name: writer.name,
        source: "contact_form",
        emails: { create: { email: writer.email } },
        phones: { create: { phone: writer.phone } },
        messages: {
          create: [
            { body: "First question about a store", source: "schedule_page", createdAt: new Date("2026-11-20T18:00:00Z") },
            // 03:30 UTC on Dec 1 is still Nov 30 in Houston
            { body: newest, source: "contact_form", serviceInterest: "website-redesign", createdAt: new Date("2026-12-01T03:30:00Z") },
          ],
        },
      },
    });
    await db().contact.create({
      data: {
        name: silent.name,
        source: "manual",
        emails: { create: { email: silent.email } },
        phones: { create: { phone: silent.phone } },
      },
    });
  });

  test.afterAll(async () => {
    // Their messages go with them (cascade)
    await db().contact.deleteMany({ where: { name: { in: [writer.name, silent.name] } } });
    await disconnect();
  });

  test("shows what a contact wrote on the form, newest first", async ({ page }, testInfo) => {
    await signIn(page);
    await page.goto("/contacts");
    await contactsReady(page);
    await page.getByLabel("Search contacts").fill(`e2e-${stamp}@rcweb.test`);

    const row = page.getByRole("row", { name: new RegExp(writer.email) });
    const toggle = row.getByRole("button", { name: `2 messages from ${writer.name}` });

    await test.step("a contact without saved messages shows no messages control", async () => {
      const quiet = page.getByRole("row", { name: new RegExp(silent.email) });
      await expect(quiet).toBeVisible({ timeout: 15_000 });
      await expect(quiet.getByRole("button", { name: /message/i })).toHaveCount(0);
      await expect(quiet).not.toContainText(/message/i);
    });

    const list = page.getByRole("list", { name: `Messages from ${writer.name}, newest first` });
    const items = list.getByRole("listitem");

    await test.step("the messages open under the contact", async () => {
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.click();
      await expect(items).toHaveCount(2, { timeout: 15_000 });
      await expect(items.nth(0)).toContainText("Nov 30, 2026, 9:30 PM · Contact form · Website Redesign");
      await expect(items.nth(1)).toContainText("Nov 20, 2026, 12:00 PM · Schedule page");
      await expect(items.nth(1)).toContainText("First question about a store");
    });

    await test.step("the text keeps its line breaks and is never HTML", async () => {
      const body = items.nth(0).getByText("We need a new site.");
      await expect(body).toHaveText(newest, { useInnerText: true });
      await expect(body).toHaveCSS("white-space", "pre-wrap");
      await expect(body.locator("b")).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath("messages-desktop.png"), fullPage: true });
    });

    await test.step("on a phone the text fits the screen", async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      // Loaded again at that width, as a phone would
      await page.reload();
      await contactsReady(page);
      await page.getByLabel("Search contacts").fill(`e2e-${stamp}@rcweb.test`);
      await toggle.click();
      await expect(items).toHaveCount(2, { timeout: 15_000 });
      // The table scrolls inside its card; the page itself never does
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      const box = await items.nth(0).boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
      await page.screenshot({ path: testInfo.outputPath("messages-mobile.png") });
    });

    await test.step("and they close again", async () => {
      await row.getByRole("button", { name: `Hide messages from ${writer.name}` }).click();
      await expect(list).toHaveCount(0);
    });
  });
});

test.describe("admin invoices", () => {
  test.skip(!email || !password, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD not set");

  test("shows the invoices with the dashboard's revenue", async ({ page }) => {
    await signIn(page);

    // Revenue (Month) card: "Total: $X" is the figure the invoices page must
    // repeat. The dashboard shows whole dollars, the invoices page cents.
    const dollars = (text: string | undefined) => Math.round(Number(text?.replace(/[$,]/g, "")));
    const revenueCard = page.getByText("Revenue (Month)").locator("..");
    await expect(revenueCard).toBeVisible();
    const total = (await revenueCard.textContent())?.match(/Total: (\$[\d,]+)/)?.[1];

    await page.goto("/manage-invoices");
    await expect(page.getByRole("heading", { level: 1, name: "Invoices" })).toBeVisible();
    await expect(page.getByText("Total invoices")).toBeVisible();
    await expect(page.getByText("Total revenue")).toBeVisible();
    if (total) {
      const card = await page.getByText("Total revenue").locator("..").textContent();
      expect(dollars(card?.match(/\$[\d,]+(\.\d+)?/)?.[0])).toBe(dollars(total));
    }
  });
});
