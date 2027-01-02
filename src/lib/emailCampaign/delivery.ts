import { Resend } from "resend";
import { prisma } from "@/lib/prisma";
import { normalizeEmail } from "@/lib/contactEmail";
import { startOfUtcDay } from "@/lib/emailQuotaLimits";
import { countDelivery, deliveryStatusFor, type DeliveryCounts, type DeliveryStatus } from "@/lib/emailCampaign/deliveryRules";
import { optOutBouncedContacts, recordSuppressions, type SuppressionEntry } from "@/lib/emailCampaign/suppression";

// What happened to the campaign emails after Resend accepted them. The site
// asks Resend with the key it already sends with (no webhook, no public
// endpoint): its suppression list says which addresses are dead for good
// (hard bounce, spam complaint, manual block), and its list of sent emails
// says how each campaign email ended. Only reads; nothing here sends.

const resend = new Resend(process.env.RESEND_API_KEY!);

const PAGE_SIZE = 100;
/** A campaign email with no final result after this long is not asked about again */
const CHECK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
// Ceilings so a surprise in Resend's answers cannot loop: 100 emails a day
// for 7 days is 7 pages
const MAX_EMAIL_PAGES = 15;
const MAX_SUPPRESSION_PAGES = 100;
const CHUNK = 500;

export type DeliveryCheck =
  | { ok: true; /** Campaign emails that got their result in this check */ updated: number; /** Addresses newly excluded */ suppressed: number; /** Contacts left with no address that works, now without marketing emails */ optedOut: number }
  | { ok: false; code: "restricted_key" | "unavailable"; message: string };

class ResendReadError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

type Page<T> = { data: { has_more: boolean; data: T[] } | null; error: { name: string; message: string } | null };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One page of a Resend list; a rate limit is retried once */
async function readPage<T>(call: () => Promise<Page<T>>) {
  let answer = await call();
  if (answer.error?.name === "rate_limit_exceeded") {
    await wait(1100);
    answer = await call();
  }
  if (answer.error || !answer.data) {
    throw new ResendReadError(answer.error?.name ?? "unknown", answer.error?.message ?? "Resend sent no data");
  }
  return answer.data;
}

/** Resend writes "2026-10-07 08:12:03.412+00" */
export function parseResendDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value.trim().replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
  return Number.isNaN(date.getTime()) ? null : date;
}

async function readSuppressions(): Promise<SuppressionEntry[]> {
  const entries: SuppressionEntry[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_SUPPRESSION_PAGES; page++) {
    const list = await readPage(() => resend.suppressions.list(after ? { limit: PAGE_SIZE, after } : { limit: PAGE_SIZE }));
    for (const row of list.data) {
      entries.push({
        email: row.email,
        reason: row.origin,
        resendEmailId: row.source_id,
        occurredAt: parseResendDate(row.created_at),
      });
    }
    if (!list.has_more || list.data.length === 0) break;
    after = list.data[list.data.length - 1].id;
  }
  return entries;
}

/**
 * Resend's last event of the emails we are waiting on. The list comes newest
 * first, so reading stops once every wanted email was seen or the page is
 * older than the oldest of them.
 */
async function readLastEvents(wanted: Set<string>, oldest: Date): Promise<Map<string, string>> {
  const events = new Map<string, string>();
  let after: string | undefined;
  for (let page = 0; page < MAX_EMAIL_PAGES && events.size < wanted.size; page++) {
    const list = await readPage(() => resend.emails.list(after ? { limit: PAGE_SIZE, after } : { limit: PAGE_SIZE }));
    for (const email of list.data) {
      if (wanted.has(email.id)) events.set(email.id, email.last_event);
    }
    const last = list.data[list.data.length - 1];
    if (!list.has_more || !last) break;
    const lastCreated = parseResendDate(last.created_at);
    // An hour of slack between our clock and Resend's
    if (lastCreated && lastCreated.getTime() < oldest.getTime() - 60 * 60 * 1000) break;
    after = last.id;
  }
  return events;
}

function failure(error: unknown): DeliveryCheck {
  if (error instanceof ResendReadError && error.code === "restricted_api_key") {
    return {
      ok: false,
      code: "restricted_key",
      message:
        "No emails were sent. The Resend API key can only send, so bounces cannot be checked. Create a key with Full access in Resend, save it as RESEND_API_KEY and try again.",
    };
  }
  const detail = error instanceof Error && error.message ? error.message : "no answer";
  return {
    ok: false,
    code: "unavailable",
    message: `No emails were sent. Bounces could not be checked in Resend (${detail}). Try again in a few minutes.`,
  };
}

