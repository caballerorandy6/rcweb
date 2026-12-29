import { z } from "zod";

const address = z.email();

/**
 * The Reply-To of a notice the admin receives about a visitor: their address,
 * so "Reply" reaches them and not the no-reply sender. Undefined when they
 * left none or it is not an address (a name, two addresses, a header line),
 * and then the email goes out without the header.
 */
export function visitorReplyTo(email: string | null | undefined): string | undefined {
  const typed = email?.trim();
  return typed && address.safeParse(typed).success ? typed : undefined;
}
