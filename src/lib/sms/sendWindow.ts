import { businessDay, dayHourInstant, shiftDays } from "@/lib/businessCalendar";
import { BUSINESS_TIME_ZONE } from "@/lib/company";

/**
 * When an SMS campaign may go out, on Houston's clock. The recipient's time
 * zone is unknown, so the hours are the ones that respect both limits below
 * from New York to Los Angeles at once:
 * - 47 CFR 64.1200(c)(1): 8:00 to 21:00, recipient's local time.
 * - Tex. Bus. & Com. Code 301.051(b)(2): 9:00 to 21:00, Sunday 12:00 to 21:00.
 * Whether they bind texts sent with consent is unsettled; they are followed
 * as a precaution. Alaska and Hawaii are not covered.
 */
const WEEKDAY_OPENS = 11;
const SUNDAY_OPENS = 14;
const CLOSES = 20;

/** A campaign runs for five minutes at most (`maxDuration` of the /sms page) */
const CAMPAIGN_MAX_MS = 5 * 60_000;

export type SmsSendWindow = { open: true; closesAt: Date } | { open: false; opensAt: Date };

/** Whether a campaign can start now, and until when it can send or when the next one can start */
export function smsSendWindow(now: Date): SmsSendWindow {
  const today = businessDay(now);
  const opening = (day: Date) => dayHourInstant(day, day.getUTCDay() === 0 ? SUNDAY_OPENS : WEEKDAY_OPENS);

  const opensAt = opening(today);
  if (now < opensAt) return { open: false, opensAt };
  const closesAt = dayHourInstant(today, CLOSES);
  if (now.getTime() < closesAt.getTime() - CAMPAIGN_MAX_MS) return { open: true, closesAt };
  return { open: false, opensAt: opening(shiftDays(today, 1)) };
}

export const SMS_HOURS_TEXT =
  "Monday to Saturday from 11:00 AM to 8:00 PM and Sunday from 2:00 PM to 8:00 PM, Houston time";

const dayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TIME_ZONE,
  weekday: "long",
  month: "long",
  day: "numeric",
});
const hourFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});

/** Why a campaign cannot start now and when it can, for the admin */
export function closedWindowMessage(opensAt: Date): string {
  // Some ICU versions put a narrow no-break space before AM/PM
  const hour = hourFormat.format(opensAt).replace(/\s/g, " ");
  return `Campaigns go out ${SMS_HOURS_TEXT}, so that nobody gets a text too early or too late where they live; the last one can start at 7:55 PM. The next one can start on ${dayFormat.format(opensAt)} at ${hour}.`;
}
