/** Calendar helpers for YYYY-MM months. Dates are civil days, not instants. */

const SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export function isYearMonth(value: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

export function parseYearMonth(
  month: string
): { start: string; end: string } | null {
  if (!isYearMonth(month)) return null;
  const last = daysInMonth(month);
  return {
    start: `${month}-01`,
    end: `${month}-${String(last).padStart(2, "0")}`,
  };
}

export function daysInMonth(month: string): number {
  const [year, mo] = month.split("-").map(Number);
  return new Date(Date.UTC(year!, mo!, 0)).getUTCDate();
}

export function shiftMonth(month: string, delta: number): string {
  const [year, mo] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year!, mo! - 1 + delta, 1));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

/**
 * Month Overview should open on. Stay on the current month when it has any
 * stored row. Otherwise walk back to the most recent earlier month that does.
 * Future months and empty history leave the current month in place.
 */
export function overviewDefaultMonth(
  currentMonth: string,
  dates: Iterable<string>
): string {
  if (!isYearMonth(currentMonth)) return currentMonth;
  const monthsWithRows = new Set<string>();
  for (const date of dates) {
    const month = date.slice(0, 7);
    if (isYearMonth(month)) monthsWithRows.add(month);
  }
  if (monthsWithRows.has(currentMonth)) return currentMonth;
  let cursor = currentMonth;
  for (let i = 0; i < 240; i++) {
    cursor = shiftMonth(cursor, -1);
    if (monthsWithRows.has(cursor)) return cursor;
  }
  return currentMonth;
}

export function monthsInRange(from: string, to: string): string[] {
  if (!isYearMonth(from) || !isYearMonth(to) || from > to) return [];
  const out: string[] = [];
  let cursor = from;
  while (cursor <= to && out.length < 240) {
    out.push(cursor);
    cursor = shiftMonth(cursor, 1);
  }
  return out;
}

export function monthSpan(from: string, to: string): number {
  return monthsInRange(from, to).length;
}

export function monthParts(month: string): {
  name: string;
  short: string;
  year: string;
} {
  const index = Number(month.slice(5, 7)) - 1;
  return {
    name: LONG[index] ?? month,
    short: SHORT[index] ?? month,
    year: month.slice(0, 4),
  };
}

/** The ledger's home zone. Vercel runs UTC, which is a day ahead after 7pm Detroit. */
export const LEDGER_TIME_ZONE = "America/Detroit";

/** Viewer's civil date. The browser clock is right for the UI; the API must not use this on the server. */
export function localToday(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Civil date in a named zone. `en-CA` formats as YYYY-MM-DD. */
export function civilDateInTimeZone(
  now: Date,
  timeZone: string
): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

export function detroitToday(now = new Date()): string {
  return civilDateInTimeZone(now, LEDGER_TIME_ZONE);
}

export function isCivilDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Summary "today". An explicit `YYYY-MM-DD` wins; otherwise the date is
 * America/Detroit, not the server's UTC date.
 */
export function resolveSummaryToday(
  override: string | null,
  now = new Date()
): { ok: true; today: string } | { ok: false; error: string } {
  if (override == null || override.trim() === "") {
    return { ok: true, today: detroitToday(now) };
  }
  const value = override.trim();
  if (!isCivilDate(value)) {
    return { ok: false, error: "today must be YYYY-MM-DD" };
  }
  return { ok: true, today: value };
}

/**
 * Day-of-month cutoff for an open month. The last civil day of the month is
 * a full month, so the cutoff is null.
 */
export function partialCutoff(month: string, today: string): number | null {
  if (!isYearMonth(month) || !today.startsWith(month)) return null;
  const day = Number(today.slice(8, 10));
  if (!Number.isFinite(day) || day < 1) return null;
  const last = daysInMonth(month);
  if (day >= last) return null;
  return day;
}

export function dayOfMonth(date: string): number {
  return Number(date.slice(8, 10));
}

export function inMonthWindow(
  date: string,
  month: string,
  throughDay: number | null
): boolean {
  if (date.slice(0, 7) !== month) return false;
  if (throughDay == null) return true;
  return dayOfMonth(date) <= throughDay;
}

/** Expand a drill-down `month` or `from`/`to` into inclusive civil dates. */
export function drillDateBounds(input: {
  month?: string | null;
  from?: string | null;
  to?: string | null;
}): { from: string; to: string } | null {
  if (input.month && isYearMonth(input.month)) {
    const bounds = parseYearMonth(input.month);
    return bounds ? { from: bounds.start, to: bounds.end } : null;
  }
  const from = normalizeBound(input.from, "start");
  const to = normalizeBound(input.to, "end");
  if (!from && !to) return null;
  return { from: from ?? "0000-01-01", to: to ?? "9999-12-31" };
}

function normalizeBound(
  value: string | null | undefined,
  edge: "start" | "end"
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (isYearMonth(trimmed)) {
    const bounds = parseYearMonth(trimmed);
    if (!bounds) return null;
    return edge === "start" ? bounds.start : bounds.end;
  }
  return null;
}
