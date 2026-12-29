import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";

const { findEmails, findPhones, updatePhones, findTexts, update, create, createMessage, quota, send, auth, checkActionRateLimit, verifyRecaptcha } = vi.hoisted(() => ({
  // Lookups by email (ContactEmail rows) and by phone (ContactPhone rows)
  findEmails: vi.fn(),
  findPhones: vi.fn(),
  updatePhones: vi.fn(),
  findTexts: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  // A message saved by itself, under the contact another submission created
  createMessage: vi.fn(),
  // The daily email quota and the notice to the admin
  quota: vi.fn(),
  send: vi.fn(),
  auth: vi.fn(),
  checkActionRateLimit: vi.fn(),
  verifyRecaptcha: vi.fn(),
}));

vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getMessages: async () => en,
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    contactEmail: { findMany: findEmails },
    contactPhone: { findMany: findPhones, updateMany: updatePhones },
    smsLog: { findMany: findTexts },
    contact: { update, create },
    contactMessage: { create: createMessage },
  },
}));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));
vi.mock("@/lib/rateLimit", () => ({ checkActionRateLimit, rateLimiters: { contact: {} } }));
vi.mock("@/lib/recaptchaServer", () => ({ verifyRecaptcha }));
// Out of quota unless a test says otherwise (arrange): the action stops after
// saving the contact, before any email
vi.mock("@/lib/emailQuota", () => ({
  checkAndReserveEmailQuota: quota,
  releaseEmailQuota: vi.fn(),
}));
vi.mock("@/lib/email/senders/sendContactConfirmationEmail", () => ({ sendContactConfirmationEmail: vi.fn() }));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));

import { createContactAction } from "./createContactAction";
import { issueFormStartToken } from "@/lib/formTimer";
import { sendContactConfirmationEmail } from "@/lib/email/senders/sendContactConfirmationEmail";

vi.stubEnv("AUTH_SECRET", "test-secret");
// The form was opened 5 seconds ago
const started = () => issueFormStartToken(Date.now() - 5000);

const form = {
  name: "Ana Visitor",
  email: "ana@example.com",
  phone: "3463757534",
  message: "",
  marketingConsent: false,
  smsConsent: false,
  service: "" as const,
};

/** The contact that already holds the form's mailbox, saved as `email` */
const known = (email = form.email) => [{ id: "e1", email, contactId: "c1", contact: { id: "c1" } }];

/** The form's number as it is saved */
const savedPhone = (row = {}) => ({
  id: "p1",
  phone: "+13463757534",
  contactId: "c1",
  smsConsent: "none",
  smsConsentAt: null,
  contact: { name: "Ana" },
  ...row,
});

