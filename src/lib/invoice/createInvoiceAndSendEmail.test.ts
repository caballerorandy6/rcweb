import { afterEach, describe, expect, it, vi } from "vitest";

const { createInvoice, createInvoiceSummary, sendInvoiceEmail, update } = vi.hoisted(() => ({
  update: vi.fn(),
  createInvoice: vi.fn(async () => ({ invoiceId: "i", invoiceNumber: "INV-1", pdfUrl: "https://x.test/a.pdf", pdfBuffer: Buffer.from("%PDF") })),
  createInvoiceSummary: vi.fn(async () => ({ invoiceId: "i", invoiceNumber: "INV-2", pdfUrl: "https://x.test/a.pdf", pdfBuffer: Buffer.from("%PDF") })),
  sendInvoiceEmail: vi.fn(async (): Promise<{ success: boolean; error?: string }> => ({ success: true })),
}));

vi.mock("./actions", () => ({ createInvoice, createInvoiceSummary }));
vi.mock("@/lib/email/senders", () => ({ sendInvoiceEmail }));

vi.mock("@/lib/prisma", () => ({ prisma: { invoice: { update } } }));

import { createInvoiceAndSendEmail } from "./createInvoiceAndSendEmail";
import { InvoiceAlreadyExistsError } from "./saveInvoice";

const project = {
  id: "p1",
  name: "Ana",
  email: "ana@example.com",
  locale: "es",
  projectCode: "ABC123",
  planName: "Plan X",
  accessToken: "token",
  totalAmount: 100000,
  payments: [
    { kind: "deposit", amount: 50000, taxAmount: 3300, method: "stripe", status: "paid", paidAt: new Date() },
    { kind: "final", amount: 50000, taxAmount: 3300, method: "stripe", status: "paid", paidAt: new Date() },
  ],
} as never;

afterEach(() => vi.clearAllMocks());

describe("createInvoiceAndSendEmail", () => {
  it("attaches the PDF it just generated, without downloading it again", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await createInvoiceAndSendEmail({ project, type: "initial", resend: {} as never });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sendInvoiceEmail).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ pdfBuffer: Buffer.from("%PDF") })
    );
  });

  it("invoices the tax Stripe actually charged", async () => {
    await createInvoiceAndSendEmail({ project, type: "initial", resend: {} as never });

    expect(createInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ subtotal: 50000, taxAmount: 3300 })
    );
    expect(sendInvoiceEmail).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ firstPayment: 50000, depositTax: 3300, secondPayment: 50000, totalAmount: 100000 })
    );
  });

  it("states what was paid, tax included, on the final and summary emails", async () => {
    await createInvoiceAndSendEmail({ project, type: "final", resend: {} as never });
    expect(sendInvoiceEmail).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ secondPayment: 53300 })
    );

    await createInvoiceAndSendEmail({ project, type: "summary", resend: {} as never });
    expect(sendInvoiceEmail).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ totalAmount: 106600 })
    );
  });

  it("records on the invoice whether the email went out", async () => {
    await createInvoiceAndSendEmail({ project, type: "initial", resend: {} as never });
    expect(update).toHaveBeenLastCalledWith({
      where: { id: "i" },
      data: expect.objectContaining({ emailStatus: "sent", emailedAt: expect.any(Date) }),
    });

    sendInvoiceEmail.mockResolvedValueOnce({ success: false, error: "Resend is down" });
    await expect(createInvoiceAndSendEmail({ project, type: "initial", resend: {} as never })).rejects.toThrow(/Resend is down/);
    expect(update).toHaveBeenLastCalledWith({
      where: { id: "i" },
      data: { emailStatus: "failed", emailStatusAt: expect.any(Date), emailError: "Resend is down" },
    });
  });

  it("does not email again an invoice another delivery already created", async () => {
    createInvoice.mockRejectedValueOnce(
      new InvoiceAlreadyExistsError({ id: "first", invoiceNumber: "INV-2026-011", pdfUrl: "https://x.test/first.pdf" })
    );

    const result = await createInvoiceAndSendEmail({ project, type: "initial", resend: {} as never });

    expect(result).toEqual({ invoiceId: "first", invoiceNumber: "INV-2026-011", pdfUrl: "https://x.test/first.pdf" });
    expect(sendInvoiceEmail).not.toHaveBeenCalled();
  });
});
