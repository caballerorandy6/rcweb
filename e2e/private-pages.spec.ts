import { expect, test, type Page } from "@playwright/test";

// The URL of a customer page is the credential (token, Checkout Session id,
// email). Those pages live under their own root layout with no analytics
// (src/config/privateRoutes.ts). Here the claim is checked in a real browser:
// nothing about them reaches Google, Meta or LinkedIn, on the first view or
// when the visitor moves between them and the public site.

const TRACKERS =
  /googletagmanager\.com|google-analytics\.com|analytics\.google\.com|doubleclick\.net|googleadservices\.com|googlesyndication\.com|facebook\.(?:com|net)|licdn\.com|linkedin\.com/;

const EMAIL = "ana.private@example.com";
const TOKEN = "e2e-secret-token-5f2c";
const UNSUBSCRIBE = `/unsubscribe?email=${encodeURIComponent(EMAIL)}&token=${TOKEN}`;
const QUOTE = "/quote/00000000-0000-4000-8000-000000000000";

/** Every request the page makes, with what it sends in its body */
function recordRequests(page: Page) {
  const requests: { url: string; body: string }[] = [];
  page.on("request", (request) => requests.push({ url: request.url(), body: request.postData() ?? "" }));
  return requests;
}

const isOutside = (url: string, baseURL: string) => new URL(url).origin !== new URL(baseURL).origin;

/** Past the window load event and the idle callback `lazyOnload` scripts wait for */
async function settle(page: Page) {
  await page.waitForLoadState("load");
  await page.waitForTimeout(1500);
}

const hasGoogleTag = (page: Page) =>
  page.evaluate(() => typeof window.gtag === "function" || Array.isArray(window.dataLayer));

test("a public page does load the Google tag (control)", async ({ page }) => {
  const requests = recordRequests(page);
  await page.goto("/blog");
  await settle(page);

  expect(await hasGoogleTag(page)).toBe(true);
  expect(requests.some(({ url }) => url.includes("googletagmanager.com/gtag/js"))).toBe(true);
});

for (const [name, path] of [
  ["a page with the email and token in the query", UNSUBSCRIBE],
  ["a page with the token in the path", QUOTE],
  ["the same page in Spanish", QUOTE.replace("/quote/", "/es/presupuesto/")],
  ["the Stripe return page", "/payment-complete?code=AB12CD"],
] as const) {
  test(`${name} sends nothing to analytics or ad platforms`, async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    const response = await page.goto(path);
    await settle(page);

    // No tag on the page at all, so no later event can leak either
    expect(await hasGoogleTag(page)).toBe(false);
    expect(await page.evaluate(() => "fbq" in window || "lintrk" in window)).toBe(false);
    expect(requests.map(({ url }) => url).filter((url) => TRACKERS.test(url))).toEqual([]);

    // And nothing in the address reaches any other host, in a URL or a body
    const secrets = [EMAIL, encodeURIComponent(EMAIL), TOKEN, "00000000-0000-4000-8000-000000000000", "AB12CD"];
    const leaks = requests
      .filter(({ url }) => isOutside(url, baseURL!))
      .filter(({ url, body }) => secrets.some((secret) => url.includes(secret) || body.includes(secret)));
    expect(leaks).toEqual([]);

    // The address is not handed on as a referrer, and the page stays out of search
    expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);
  });
}

test("going from the public site to a private page is a full load that leaves the tag behind", async ({ page }) => {
  await page.goto("/blog");
  await settle(page);
  expect(await hasGoogleTag(page)).toBe(true);
  // Survives a client-side navigation, not a document load
  await page.evaluate(() => {
    (window as unknown as { sameDocument?: boolean }).sameDocument = true;
  });

  const requests = recordRequests(page);
  await page.getByRole("link", { name: "Unsubscribe anytime" }).first().click();
  await expect(page).toHaveURL(/\/unsubscribe$/);
  await settle(page);

  expect(await page.evaluate(() => (window as unknown as { sameDocument?: boolean }).sameDocument)).toBeUndefined();
  expect(await hasGoogleTag(page)).toBe(false);
  expect(requests.map(({ url }) => url).filter((url) => TRACKERS.test(url))).toEqual([]);
});

test("the next public page does not learn the private address", async ({ page, baseURL }) => {
  await page.goto(UNSUBSCRIBE);
  await settle(page);

  const requests = recordRequests(page);
  await page.getByRole("contentinfo").getByRole("link", { name: "Privacy Policy" }).first().click();
  await expect(page).toHaveURL(/\/privacy-policy$/);
  await settle(page);

  // Analytics is back on the public page, and has no way to know where the
  // visitor came from: Google reads document.referrer for its page_view
  expect(await hasGoogleTag(page)).toBe(true);
  expect(await page.evaluate(() => document.referrer)).toBe("");
  const leaks = requests
    .filter(({ url }) => isOutside(url, baseURL!))
    .filter(({ url, body }) => [EMAIL, encodeURIComponent(EMAIL), TOKEN, "unsubscribe"].some((s) => url.includes(s) || body.includes(s)));
  expect(leaks).toEqual([]);
});
