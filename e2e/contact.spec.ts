import { expect, test } from "@playwright/test";

// The contact form is the lead entry point. These tests exercise the
// client-side validation only; they never submit (that would hit reCAPTCHA
// and send real emails).
test.describe("contact form", () => {
  test("shows a validation message for every required field", async ({ page }) => {
    await page.goto("/#contact");
    const form = page.locator("#contact form");

    await form.getByRole("button", { name: "Send Message" }).click();

    await expect(form.getByText("Name is too short")).toBeVisible();
    await expect(form.getByText("Invalid email address")).toBeVisible();
    await expect(form.getByText("Enter a valid phone number")).toBeVisible();
  });

  test("clears the messages once the fields are valid", async ({ page }) => {
    await page.goto("/#contact");
    const form = page.locator("#contact form");

    await form.getByRole("button", { name: "Send Message" }).click();
    await expect(form.getByText("Name is too short")).toBeVisible();

    await form.getByLabel("Full name").fill("Ana Test");
    await form.getByLabel("Email address").fill("ana@example.com");
    await form.getByRole("textbox", { name: "Phone number" }).fill("3463757534");

    await expect(form.getByText("Name is too short")).toBeHidden();
    await expect(form.getByText("Invalid email address")).toBeHidden();
    await expect(form.getByText("Enter a valid phone number")).toBeHidden();
  });

  test("asks for email and SMS permission in two optional boxes", async ({ page }) => {
    for (const [path, emailLabel, smsLabel] of [
      ["/#contact", /promotional and informational emails/, /automated promotional .* text messages \(SMS\)/],
      ["/es#contact", /correos promocionales/, /mensajes de texto \(SMS\) automatizados/],
    ] as const) {
      await page.goto(path);
      const form = page.locator("#contact form");
      const email = form.getByLabel(emailLabel);
      const sms = form.getByLabel(smsLabel);

      await expect(form.getByRole("checkbox")).toHaveCount(2);
      await expect(email).not.toBeChecked();
      await expect(sms).not.toBeChecked();
      await expect(sms).toHaveAccessibleDescription(/STOP.*HELP.*START.*\(346\) 375-7534/);

      await sms.check();
      await expect(email).not.toBeChecked();
      await email.check();
      await sms.uncheck();
      await expect(email).toBeChecked();
    }
  });

  test("rejects a malformed email", async ({ page }) => {
    await page.goto("/#contact");
    const form = page.locator("#contact form");
    const email = form.getByLabel("Email address");

    // The input is type="email", so the browser itself blocks obviously
    // broken values before React Hook Form runs: no Zod message appears.
    await email.fill("ana@");
    await form.getByRole("button", { name: "Send Message" }).click();
    expect(await email.evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(false);
    await expect(form.getByText("Invalid email address")).toBeHidden();

    // A value the browser accepts but Zod does not (no top-level domain)
    await email.fill("ana@localhost");
    await form.getByRole("button", { name: "Send Message" }).click();
    await expect(form.getByText("Invalid email address")).toBeVisible();
  });
});