function arrange({ admin = false, limited = false, canSend = false } = {}) {
  quota.mockResolvedValue({ canSend, message: "test" });
  send.mockResolvedValue({ error: null });
  vi.mocked(sendContactConfirmationEmail).mockResolvedValue({ success: true });
  vi.spyOn(console, "error").mockImplementation(() => {});
  findEmails.mockResolvedValue([]);
  findPhones.mockResolvedValue([]);
  findTexts.mockResolvedValue([]);
  auth.mockResolvedValue(admin ? { user: { role: "ADMIN" } } : null);
  checkActionRateLimit.mockResolvedValue({ success: !limited });
  verifyRecaptcha.mockResolvedValue(true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
}

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("createContactAction, visitor", () => {
  it("does not fail when a simultaneous submission created the contact first", async () => {
    arrange();
    create.mockRejectedValue(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));

    const result = await createContactAction(form, "token", started());

    expect(result.success).toBe(true);
  });

  it("stops a caller over the rate limit before saving anything", async () => {
    arrange({ limited: true });

    expect(await createContactAction(form, "token", started())).toEqual({
      success: false,
      message: "contact.tooMany",
      errors: {},
    });
    expect(verifyRecaptcha).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("tells a bot that filled the hidden field it succeeded, saving nothing", async () => {
    arrange();

    const result = await createContactAction(form, "token", started(), "contact_form", undefined, "1 Main St");

    expect(result.success).toBe(true);
    expect(verifyRecaptcha).not.toHaveBeenCalled();
    expect(findEmails).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(createMessage).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("saves a submission whose hidden field is empty", async () => {
    arrange();
    create.mockResolvedValue({});

    const result = await createContactAction(form, "token", started(), "contact_form", undefined, "");

    expect(result.success).toBe(true);
    expect(create).toHaveBeenCalledOnce();
  });

  it("tells a caller without a real form start token it succeeded, saving nothing", async () => {
    arrange();

    for (const token of [undefined, 5000, "123.forged"]) {
      expect((await createContactAction(form, "token", token)).success).toBe(true);
    }
    expect(verifyRecaptcha).not.toHaveBeenCalled();
    expect(findEmails).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("asks a person who sent the form in under 3 seconds to try again", async () => {
    arrange();

    const result = await createContactAction(form, "token", issueFormStartToken(Date.now() - 1000));

    expect(result).toEqual({ success: false, message: "contact.tooFast", errors: {} });
    expect(create).not.toHaveBeenCalled();
  });

  it("stores only a known source and clean UTM values", async () => {
    arrange();

    await createContactAction(form, "token", started(), "manual", {
      utmSource: " google ",
      utmCampaign: "x".repeat(501),
    });
    expect(create.mock.calls[0][0].data).toMatchObject({ source: "contact_form", utmSource: null, utmCampaign: null });

    await createContactAction(form, "token", started(), "schedule_page", { utmSource: " google ", referrer: null });
    expect(create.mock.calls[1][0].data).toMatchObject({ source: "schedule_page", utmSource: "google", referrer: null });
  });

  it("cannot rename an existing contact nor withdraw its marketing consent", async () => {
    arrange();
    findEmails.mockResolvedValue(known());

    await createContactAction({ ...form, name: "Someone Else", marketingConsent: false }, "token", started());

    const data = update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("name");
    expect(data).not.toHaveProperty("marketingConsent");
    expect(data.locale).toBe("es");
  });

  it("can give marketing consent to an existing contact", async () => {
    arrange();
    findEmails.mockResolvedValue(known());

    await createContactAction({ ...form, marketingConsent: true }, "token", started());

    expect(update.mock.calls[0][0].data.marketingConsent).toBe(true);
    expect(update.mock.calls[0][0].data).not.toHaveProperty("name");
  });
});

describe("createContactAction, the visitor's message", () => {
  const written = { ...form, message: "  We need a new site.\nCall after 5pm  ", service: "website-redesign" as const };
  const row = { body: "We need a new site.\nCall after 5pm", source: "contact_form", serviceInterest: "website-redesign" };

  it("saves it with a new contact, with the form it came from and the offer picked", async () => {
    arrange();

    await createContactAction(written, "token", started(), "schedule_page");

    expect(create.mock.calls[0][0].data.messages).toEqual({ create: { ...row, source: "schedule_page" } });
  });

  it("adds it to a contact that already exists, found by email or by phone", async () => {
    arrange();
    findEmails.mockResolvedValue(known());
    await createContactAction(written, "token", started());
    expect(update.mock.calls[0][0]).toMatchObject({ where: { id: "c1" }, data: { messages: { create: row } } });

    findEmails.mockResolvedValue([]);
    findPhones.mockResolvedValue([savedPhone({ contactId: "c2" })]);
    await createContactAction({ ...written, service: "" }, "token", started());
    expect(update.mock.calls[1][0]).toMatchObject({
      where: { id: "c2" },
      data: { messages: { create: { ...row, serviceInterest: null } } },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("keeps it under the contact a simultaneous submission created first", async () => {
    arrange();
    create.mockRejectedValue(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));
    // Not there when this submission looked, there once the other one won
    findEmails.mockResolvedValueOnce([]).mockResolvedValue(known());

    const result = await createContactAction(written, "token", started());

    expect(result.success).toBe(true);
    expect(createMessage).toHaveBeenCalledExactlyOnceWith({ data: { ...row, contactId: "c1" } });
  });

  it("finds that contact by phone when the email is not the one that collided", async () => {
    arrange();
    create.mockRejectedValue(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));
    findPhones.mockResolvedValueOnce([]).mockResolvedValue([savedPhone({ contactId: "c7" })]);

    await createContactAction(written, "token", started());

    expect(createMessage).toHaveBeenCalledExactlyOnceWith({ data: { ...row, contactId: "c7" } });
  });

  it("tells the visitor it failed when the message could not be kept anywhere", async () => {
    arrange();
    create.mockRejectedValue(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));

    const result = await createContactAction(written, "token", started());

    expect(result).toEqual({ success: false, message: "contact.failed", errors: {} });
    expect(send).not.toHaveBeenCalled();
  });

  it("is saved when the daily email quota is used up, and no email goes out", async () => {
    arrange({ canSend: false });

    const result = await createContactAction(written, "token", started());

    expect(result.success).toBe(true);
    expect(create.mock.calls[0][0].data.messages).toEqual({ create: row });
    expect(send).not.toHaveBeenCalled();
  });

  it("is saved before the notice to the admin, so a Resend failure does not lose it", async () => {
    arrange({ canSend: true });
    send.mockImplementation(async () => {
      // The contact and its message are already written when the email is tried
      expect(create).toHaveBeenCalledOnce();
      return { error: { message: "Resend is down" } };
    });

    const result = await createContactAction(written, "token", started());

    expect(send).toHaveBeenCalledOnce();
    expect(result.success).toBe(true);
    expect(create.mock.calls[0][0].data.messages).toEqual({ create: row });
  });

  it("lets the admin reply to the visitor from the notice", async () => {
    arrange({ canSend: true });

    await createContactAction(written, "token", started());

    expect(send.mock.calls[0][0]).toMatchObject({
      from: "RC Web Solutions <no-reply@rcweb.dev>",
      replyTo: "ana@example.com",
    });
  });

  it("saves no message row when the visitor wrote nothing", async () => {
    arrange();
    await createContactAction(form, "token", started());
    expect(create.mock.calls[0][0].data.messages).toBeUndefined();

    findEmails.mockResolvedValue(known());
    await createContactAction(form, "token", started());
    expect(update.mock.calls[0][0].data.messages).toBeUndefined();
    expect(createMessage).not.toHaveBeenCalled();
  });

  it("is not saved when a bot check rejects the submission", async () => {
    arrange();
    verifyRecaptcha.mockResolvedValue(false);

    expect((await createContactAction(written, "token", started())).success).toBe(false);
    expect((await createContactAction(written, "token", undefined)).success).toBe(true);
    expect((await createContactAction(written, "token", issueFormStartToken(Date.now() - 1000))).success).toBe(false);

    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(createMessage).not.toHaveBeenCalled();
  });
});

describe("createContactAction, email capitals", () => {
  it("saves a new contact's email lowercased and without spaces", async () => {
    arrange();

    await createContactAction({ ...form, email: "  John.Doe@Gmail.com " }, "token", started());

    expect(findEmails.mock.calls[0][0].where).toEqual({
      OR: [{ email: { equals: "john.doe@gmail.com", mode: "insensitive" } }],
    });
    expect(create.mock.calls[0][0].data.emails).toEqual({ create: { email: "john.doe@gmail.com" } });
  });

  it("does not save a second email for a contact that holds the mailbox with capitals", async () => {
    arrange();
    findEmails.mockResolvedValue(known("John.Doe@Gmail.com"));

    await createContactAction({ ...form, email: "john.doe@gmail.com" }, "token", started());

    expect(create).not.toHaveBeenCalled();
    expect(update.mock.calls[0][0].where).toEqual({ id: "c1" });
    expect(update.mock.calls[0][0].data.emails).toBeUndefined();
  });

  it("adds the lowercased email to a contact found by phone", async () => {
    arrange();
    findPhones.mockResolvedValue([savedPhone({ contactId: "c2" })]);

    await createContactAction({ ...form, email: "New@Example.com" }, "token", started());

    expect(update.mock.calls[0][0].where).toEqual({ id: "c2" });
    expect(update.mock.calls[0][0].data.emails).toEqual({
      connectOrCreate: { where: { email: "new@example.com" }, create: { email: "new@example.com" } },
    });
  });
});

describe("createContactAction, phone and SMS permission", () => {
  it("saves a new phone in E.164, without SMS permission when the box is empty", async () => {
    arrange();
    await createContactAction({ ...form, phone: "(346) 375-7534" }, "token", started());
    expect(create.mock.calls[0][0].data.phones).toEqual({ create: { phone: "+13463757534" } });
    expect(updatePhones).not.toHaveBeenCalled();
  });

  it("gives SMS permission to the number, apart from the email consent", async () => {
    arrange();
    findPhones.mockResolvedValueOnce([]).mockResolvedValue([savedPhone()]);
    await createContactAction({ ...form, smsConsent: true }, "token", started());
    expect(create.mock.calls[0][0].data.marketingConsent).toBe(false);
    expect(updatePhones).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ["p1"] }, smsConsent: "none" },
      data: { smsConsent: "granted", smsConsentAt: expect.any(Date), smsConsentSource: "contact_form" },
    });
  });

  it("cannot reactivate a number that texted STOP, and does not tell the visitor", async () => {
    arrange();
    const allowed = await createContactAction({ ...form, smsConsent: true }, "token", started());
    updatePhones.mockClear();
    findPhones.mockResolvedValue([savedPhone({ smsConsent: "stopped", smsConsentAt: new Date() })]);
    const stopped = await createContactAction({ ...form, smsConsent: true }, "token", started());
    expect(stopped).toEqual(allowed);
    for (const [{ data }] of updatePhones.mock.calls) expect(data.smsConsent).toBe("stopped");
  });

  it("does not add the number twice when it is saved in another format", async () => {
    arrange();
    findEmails.mockResolvedValue(known());
    findPhones.mockResolvedValue([savedPhone({ phone: "346-375-7534" })]);
    await createContactAction(form, "token", started());
    expect(update.mock.calls[0][0].data.phones).toBeUndefined();

    findPhones.mockResolvedValue([savedPhone({ phone: "346-375-7534", contactId: "c9" })]);
    await createContactAction(form, "token", started());
    expect(update.mock.calls[1][0].data.phones.connectOrCreate.where).toEqual({ phone: "346-375-7534" });
  });

  it("tells the admin when the number texted STOP", async () => {
    arrange({ admin: true });
    findPhones.mockResolvedValue([savedPhone({ smsConsent: "stopped", smsConsentAt: new Date() })]);
    const result = await createContactAction({ ...form, smsConsent: true }, undefined, undefined, "manual");
    expect(result).toMatchObject({ success: true, message: expect.stringContaining("texted STOP") });
  });
});

describe("createContactAction, admin", () => {
  it("ignores the hidden field on the admin's manual form", async () => {
    arrange({ admin: true });
    create.mockResolvedValue({});

    await createContactAction(form, undefined, undefined, "manual", undefined, "autofilled");

    expect(create).toHaveBeenCalledOnce();
  });

  it("saves a manual contact without bot checks nor rate limit", async () => {
    arrange({ admin: true });

    expect(await createContactAction(form, undefined, undefined, "contact_form")).toEqual({
      success: true,
      message: "Contact saved",
      errors: {},
    });
    expect(checkActionRateLimit).not.toHaveBeenCalled();
    expect(verifyRecaptcha).not.toHaveBeenCalled();
    expect(create.mock.calls[0][0].data).toMatchObject({ source: "manual", locale: "en" });
  });

  it("saves no message and sends no email for a contact added by hand", async () => {
    arrange({ admin: true, canSend: true });
    const typed = { ...form, message: "Met at the chamber breakfast" };

    await createContactAction(typed, undefined, undefined, "manual");
    expect(create.mock.calls[0][0].data.messages).toBeUndefined();

    findEmails.mockResolvedValue(known());
    await createContactAction(typed, undefined, undefined, "manual");
    expect(update.mock.calls[0][0].data.messages).toBeUndefined();

    expect(createMessage).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("edits the name and consent of an existing contact", async () => {
    arrange({ admin: true });
    findEmails.mockResolvedValue(known());

    await createContactAction({ ...form, name: "New Name" }, undefined, undefined, "manual");

    expect(update.mock.calls[0][0].data).toMatchObject({ name: "New Name", marketingConsent: false });
  });
});
