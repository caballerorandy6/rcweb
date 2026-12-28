import { expect, test, type Page } from "@playwright/test";

// The blog subscription form carries the same bot trap as the contact form: a
// field people never see. The server decides what to do with it (see
// subscribeToBlogAction and its unit tests for the signed timer and the rule
// that an existing contact is never re-subscribed from here).

const formOn = (page: Page) =>
  page.locator("form").filter({ has: page.getByPlaceholder("you@email.com…") }).first();

test("the hidden field is out of sight, out of the tab order and out of the accessibility tree", async ({ page }) => {
  await page.goto("/blog");
  const trap = formOn(page).locator('input[name="address_confirm"]');

  await expect(trap).toHaveAttribute("tabindex", "-1");
  await expect(trap).toHaveAttribute("aria-hidden", "true");
  expect(await trap.evaluate((element) => element.getBoundingClientRect().left)).toBeLessThan(-1000);
});

test("a bot that fills the hidden field is told it subscribed", async ({ page }) => {
  await page.goto("/blog");
  const form = formOn(page);
  await form.getByPlaceholder("you@email.com…").fill(`bot-${Date.now()}@rcweb.test`);
  // A person cannot reach the field; set it the way a script would
  await form.locator('input[name="address_confirm"]').evaluate((element: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, "https://spam.example");
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await form.getByRole("button", { name: "Subscribe" }).click();

  // Same words as a real sign-up, so the bot learns nothing; the unit tests
  // check that nothing is saved or emailed
  await expect(page.getByText("Successfully subscribed to the blog.")).toBeVisible({ timeout: 15_000 });
});
