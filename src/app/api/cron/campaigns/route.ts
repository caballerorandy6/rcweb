import { NextResponse } from "next/server";
import { isCronRequestAuthorized } from "@/lib/cronAuth";
import { runDailyCampaigns } from "@/lib/emailCampaign/daily";
import { reportError } from "@/lib/reportError";

// Daily Vercel cron (vercel.json, CAMPAIGN_CRON_HOUR_UTC): sends the next
// batch of the active email campaigns. Vercel may skip a run or deliver it
// twice, and does not retry a failed one: see runDailyCampaigns.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  if (!isCronRequestAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const outcome = await runDailyCampaigns();
    return NextResponse.json(outcome, { status: outcome.ok ? 200 : 502 });
  } catch (error) {
    reportError("The daily campaigns cron failed", error, { tags: { feature: "campaigns" } });
    return NextResponse.json({ error: "Failed to send the campaigns" }, { status: 500 });
  }
}