const chunks = <T,>(list: T[]) => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

/**
 * Asks Resend how the recent campaign emails ended and which addresses are
 * dead, and saves both. Everything is read before anything is written: if
 * Resend cannot be read, nothing changes and the caller must not send.
 */
export async function checkCampaignDelivery(now: Date = new Date()): Promise<DeliveryCheck> {
  const since = new Date(now.getTime() - CHECK_WINDOW_MS);
  const open = await prisma.campaignEmailLog.findMany({
    where: { status: "sent", resendId: { not: null }, sentAt: { gte: since } },
    select: { id: true, resendId: true, emailAddress: true, sentAt: true },
  });

  let suppressions: SuppressionEntry[];
  let events: Map<string, string>;
  try {
    suppressions = await readSuppressions();
    const oldest = open.reduce((min, log) => (log.sentAt < min ? log.sentAt : min), now);
    events = open.length > 0 ? await readLastEvents(new Set(open.map((log) => log.resendId!)), oldest) : new Map();
  } catch (error) {
    return failure(error);
  }

  // How each waiting email ended
  const byStatus = new Map<DeliveryStatus, string[]>();
  const complaints: SuppressionEntry[] = [];
  for (const log of open) {
    const status = deliveryStatusFor(events.get(log.resendId!) ?? "");
    if (!status) continue;
    byStatus.set(status, [...(byStatus.get(status) ?? []), log.id]);
    if (status === "complained") {
      complaints.push({ email: normalizeEmail(log.emailAddress), reason: "complaint", resendEmailId: log.resendId });
    }
  }
  let updated = 0;
  for (const [status, ids] of byStatus) {
    for (const part of chunks(ids)) {
      updated += (await prisma.campaignEmailLog.updateMany({ where: { id: { in: part } }, data: { status } })).count;
    }
  }

  // The suppression list names the email that caused each entry: a campaign
  // email that was "delivered" and later reported as spam is corrected here,
  // and so is a bounce older than the window above
  for (const [reason, status] of [["bounce", "bounced"], ["complaint", "complained"]] as const) {
    const sources = suppressions.flatMap((entry) => (entry.reason === reason && entry.resendEmailId ? [entry.resendEmailId] : []));
    for (const part of chunks(sources)) {
      updated += (
        await prisma.campaignEmailLog.updateMany({
          where: { resendId: { in: part }, status: { in: ["sent", "delivered"] } },
          data: { status },
        })
      ).count;
    }
  }

  const suppressed = await recordSuppressions([...suppressions, ...complaints]);
  const optedOut = await optOutBouncedContacts();

  await prisma.emailCampaign.updateMany({
    where: { emailLogs: { some: { sentAt: { gte: since } } } },
    data: { deliveryCheckedAt: now },
  });

  return { ok: true, updated, suppressed, optedOut };
}

export type CampaignDelivery = { total: DeliveryCounts; lastBatch: DeliveryCounts };

/**
 * Delivery counts per campaign, from what is saved: the whole campaign and
 * its last batch (a campaign sends one batch per UTC day, so the last batch
 * is every email logged since the midnight UTC before lastBatchSentAt).
 */
export async function campaignDelivery(
  campaigns: { id: string; lastBatchSentAt: Date | null }[]
): Promise<Map<string, CampaignDelivery>> {
  const result = new Map<string, CampaignDelivery>();
  if (campaigns.length === 0) return result;

  const totals = await prisma.campaignEmailLog.groupBy({
    by: ["campaignId", "status"],
    where: { campaignId: { in: campaigns.map((campaign) => campaign.id) } },
    _count: { _all: true },
  });
  const lastBatches = await Promise.all(
    campaigns.map((campaign) =>
      campaign.lastBatchSentAt
        ? prisma.campaignEmailLog.groupBy({
            by: ["status"],
            where: { campaignId: campaign.id, sentAt: { gte: startOfUtcDay(campaign.lastBatchSentAt) } },
            _count: { _all: true },
          })
        : Promise.resolve([])
    )
  );

  campaigns.forEach((campaign, index) => {
    result.set(campaign.id, {
      total: countDelivery(
        totals.filter((row) => row.campaignId === campaign.id).map((row) => ({ status: row.status, count: row._count._all }))
      ),
      lastBatch: countDelivery(lastBatches[index].map((row) => ({ status: row.status, count: row._count._all }))),
    });
  });
  return result;
}
