import type { LedgerCharge } from "@/lib/analytics/charges";
import { normalizeMerchant } from "@/lib/analytics/charges";
import { roundMoney } from "@/lib/analytics/format";
import { isYearMonth, shiftMonth } from "@/lib/analytics/months";

export type RecurringStatus =
  | "on_track"
  | "missing"
  | "new"
  | "ended"
  | "amount_changed";

export interface RecurringItem {
  merchant: string;
  categoryName: string;
  cadence: "Monthly";
  status: RecurringStatus;
  statusLabel: string;
  /** Median of the steady charges. */
  amount: number | null;
  amountNote: string;
  /** Month key → that month's charge, limited to the requested range. */
  months: Record<string, number>;
  latestAmount: number;
}

interface SeriesCharge {
  month: string;
  amount: number;
  merchant: string;
  categoryName: string;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Within $2 or 8%, whichever is larger. */
function close(amount: number, baseline: number): boolean {
  const tolerance = Math.max(2, Math.abs(baseline) * 0.08);
  return Math.abs(amount - baseline) <= tolerance;
}

function consecutive(months: string[]): boolean {
  for (let i = 1; i < months.length; i++) {
    if (shiftMonth(months[i - 1]!, 1) !== months[i]) return false;
  }
  return true;
}

function statusRank(status: RecurringStatus): number {
  switch (status) {
    case "missing":
      return 0;
    case "amount_changed":
      return 1;
    case "new":
      return 2;
    case "on_track":
      return 3;
    case "ended":
      return 4;
  }
}

/**
 * Conservative monthly detection. A merchant qualifies only when it posts
 * about once a month, for at least two consecutive months, at a similar
 * amount. One-offs are ignored. A single huge charge is not a subscription,
 * and a busy merchant (groceries, dining) is not either.
 */
export function detectRecurring(
  charges: LedgerCharge[],
  range: { from: string; to: string },
  options?: { partialEnd?: boolean }
): RecurringItem[] {
  if (!isYearMonth(range.from) || !isYearMonth(range.to) || range.from > range.to) {
    return [];
  }
  const partialEnd = options?.partialEnd === true;
  const dataMonths = new Set<string>();
  const byMerchant = new Map<string, SeriesCharge[]>();

  for (const charge of charges) {
    if (charge.amount === 0 || charge.oneOff) continue;
    const month = charge.date.slice(0, 7);
    if (!isYearMonth(month)) continue;
    dataMonths.add(month);
    const key = normalizeMerchant(charge.merchant);
    if (!key) continue;
    const list = byMerchant.get(key) ?? [];
    list.push({
      month,
      amount: charge.amount,
      merchant: charge.merchant,
      categoryName: charge.categoryName,
    });
    byMerchant.set(key, list);
  }

  const items: RecurringItem[] = [];
  for (const series of byMerchant.values()) {
    const item = classifySeries(series, range, dataMonths, partialEnd);
    if (item) items.push(item);
  }
  items.sort(
    (a, b) =>
      statusRank(a.status) - statusRank(b.status) ||
      (b.amount ?? b.latestAmount) - (a.amount ?? a.latestAmount) ||
      a.merchant.localeCompare(b.merchant)
  );
  return items;
}

function classifySeries(
  series: SeriesCharge[],
  range: { from: string; to: string },
  dataMonths: Set<string>,
  partialEnd: boolean
): RecurringItem | null {
  const byMonth = new Map<string, SeriesCharge[]>();
  for (const charge of series) {
    const list = byMonth.get(charge.month) ?? [];
    list.push(charge);
    byMonth.set(charge.month, list);
  }
  // More than one post in a month is a shop, not a subscription.
  for (const posts of byMonth.values()) {
    if (posts.length !== 1) return null;
  }
  const months = [...byMonth.keys()].sort();
  if (months.length < 2 || !consecutive(months)) return null;

  const posts = months.map((month) => byMonth.get(month)![0]!);
  const amounts = posts.map((post) => post.amount);
  const end = range.to;
  const monthBeforeEnd = shiftMonth(end, -1);
  const last = months[months.length - 1]!;
  const first = months[0]!;

  const prior = posts.slice(0, -1);
  const latest = posts[posts.length - 1]!;
  const priorMedian = median(prior.map((post) => post.amount));
  const priorTight =
    prior.length >= 2 && prior.every((post) => close(post.amount, priorMedian));
  const allMedian = median(amounts);
  const allTight = amounts.every((amount) => close(amount, allMedian));
  const latestChanged =
    last === end &&
    prior.length >= 2 &&
    priorTight &&
    !close(latest.amount, priorMedian);

  if (!allTight && !latestChanged) return null;

  let status: RecurringStatus;
  if (latestChanged) {
    status = "amount_changed";
  } else if (last === end) {
    const historyBefore = [...dataMonths].some((month) => month < first);
    status =
      months.length === 2 && first === monthBeforeEnd && historyBefore
        ? "new"
        : "on_track";
  } else if (last === monthBeforeEnd) {
    status = "missing";
  } else if (last <= shiftMonth(end, -2)) {
    status = "ended";
  } else {
    return null;
  }

  const inRange = (month: string) => month >= range.from && month <= range.to;
  const touchesRange = months.some(inRange);
  const diedAtTheEdge =
    (status === "ended" || status === "missing") &&
    last >= shiftMonth(range.from, -1) &&
    last < range.from;
  if (!touchesRange && !diedAtTheEdge) return null;

  const monthMap: Record<string, number> = {};
  for (const post of posts) {
    if (inRange(post.month) || (diedAtTheEdge && post.month >= shiftMonth(range.from, -2))) {
      monthMap[post.month] = roundMoney(post.amount);
    }
  }

  const steady = latestChanged ? priorMedian : allMedian;
  return {
    merchant: latest.merchant,
    categoryName: latest.categoryName,
    cadence: "Monthly",
    status,
    statusLabel: labelFor(status, partialEnd),
    amount: roundMoney(steady),
    amountNote: latestChanged ? "Latest charge differs" : "Monthly",
    months: monthMap,
    latestAmount: roundMoney(latest.amount),
  };
}

function labelFor(status: RecurringStatus, partialEnd: boolean): string {
  switch (status) {
    case "on_track":
      return "On track";
    case "missing":
      return partialEnd
        ? "Missing this month — month still open"
        : "Missing this month";
    case "new":
      return "New";
    case "ended":
      return "Ended";
    case "amount_changed":
      return "Amount changed";
  }
}
