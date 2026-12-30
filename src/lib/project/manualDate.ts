/** A day typed in the admin (YYYY-MM-DD), stored at noon UTC so it reads the same in every US timezone */
export function toManualDate(day: string): Date {
  return new Date(`${day}T12:00:00.000Z`);
}

/** A day of margin: "today" in the admin's timezone can be tomorrow or yesterday for the server */
export function isFutureManualDate(date: Date, now: Date = new Date()): boolean {
  return date.getTime() > now.getTime() + 24 * 60 * 60 * 1000;
}
