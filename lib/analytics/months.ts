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

/** Local civil date, so a late evening does not roll the month in UTC. */
export function localToday(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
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
