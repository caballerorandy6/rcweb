import { expect, test } from "@playwright/test";

// Every public page must render (no 500) with exactly one visible h1, in
// both languages (Spanish lives under /es with translated slugs).
const pages = [
  "/services",
  "/about",
  "/blog",
  "/blog/how-much-does-a-website-cost-houston-2026",
  "/schedule",
  "/projects-portfolio",
  "/privacy-policy",
  "/terms-of-service",
  "/refund-policy",
  "/es",
  "/es/servicios",
  "/es/sobre-mi",
  "/es/blog",
  "/es/blog/how-much-does-a-website-cost-houston-2026",
  "/es/agendar",
  "/es/portafolio",
  "/es/politica-de-privacidad",
  "/es/terminos-de-servicio",
  "/es/politica-de-reembolso",
];

for (const path of pages) {
  test(`${path} renders with a single h1`, async ({ page }) => {
    const response = await page.goto(path);

    expect(response?.status()).toBe(200);
    const headings = page.getByRole("heading", { level: 1 });
    await expect(headings.first()).toBeVisible();
    await expect(headings).toHaveCount(1);
  });
}

test("the Spanish privacy policy keeps the shared anchors and the measurement switch", async ({ page }) => {
  await page.goto("/es/politica-de-privacidad#cookies");
  await expect(page.locator("section#cookies")).toBeVisible();
  await expect(page.locator("section#youtube")).toBeAttached();
  await expect(page.getByRole("checkbox", { name: /Google Analytics/ })).toBeVisible();
});

test("an unknown page is a 404 titled in the page language", async ({ page }) => {
  const english = await page.goto("/this-page-does-not-exist");
  expect(english?.status()).toBe(404);
  await expect(page).toHaveTitle(/Page Not Found/);

  const spanish = await page.goto("/es/esta-pagina-no-existe");
  expect(spanish?.status()).toBe(404);
  await expect(page).toHaveTitle(/Página no encontrada/);
});

// [page, same page in the other language, code shown in the switch]
const languagePairs = [
  ["/", "/es", "ES"],
  ["/es/sobre-mi", "/about", "EN"],
  ["/es/servicios/diseno-web-houston", "/services/web-design-houston", "EN"],
  ["/blog/how-much-does-a-website-cost-houston-2026", "/es/blog/how-much-does-a-website-cost-houston-2026", "ES"],
] as const;

for (const [path, other, code] of languagePairs) {
  test(`the language switch on ${path} links straight to ${other}`, async ({ page }) => {
    await page.goto(`${path}?utm_source=qa`);
    const link = page.getByRole("banner").getByRole("link", { name: new RegExp(`^${code}, `) }).first();
    await expect(link).toHaveAttribute("href", `${other}?utm_source=qa`);

    const response = await page.request.get(other, { maxRedirects: 0 });
    expect(response.status()).toBe(200);
  });
}

test("a post's share image is served without a redirect", async ({ page }) => {
  await page.goto("/blog/how-much-does-a-website-cost-houston-2026");
  const image = new URL((await page.locator('meta[property="og:image"]').getAttribute("content"))!);

  const response = await page.request.get(image.pathname + image.search, { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("image/");
});

test("a Spanish case study links to the Spanish service page", async ({ page }) => {
  await page.goto("/es/casos-de-exito/clinica-gessner");
  await expect(page.locator('main a[href="/es/servicios/diseno-web-houston"]').first()).toBeVisible();
});

test("turning measurement off switches Google Analytics off on every page", async ({ page }) => {
  const gaDisabled = () =>
    page.evaluate(() =>
      Object.keys(window).some((key) => key.startsWith("ga-disable-") && Reflect.get(window, key) === true)
    );

  await page.goto("/privacy-policy");
  expect(await gaDisabled()).toBe(false);
  await page.getByRole("checkbox", { name: /Google Analytics/ }).uncheck();
  expect(await gaDisabled()).toBe(true);

  // Read from storage before gtag.js loads
  await page.goto("/services");
  expect(await gaDisabled()).toBe(true);
});
