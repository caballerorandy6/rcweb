import { businessToday, monthStart, monthStartInstant } from "@/lib/maintenanceHours";

// Calendar boundaries of the admin's figures in business time (Houston):
// "this month", "this week" and each day of a chart start at midnight in
// Houston, not in UTC, so a lead at 8 pm on the 31st counts on the 31st.

const DAY_MS = 86_400_000;

/** The Houston calendar day an instant falls on, as midnight UTC */
export function businessDay(instant: Date): Date {
  return new Date(`${businessToday(instant)}T00:00:00.000Z`);
}

/** The Houston calendar day an instant falls on, as YYYY-MM-DD */
export function businessDayKey(instant: Date): string {
  return businessToday(instant);
}

/** The Houston calendar year an instant falls in: 7 pm on Dec 31 is still the old year */
export function businessYear(instant: Date): number {
  return Number(businessToday(instant).slice(0, 4));
}

/** A calendar day (midnight UTC) `delta` days away */
export function shiftDays(day: Date, delta: number): Date {
  return new Date(day.getTime() + delta * DAY_MS);
}

/** The instant a Houston calendar day (given as midnight UTC) begins */
export function dayStartInstant(day: Date): Date {
  return monthStartInstant(day);
}

/** The instant a Houston calendar day (midnight UTC) reaches `hour` on Houston's clock */
export function dayHourInstant(day: Date, hour: number): Date {
  // monthStartInstant turns any Houston wall clock, given as UTC, into its instant
  return monthStartInstant(new Date(day.getTime() + hour * 3_600_000));
}

/** Sunday of the week a calendar day (midnight UTC) is in */
export function weekOfDay(day: Date): Date {
  return shiftDays(day, -day.getUTCDay());
}

/** When the current week (Sunday to Saturday, Houston time) began */
export function startOfBusinessWeek(now: Date): Date {
  return dayStartInstant(weekOfDay(businessDay(now)));
}

/** When the current month (Houston time) began */
export function startOfBusinessMonth(now: Date): Date {
  return monthStartInstant(monthStart(now));
}
