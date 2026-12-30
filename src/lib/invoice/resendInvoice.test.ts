import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, readInvoicePDF, uploadInvoicePDF, sendInvoiceEmail, generateInvoicePDF, generateInvoiceSummaryPDF } = vi.hoisted(() => ({
  db: { findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn(), create: vi.fn() },
  readInvoicePDF: vi.fn(),
  uploadInvoicePDF: vi.fn(),
  sendInvoiceEmail: vi.fn(),
  generateInvoicePDF: vi.fn(),
  generateInvoiceSummaryPDF: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: { invoice: db } }));
vi.mock("../blob", () => ({ readInvoicePDF, uploadInvoicePDF }));
vi.mock("@/lib/email/senders", () => ({ sendInvoiceEmail }));
vi.mock("./generateInvoicePDF", () => ({ generateInvoicePDF, generateInvoiceSummaryPDF }));
vi.mock("@/lib/reportError", () => ({ reportError: vi.fn() }));

import { resendInvoice } from "./resendInvoice";

const resend = {} as never;
const now = new Date("2026-12-30T18:00:00Z");
const failedAt = new Date("2026-12-29T18:00:00Z");
const paidAt = new Date("2026-12-28T12:00:00Z");
const charge = (kind: string) => ({ kind, amount: 50000, taxAmount: 3300, method: "zelle", status: "paid", paidAt });

type Row = Record<string, unknown>;
let row: Row;

beforeEach(() => {
  vi.resetAllMocks();
  row = {
    id: "inv-1",
    invoiceNumber: "INV-2026-011",
    type: "initial",
    customerName: "Ana",
    subtotal: 50000,
    taxAmount: 3300,
    total: 53300,
    issueDate: paidAt,
    paidDate: paidAt,
    dueDate: null,
    description: "Deposit",
    pdfBlobKey: "prod/invoices/INV-2026-011.pdf",
    emailStatus: "failed",
    emailStatusAt: failedAt,
    emailedAt: null,
    project: {
      email: "ana@example.com",
      name: "Ana",
      locale: "es",
      planName: "Website",
      accessToken: "token",
      totalAmount: 100000,
      payments: [charge("deposit"), charge("final")],
    },
  };
  db.findUnique.mockImplementation(async () => ({ ...row }));
  // One row behind the mocks: the claim only matches the state it was read with
  db.updateMany.mockImplementation(async ({ where, data }: { where: Row; data: Row }) => {
    const seen = where.emailStatusAt as Date | null;
    if ((row.emailStatusAt as Date | null)?.getTime() !== seen?.getTime()) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  });
  db.update.mockImplementation(async ({ data }: { data: Row }) => Object.assign(row, data));
  readInvoicePDF.mockImplementation(async () => ({ stream: new Response("%PDF stored").body, size: 11 }));
  uploadInvoicePDF.mockResolvedValue({ url: "https://blob.test/new.pdf", pathname: "prod/invoices/new.pdf" });
  sendInvoiceEmail.mockResolvedValue({ success: true });
  generateInvoicePDF.mockResolvedValue(Buffer.from("%PDF again"));
  generateInvoiceSummaryPDF.mockResolvedValue(Buffer.from("%PDF summary"));
});

describe("resendInvoice", () => {
  it("emails the stored PDF under the same number and records it", async () => {
    expect(await resendInvoice("inv-1", failedAt, resend, now)).toEqual({
      kind: "sent",
      invoiceNumber: "INV-2026-011",
      customerEmail: "ana@example.com",
      pdfRegenerated: false,
    });

    expect(sendInvoiceEmail).toHaveBeenCalledExactlyOnceWith(
      resend,
      expect.objectContaining({
        customerEmail: "ana@example.com",
        invoiceNumber: "INV-2026-011",
        pdfBuffer: Buffer.from("%PDF stored"),
      })
    );
    expect(row).toMatchObject({ emailStatus: "sent", emailedAt: expect.any(Date), emailError: null });
    expect(db.create).not.toHaveBeenCalled();
    expect(uploadInvoicePDF).not.toHaveBeenCalled();
  });

  it("sends one email when it is asked twice at the same time", async () => {
    const results = await Promise.all([
      resendInvoice("inv-1", failedAt, resend, now),
      resendInvoice("inv-1", failedAt, resend, now),
    ]);

    expect(results.map((r) => r.kind).sort()).toEqual(["changed", "sent"]);
    expect(sendInvoiceEmail).toHaveBeenCalledOnce();
  });

  it("does not repeat it from a page loaded before the last resend", async () => {
    await resendInvoice("inv-1", failedAt, resend, now);

    expect(await resendInvoice("inv-1", failedAt, resend, now)).toEqual({ kind: "changed" });
    expect(sendInvoiceEmail).toHaveBeenCalledOnce();
  });

  it("works for an invoice older than this record", async () => {
    row.emailStatus = null;
    row.emailStatusAt = null;

    expect((await resendInvoice("inv-1", null, resend, now)).kind).toBe("sent");
  });

  it("rebuilds a missing PDF from the row, with the same number and dates", async () => {
    readInvoicePDF.mockResolvedValue(null);

    expect(await resendInvoice("inv-1", failedAt, resend, now)).toMatchObject({ kind: "sent", pdfRegenerated: true });
    expect(generateInvoicePDF).toHaveBeenCalledWith(
      expect.objectContaining({ invoiceNumber: "INV-2026-011", total: 53300, taxAmount: 3300, issueDate: paidAt })
    );
    expect(uploadInvoicePDF).toHaveBeenCalledWith("INV-2026-011.pdf", Buffer.from("%PDF again"));
    expect(row).toMatchObject({ invoiceNumber: "INV-2026-011", pdfBlobKey: "prod/invoices/new.pdf" });
  });

  it("rebuilds the two lines of a summary from the charges", async () => {
    row.type = "summary";
    row.pdfBlobKey = null;

    await resendInvoice("inv-1", failedAt, resend, now);

    expect(generateInvoiceSummaryPDF.mock.calls[0][0].items).toEqual([
      expect.objectContaining({ amount: 50000, paidDate: paidAt, paymentMethod: "zelle" }),
      expect.objectContaining({ amount: 50000, paidDate: paidAt, paymentMethod: "zelle" }),
    ]);
  });

  it("does not take a store that fails to answer for a missing PDF", async () => {
    readInvoicePDF.mockRejectedValue(new Error("Blob is down"));

    expect((await resendInvoice("inv-1", failedAt, resend, now)).kind).toBe("failed");
    expect(generateInvoicePDF).not.toHaveBeenCalled();
    expect(sendInvoiceEmail).not.toHaveBeenCalled();
    expect(row).toMatchObject({ emailStatus: "failed", emailError: expect.stringContaining("Blob is down") });
  });

  it("keeps the reason when Resend refuses it, and can be tried again", async () => {
    sendInvoiceEmail.mockResolvedValueOnce({ success: false, error: "Invalid address" });

    expect(await resendInvoice("inv-1", failedAt, resend, now)).toEqual({ kind: "failed", error: "Invalid address" });
    expect(row).toMatchObject({ emailStatus: "failed", emailError: "Invalid address", emailedAt: null });
    expect((await resendInvoice("inv-1", row.emailStatusAt as Date, resend, now)).kind).toBe("sent");
  });

  it("does not call a sent email failed when its outcome cannot be saved", async () => {
    db.update.mockRejectedValue(new Error("database down"));

    expect((await resendInvoice("inv-1", failedAt, resend, now)).kind).toBe("sent");
  });
});
