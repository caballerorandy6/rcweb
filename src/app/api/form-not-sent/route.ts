import type { NextRequest } from "next/server";
import { notSentLocation } from "@/lib/forms/notSent";

/**
 * Receives a form the browser sent without React (see lib/forms/notSent). The
 * body may hold a password or a customer's details: it is never read, stored
 * or logged. 303 turns the POST into a GET, so reloading sends nothing again.
 */
export function POST(request: NextRequest) {
  const location = notSentLocation({
    form: request.nextUrl.searchParams.get("form"),
    referer: request.headers.get("referer"),
    host: request.headers.get("host"),
  });
  return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
}
