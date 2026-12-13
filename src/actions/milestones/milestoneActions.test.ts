import { beforeEach, describe, expect, it, vi } from "vitest";

const { milestone, project, notifyMilestoneCompleted, customerEmail } = vi.hoisted(() => ({
  milestone: {
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    findUnique: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
  },
  project: { findUnique: vi.fn() },
  notifyMilestoneCompleted: vi.fn(),
  customerEmail: { limit: vi.fn(), reset: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: { milestone, project } }));
vi.mock("@/lib/authGuard", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ authorized: true, userId: "admin" }),
}));
vi.mock("@/lib/milestone/notifyMilestoneCompleted", () => ({ notifyMilestoneCompleted }));
vi.mock("@/lib/rateLimit", () => ({ rateLimiters: { customerEmail } }));

import { createMilestoneAction } from "./createMilestoneAction";
import { updateMilestoneAction } from "./updateMilestoneAction";
import { completeMilestoneAction } from "./completeMilestoneAction";
import { deleteMilestoneAction } from "./deleteMilestoneAction";
import { notifyMilestoneAction } from "./notifyMilestoneAction";

const PROJECT_ID = "3f0c1b9e-6a55-4d0e-9f43-2b6a0c1d7e11";
const MILESTONE_ID = "8a1f6b2c-4d3e-4f5a-9b8c-7d6e5f4a3b2c";

const row = (status: string) => ({
  id: MILESTONE_ID,
  projectId: PROJECT_ID,
  title: "Design",
  description: null,
  order: 0,
  status,
  dueDate: null,
  completedAt: status === "completed" ? new Date("2026-12-01") : null,
  notifiedAt: null,
  createdAt: new Date("2026-11-01"),
  updatedAt: new Date("2026-11-01"),
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createMilestoneAction", () => {
  it("rejects an empty title without writing", async () => {
    const result = await createMilestoneAction(PROJECT_ID, "  ", null, 0);
    expect(result).toEqual({ success: false, error: "Title is required" });
    expect(milestone.create).not.toHaveBeenCalled();
  });

  it("rejects a project that does not exist", async () => {
    project.findUnique.mockResolvedValue(null);
    const result = await createMilestoneAction(PROJECT_ID, "Design", null, 0);
    expect(result).toEqual({ success: false, error: "Project not found" });
    expect(milestone.create).not.toHaveBeenCalled();
  });

  it("stores the trimmed values", async () => {
    project.findUnique.mockResolvedValue({ id: PROJECT_ID });
    milestone.create.mockResolvedValue(row("pending"));
    const result = await createMilestoneAction(PROJECT_ID, " Design ", " ", 0);
    expect(result.success).toBe(true);
    expect(milestone.create).toHaveBeenCalledWith({
      data: { projectId: PROJECT_ID, title: "Design", description: null, order: 0 },
    });
  });
});

describe("updateMilestoneAction", () => {
  it("does not let a request move the milestone to another project", async () => {
    const result = await updateMilestoneAction(MILESTONE_ID, {
      title: "Design",
      projectId: "11111111-1111-4111-8111-111111111111",
    } as never);
    expect(result.success).toBe(false);
    expect(milestone.update).not.toHaveBeenCalled();
  });

  it("does not complete a milestone (that is completeMilestoneAction)", async () => {
    const result = await updateMilestoneAction(MILESTONE_ID, { status: "completed" } as never);
    expect(result.success).toBe(false);
    expect(milestone.update).not.toHaveBeenCalled();
  });

  it("clears the completion dates when the milestone goes back", async () => {
    milestone.update.mockResolvedValue(row("in_progress"));
    const result = await updateMilestoneAction(MILESTONE_ID, { status: "in_progress" });
    expect(result.success).toBe(true);
    expect(milestone.update).toHaveBeenCalledWith({
      where: { id: MILESTONE_ID },
      data: { status: "in_progress", completedAt: null, notifiedAt: null },
    });
  });
});

describe("completeMilestoneAction", () => {
  it("does not complete (or email) a milestone twice", async () => {
    milestone.updateMany.mockResolvedValue({ count: 0 });
    milestone.findUnique.mockResolvedValue(row("completed"));

    const result = await completeMilestoneAction(MILESTONE_ID, { notifyCustomer: true });

    expect(result).toEqual({ success: false, error: "This milestone is already completed" });
    expect(notifyMilestoneCompleted).not.toHaveBeenCalled();
  });

  it("says so when the milestone does not exist", async () => {
    milestone.updateMany.mockResolvedValue({ count: 0 });
    milestone.findUnique.mockResolvedValue(null);
    const result = await completeMilestoneAction(MILESTONE_ID, { notifyCustomer: false });
    expect(result).toEqual({ success: false, error: "Milestone not found" });
  });

  it("completes an open milestone once", async () => {
    milestone.updateMany.mockResolvedValue({ count: 1 });
    milestone.findUnique.mockResolvedValue(row("completed"));
    const result = await completeMilestoneAction(MILESTONE_ID, { notifyCustomer: false });
    expect(result.success).toBe(true);
    expect(milestone.updateMany).toHaveBeenCalledWith({
      where: { id: MILESTONE_ID, status: { not: "completed" } },
      data: { status: "completed", completedAt: expect.any(Date) },
    });
  });
});

describe("deleteMilestoneAction", () => {
  it("rejects an id that is not a uuid", async () => {
    const result = await deleteMilestoneAction("nope");
    expect(result).toEqual({ success: false, error: "Invalid milestone" });
    expect(milestone.deleteMany).not.toHaveBeenCalled();
  });

  it("succeeds when the milestone is already gone (second click)", async () => {
    milestone.deleteMany.mockResolvedValue({ count: 0 });
    const result = await deleteMilestoneAction(MILESTONE_ID);
    expect(result).toEqual({ success: true });
  });
});

describe("notifyMilestoneAction", () => {
  it("does not email twice within a minute", async () => {
    customerEmail.limit.mockResolvedValue({ success: false });
    const result = await notifyMilestoneAction(MILESTONE_ID);
    expect(result.success).toBe(false);
    expect(notifyMilestoneCompleted).not.toHaveBeenCalled();
    expect(customerEmail.limit).toHaveBeenCalledWith(`milestone:${MILESTONE_ID}`);
  });

  it("frees the slot when the email could not be sent", async () => {
    customerEmail.limit.mockResolvedValue({ success: true });
    notifyMilestoneCompleted.mockResolvedValue({ success: false, error: "Resend down" });
    const result = await notifyMilestoneAction(MILESTONE_ID);
    expect(result).toEqual({ success: false, error: "Resend down" });
    expect(customerEmail.reset).toHaveBeenCalledWith(`milestone:${MILESTONE_ID}`);
  });
});
