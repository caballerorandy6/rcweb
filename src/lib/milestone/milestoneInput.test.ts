import { describe, expect, it } from "vitest";
import { CreateMilestoneSchema, UpdateMilestoneSchema, firstIssue } from "./milestoneInput";

const PROJECT_ID = "3f0c1b9e-6a55-4d0e-9f43-2b6a0c1d7e11";

describe("CreateMilestoneSchema", () => {
  it("accepts a normal milestone and trims it", () => {
    const parsed = CreateMilestoneSchema.parse({ projectId: PROJECT_ID, title: "  Design  ", description: "  ", order: 0 });
    expect(parsed).toEqual({ projectId: PROJECT_ID, title: "Design", description: null, order: 0 });
  });

  it.each([
    ["an empty title", { title: "   " }],
    ["a title over 200 characters", { title: "x".repeat(201) }],
    ["a description over 2000 characters", { description: "x".repeat(2001) }],
    ["a negative order", { order: -1 }],
    ["a fractional order", { order: 1.5 }],
    ["a project id that is not a uuid", { projectId: "nope" }],
  ])("rejects %s", (_label, override) => {
    const input = { projectId: PROJECT_ID, title: "Design", description: null, order: 0, ...override };
    expect(CreateMilestoneSchema.safeParse(input).success).toBe(false);
  });
});

describe("UpdateMilestoneSchema", () => {
  it("accepts a rename and a move back to pending", () => {
    expect(UpdateMilestoneSchema.parse({ title: "New" })).toEqual({ title: "New" });
    expect(UpdateMilestoneSchema.parse({ status: "pending" })).toEqual({ status: "pending" });
  });

  it("does not complete a milestone: completion has its own action", () => {
    expect(UpdateMilestoneSchema.safeParse({ status: "completed" }).success).toBe(false);
  });

  it.each([["projectId"], ["notifiedAt"], ["completedAt"], ["order"]])(
    "rejects any other column (%s)",
    (key) => {
      expect(UpdateMilestoneSchema.safeParse({ title: "New", [key]: "x" }).success).toBe(false);
    }
  );

  it("rejects an update with nothing to change", () => {
    expect(UpdateMilestoneSchema.safeParse({}).success).toBe(false);
  });
});

describe("firstIssue", () => {
  it("returns the first message of a failed parse", () => {
    const result = CreateMilestoneSchema.safeParse({ projectId: PROJECT_ID, title: "", description: null, order: 0 });
    expect(result.success).toBe(false);
    if (!result.success) expect(firstIssue(result.error)).toBe("Title is required");
  });
});
