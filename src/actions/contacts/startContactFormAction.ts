"use server";

import { issueFormStartToken } from "@/lib/formTimer";

/**
 * The signed time a visitor started a public form (contact, blog
 * subscription), sent back with the submission so the server can tell how
 * long the form was open. Signing is all it does (no database), so it needs
 * no rate limit of its own.
 */
export async function startContactFormAction(): Promise<string> {
  return issueFormStartToken();
}
