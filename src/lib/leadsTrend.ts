import {
  businessDay,
  businessDayKey,
  dayStartInstant,
  shiftDays,
  weekOfDay,
} from "@/lib/businessCalendar";

export const LEADS_TREND_PERIODS = ["7d", "30d", "90d"] as const;
export type LeadsTrendPeriod = (typeof LEADS_TREND_PERIODS)[number];

export interface LeadTrendPoint {
  date: string;
  label: string;
  leads: number;
  conversions: number;
}

const DAYS: Record<LeadsTrendPeriod, number> = { "7d": 7, "30d": 30, "90d": 90 };

const dayLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const dayOfMonth = new Intl.DateTimeFormat("en-US", { day: "numeric", timeZone: "UTC" });

const key = (day: Date) => day.toISOString().slice(0, 10);

/**
 * The window a period covers: the last N calendar days in Houston, today
 * included. `since` is the instant its first day began.
 */
export function leadsTrendWindow(period: LeadsTrendPeriod, now: Date): { firstDay: Date; since: Date } {
  const firstDay = shiftDays(businessDay(now), -(DAYS[period] - 1));
  return { firstDay, since: dayStartInstant(firstDay) };
}

/**
 * Leads per Houston day (per week from Sunday for 90 days), every bucket of
 * the window present even when empty. A conversion is a lead of the bucket
 * that is WON today.
 */
export function buildLeadsTrend(
  contacts: { createdAt: Date; leadStatus: string }[],
  period: LeadsTrendPeriod,
  now: Date
): LeadTrendPoint[] {
  const weekly = period === "90d";
  const today = businessDay(now);
  const { firstDay } = leadsTrendWindow(period, now);
  const bucketOf = (day: Date) => (weekly ? weekOfDay(day) : day);

  const buckets = new Map<string, LeadTrendPoint>();
  for (let day = bucketOf(firstDay); day <= today; day = shiftDays(day, weekly ? 7 : 1)) {
    const label = weekly
      ? `${dayLabel.format(day)} - ${dayOfMonth.format(shiftDays(day, 6))}`
      : dayLabel.format(day);
    buckets.set(key(day), { date: key(day), label, leads: 0, conversions: 0 });
  }

  for (const contact of contacts) {
    const day = new Date(`${businessDayKey(contact.createdAt)}T00:00:00.000Z`);
    if (day < firstDay) continue;
    const bucket = buckets.get(key(bucketOf(day)));
    if (!bucket) continue;
    bucket.leads++;
    if (contact.leadStatus === "WON") bucket.conversions++;
  }

  return [...buckets.values()];
}
