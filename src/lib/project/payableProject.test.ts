import { beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst } = vi.hoisted(() => ({ findFirst: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { project: { findFirst } } }));

import { findPayableProject } from "./payableProject";

const payment = (kind: "deposit" | "final", status: string) => ({ kind, status, amount: 50000 });
const project = (status: string, deposit: string, final: string) => ({
  id: "p1",
  projectCode: "ABC123",
  planName: "Starter",
  email: "ana@example.com",
  accessToken: "3f0c7c1e-6a51-4f0e-9d0b-0f6f3f1c2a11",
  status,
  payments: [payment("deposit", deposit), payment("final", final)],
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("findPayableProject", () => {
  it("looks the project up by lowercased email and uppercased code", async () => {
    findFirst.mockResolvedValue(null);

    await findPayableProject(" Ana@Example.com ", " abc123 ");

    expect(findFirst.mock.calls[0][0].where).toEqual({ email: "ana@example.com", projectCode: "ABC123" });
  });

  it("returns the project that is ready for its final payment", async () => {
    findFirst.mockResolvedValue(project("ready_for_payment", "paid", "pending"));

    expect(await findPayableProject("ana@example.com", "ABC123")).toEqual({
      ok: true,
      project: {
        id: "p1",
        projectCode: "ABC123",
        planName: "Starter",
        email: "ana@example.com",
        accessToken: "3f0c7c1e-6a51-4f0e-9d0b-0f6f3f1c2a11",
        finalAmount: 50000,
      },
    });
  });

  it.each([
    ["an unknown email or code", null, "invalidCredentials"],
    ["an unpaid deposit", project("pending", "pending", "pending"), "depositPending"],
    ["a final charge already paid", project("completed", "paid", "paid"), "alreadyPaid"],
    ["a project still in progress", project("in_progress", "paid", "pending"), "notReady"],
  ])("refuses %s", async (_name, row, reason) => {
    findFirst.mockResolvedValue(row);

    expect(await findPayableProject("ana@example.com", "ABC123")).toEqual({ ok: false, reason });
  });

  it.each([
    ["an object as email", { not: "" }, "ABC123"],
    ["an object as code", "ana@example.com", { not: "" }],
    ["nothing", undefined, undefined],
  ])("refuses %s without querying", async (_name, email, code) => {
    expect(await findPayableProject(email, code)).toEqual({ ok: false, reason: "invalidCredentials" });
    expect(findFirst).not.toHaveBeenCalled();
  });
});
