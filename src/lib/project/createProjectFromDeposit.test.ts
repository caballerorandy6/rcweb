import { afterEach, describe, expect, it, vi } from "vitest";

const {
  prisma,
  linkProjectToContact,
  markQuoteAccepted,
  createInvoiceAndSendEmail,
  captureException,
  captureMessage,
} = vi.hoisted(() => {
  const db = {
    project: { findUnique: vi.fn(), create: vi.fn(), findUniqueOrThrow: vi.fn() },
    quote: {
      updateMany: vi.fn(async () => ({ count: 1 })),
      findUnique: vi.fn(async (): Promise<unknown> => ({ projectId: "proj-1", contactId: null })),
    },
    contact: { updateMany: vi.fn() },
  };
  return {
    prisma: { ...db, $transaction: vi.fn(async (work: (tx: typeof db) => unknown) => work(db)) },
    linkProjectToContact: vi.fn(async () => true),
    markQuoteAccepted: vi.fn(async () => true),
    createInvoiceAndSendEmail: vi.fn(async () => ({ invoiceId: "i", invoiceNumber: "INV-1", pdfUrl: "u" })),
    captureException: vi.fn(),
    captureMessage: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@sentry/nextjs", () => ({ captureException, captureMessage }));
vi.mock("@/lib/project/linkToContact", () => ({ linkProjectToContact }));
vi.mock("@/lib/quote/markQuoteAccepted", () => ({ markQuoteAccepted }));
vi.mock("@/lib/invoice/createInvoiceAndSendEmail", () => ({ createInvoiceAndSendEmail }));

import { createProjectFromDeposit, type DepositProjectInput } from "./createProjectFromDeposit";
import { QuoteUnavailableError } from "@/lib/quote/acceptQuote";
import { BillingAddressSchema } from "@/lib/tax/billingAddress";

const resend = {} as never;
const paidAt = new Date("2026-10-28T12:00:00Z");

const input: DepositProjectInput = {
  projectCode: "ABC123",
  customerEmail: "ana@example.com",
  customerName: "Ana",
  locale: "es",
  planName: "Website Redesign",
  totalAmount: 240000,
  firstPaymentAmount: 120000,
  secondPaymentAmount: 120000,
  deposit: { method: "zelle", paidAt },
  terms: { acceptedAt: paidAt, termsVersion: "2026-10-29", ipAddress: "1.2.3.4", userAgent: "ua" },
  quoteId: "quote-1",
};

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "proj-1",
  projectCode: "ABC123",
  email: "ana@example.com",
  contactId: null,
  payments: [
    { id: "p1", kind: "deposit", status: "paid", method: "zelle", stripeSessionId: null },
    { id: "p2", kind: "final", status: "pending", method: "stripe", stripeSessionId: null },
  ],
  invoices: [],
  ...overrides,
});

afterEach(() => vi.clearAllMocks());

describe("createProjectFromDeposit", () => {
  it("creates the project with both charges and the terms, links lead and quote, emails the initial invoice", async () => {
    prisma.project.findUnique.mockResolvedValueOnce(null);
    prisma.project.create.mockResolvedValueOnce(row());

    const result = await createProjectFromDeposit(input, resend);

    expect(result.created).toBe(true);
    expect(result.emailErrors).toEqual([]);
    const data = prisma.project.create.mock.calls[0][0].data;
    expect(data.status).toBe("in_progress");
    expect(data.payments.create).toEqual([
      { kind: "deposit", amount: 120000, taxAmount: 0, status: "paid", method: "zelle", paidAt, stripeSessionId: undefined },
      { kind: "final", amount: 120000 },
    ]);
    expect(data.termsAcceptance.create).toMatchObject({ acceptedAt: paidAt, termsVersion: "2026-10-29", plan: "Website Redesign" });
    expect(linkProjectToContact).toHaveBeenCalledWith(expect.objectContaining({ id: "proj-1" }));
    expect(markQuoteAccepted).toHaveBeenCalledWith("quote-1", "proj-1");
    expect(createInvoiceAndSendEmail).toHaveBeenCalledWith(expect.objectContaining({ type: "initial" }));
  });

  it("accepts the quote in the transaction that creates the project", async () => {
    prisma.project.findUnique.mockResolvedValueOnce(null);
    prisma.project.create.mockResolvedValueOnce(row({ totalAmount: 240000 }));
    prisma.quote.findUnique.mockResolvedValueOnce({ projectId: "proj-1", contactId: "lead-1" });

    await createProjectFromDeposit(input, resend);

    expect(prisma.$transaction).toHaveBeenCalledOnce();
    // Stripe has the money: whatever the quote's state, only another project stops it
    expect(prisma.quote.updateMany).toHaveBeenCalledWith({
      where: { id: "quote-1", projectId: null },
      data: { status: "accepted", acceptedAt: expect.any(Date), projectId: "proj-1" },
    });
    expect(prisma.contact.updateMany).toHaveBeenCalledWith({ where: { id: "lead-1" }, data: { leadStatus: "WON" } });
  });

  it("only takes a quote still sent at the same price when the admin confirms the deposit", async () => {
    prisma.project.findUnique.mockResolvedValueOnce(null);
    prisma.project.create.mockResolvedValueOnce(row({ totalAmount: 240000 }));

    await createProjectFromDeposit({ ...input, quoteMustBeOpen: true }, resend);

    expect(prisma.quote.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "quote-1", projectId: null, status: "sent", totalAmount: 240000 },
      })
    );
  });

  it("creates nothing when the quote already has a project, and says which", async () => {
    prisma.project.findUnique.mockResolvedValueOnce(null);
    prisma.project.create.mockResolvedValueOnce(row());
    prisma.quote.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.quote.findUnique.mockResolvedValueOnce({ projectId: "proj-other", contactId: null });

    const error = await createProjectFromDeposit(input, resend).catch((e) => e);

    // Thrown inside the transaction, so the project is rolled back with it
    expect(error).toBeInstanceOf(QuoteUnavailableError);
    expect(error.projectId).toBe("proj-other");
    expect(linkProjectToContact).not.toHaveBeenCalled();
    expect(createInvoiceAndSendEmail).not.toHaveBeenCalled();
  });

  it("goes ahead without the quote when a paid session names one that no longer exists", async () => {
    prisma.project.findUnique.mockResolvedValueOnce(null);
    prisma.project.create.mockResolvedValueOnce(row());
    prisma.quote.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.quote.findUnique.mockResolvedValueOnce(null);

    expect((await createProjectFromDeposit(input, resend)).created).toBe(true);
    expect(captureMessage).toHaveBeenCalled();
  });

  it("leaves out the terms record when the customer never accepted them in the app", async () => {
    prisma.project.findUnique.mockResolvedValueOnce(null);
    prisma.project.create.mockResolvedValueOnce(row());

    await createProjectFromDeposit({ ...input, terms: null, quoteId: undefined }, resend);

    const data = prisma.project.create.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("termsAcceptance");
    expect(markQuoteAccepted).not.toHaveBeenCalled();
  });

  it("is idempotent: a retry of the same Stripe deposit returns the existing project and skips the invoice it already has", async () => {
    prisma.project.findUnique.mockResolvedValueOnce(
      row({
        payments: [
          { id: "p1", kind: "deposit", status: "paid", method: "stripe", stripeSessionId: "cs_1" },
          { id: "p2", kind: "final", status: "pending", method: "stripe", stripeSessionId: null },
        ],
        invoices: [{ type: "initial" }],
      })
    );

    const result = await createProjectFromDeposit(
      { ...input, deposit: { method: "stripe", paidAt, stripeSessionId: "cs_1" } },
      resend
    );

    expect(result.created).toBe(false);
    expect(prisma.project.create).not.toHaveBeenCalled();
    expect(createInvoiceAndSendEmail).not.toHaveBeenCalled();
  });

  it("refuses a code collision: same code, another Checkout Session", async () => {
    prisma.project.findUnique.mockResolvedValueOnce(
      row({
        payments: [
          { id: "p1", kind: "deposit", status: "paid", method: "stripe", stripeSessionId: "cs_other" },
          { id: "p2", kind: "final", status: "pending", method: "stripe", stripeSessionId: null },
        ],
      })
    );

    await expect(
      createProjectFromDeposit({ ...input, deposit: { method: "stripe", paidAt, stripeSessionId: "cs_1" } }, resend)
    ).rejects.toThrow(/already belongs to another Checkout Session/);
    expect(captureException).toHaveBeenCalled();
  });

  it("keeps the row that won when two deliveries race on the unique code", async () => {
    prisma.project.findUnique.mockResolvedValueOnce(null);
    prisma.project.create.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    prisma.project.findUniqueOrThrow.mockResolvedValueOnce(row());

    const result = await createProjectFromDeposit(input, resend);

    expect(result.created).toBe(false);
    expect(result.project.id).toBe("proj-1");
  });

  it("reports an invoice failure without undoing the project", async () => {
    prisma.project.findUnique.mockResolvedValueOnce(null);
    prisma.project.create.mockResolvedValueOnce(row());
    createInvoiceAndSendEmail.mockRejectedValueOnce(new Error("Resend down"));

    const result = await createProjectFromDeposit(input, resend);

    expect(result.created).toBe(true);
    expect(result.emailErrors).toEqual(["Error creating invoice: Resend down"]);
  });

  it("stores the sales tax collected with the deposit", async () => {
    prisma.project.findUnique.mockResolvedValueOnce(null);
    prisma.project.create.mockImplementationOnce(async ({ data }: { data: unknown }) => ({
      id: "p1",
      ...(data as object),
      payments: [],
      invoices: [{ type: "initial" }],
    }));

    await createProjectFromDeposit(
      { ...input, deposit: { ...input.deposit, taxAmount: 3300 } },
      resend
    );

    const { data } = prisma.project.create.mock.calls.at(-1)![0] as {
      data: { payments: { create: { kind: string; taxAmount?: number }[] } };
    };
    expect(data.payments.create[0]).toMatchObject({ kind: "deposit", taxAmount: 3300 });
  });

  it("keeps the billing address on the project, and leaves it out when there is none", async () => {
    const billingAddress = BillingAddressSchema.parse({
      line1: "1 Fountain Sq",
      city: "Missouri City",
      state: "TX",
      postalCode: "77489",
    });
    prisma.project.findUnique.mockResolvedValue(null);
    prisma.project.create.mockResolvedValue(row({ invoices: [{ type: "initial" }] }));

    await createProjectFromDeposit({ ...input, billingAddress }, resend);
    await createProjectFromDeposit({ ...input, billingAddress: null }, resend);

    const [withAddress, without] = prisma.project.create.mock.calls.map((call) => call[0].data);
    expect(withAddress.billingAddress).toEqual(billingAddress);
    expect(without).not.toHaveProperty("billingAddress");
  });
});
