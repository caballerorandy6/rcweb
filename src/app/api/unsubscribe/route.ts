import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import * as Sentry from "@sentry/nextjs";
import { localizePathname } from "@/i18n/paths";
import { optOutEmail } from "@/lib/emailOptOut";
import { isValidUnsubscribeToken } from "@/lib/unsubscribe";

// One-click unsubscribe (RFC 8058) from the List-Unsubscribe header of our
// campaigns. The mail provider POSTs here with no cookies; the signed token in
// the URL proves the link came from an email sent to that address.

const EmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

function signedAddress(request: NextRequest): string | null {
  const params = request.nextUrl.searchParams;
  const parsed = EmailSchema.safeParse(params.get("email") ?? "");
  if (!parsed.success) return null;
  return isValidUnsubscribeToken(parsed.data, params.get("token")) ? parsed.data : null;
}

export async function POST(request: NextRequest) {
  const address = signedAddress(request);
  if (!address) {
    return NextResponse.json({ error: "Invalid unsubscribe link" }, { status: 400 });
  }
  try {
    await optOutEmail(address);
    return NextResponse.json({ success: true });
  } catch (error) {
    Sentry.captureException(error, { tags: { feature: "unsubscribe" } });
    return NextResponse.json({ error: "Unsubscribe failed" }, { status: 500 });
  }
}

/**
 * A client that opens the header link in a browser lands on the page, which
 * asks before unsubscribing: link scanners fetch URLs with GET.
 */
export function GET(request: NextRequest) {
  const page = new URL(localizePathname("/unsubscribe", "en"), request.nextUrl.origin);
  page.search = request.nextUrl.search;
  return NextResponse.redirect(page, 303);
}
