import { z } from "zod";

const title = z.string().trim().min(1, "Title is required").max(200, "Title is too long");

// An empty description is stored as null, like the form does
const description = z
  .string()
  .trim()
  .max(2000, "Description is too long")
  .nullable()
  .transform((value) => value || null);

export const CreateMilestoneSchema = z.object({
  projectId: z.uuid("Invalid project"),
  title,
  description,
  order: z.int("Invalid order").min(0, "Invalid order").max(1000, "Invalid order"),
});

/**
 * What the admin can change on a milestone. Strict: any other column (the
 * project, the completion dates) is rejected, and completing goes through
 * completeMilestoneAction so the customer email and its timestamps stay right.
 */
export const UpdateMilestoneSchema = z
  .strictObject({
    title: title.optional(),
    description: description.optional(),
    status: z.enum(["pending", "in_progress"], "Invalid status").optional(),
  })
  .refine((data) => Object.keys(data).length > 0, "Nothing to update");

export const MilestoneIdSchema = z.uuid("Invalid milestone");

export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Invalid input";
}
