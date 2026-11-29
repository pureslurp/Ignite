import type { LedgerCharge } from "@/lib/analytics/charges";
import { roundMoney, formatDeltaDollars } from "@/lib/analytics/format";
import {
  inMonthWindow,
  partialCutoff,
  shiftMonth,
} from "@/lib/analytics/months";

export interface SpendDelta {
  label: string;
  tone: "down" | "up" | "flat";
  amount: number | null;
  pct: number | null;
}

/**
 * Lower spending is the good direction. A sub-dollar or sub-1.5% move reads
 * as even so noise does not look like a trend.
 */
export function spendDelta(current: number, previous: number | null): SpendDelta {
  if (previous == null) {
    return { label: "—", tone: "flat", amount: null, pct: null };
  }
  if (previous === 0 && current > 0) {
    return { label: "new", tone: "flat", amount: roundMoney(current), pct: null };
  }
  if (previous === 0 && current === 0) {
    return { label: "—", tone: "flat", amount: 0, pct: 0 };
  }
  const amount = roundMoney(current - previous);
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  if (Math.abs(amount) < 1 || Math.abs(pct) < 1.5) {
    return { label: "even", tone: "flat", amount, pct };
  }
  const tone = amount < 0 ? "down" : "up";
  const sign = amount < 0 ? "−" : "+";
  const label = `${formatDeltaDollars(amount)} · ${sign}${Math.abs(pct).toFixed(0)}%`;
  return { label, tone, amount, pct };
}

export interface SumOptions {
  month: string;
  /** Same day-of-month cutoff. Null means the whole month. */
  throughDay?: number | null;
  /**
   * `typical` drops one-off life events. `all` keeps them.
   * One-off is never inferred from the amount — only the flag counts.
   */
  mode: "all" | "typical";
  categoryId?: string;
}

export function sumCharges(
  charges: LedgerCharge[],
  options: SumOptions
): { total: number; count: number } {
  let total = 0;
  let count = 0;
  const throughDay = options.throughDay ?? null;
  for (const charge of charges) {
    if (!inMonthWindow(charge.date, options.month, throughDay)) continue;
    if (options.categoryId && charge.categoryId !== options.categoryId) continue;
    if (charge.amount === 0) continue;
    if (options.mode === "typical" && charge.oneOff) continue;
    total += charge.amount;
    count += 1;
  }
  return { total: roundMoney(total), count };
}

export function oneOffTotal(
  charges: LedgerCharge[],
  month: string,
  throughDay: number | null
): number {
  let total = 0;
  for (const charge of charges) {
    if (!charge.oneOff) continue;
    if (!inMonthWindow(charge.date, month, throughDay)) continue;
    if (charge.amount === 0) continue;
    total += charge.amount;
  }
  return roundMoney(total);
}

export interface MonthBaseline {
  month: string;
  /** Typical spending for the whole month. Null when that month has no counted charges. */
  typical: number | null;
}

export interface TypicalComparison {
  partial: boolean;
  throughDay: number | null;
  currentTypical: number;
  currentTotal: number;
  /** The calendar month before this one, in full. */
  previous: MonthBaseline;
  /** The same month a year earlier, in full. */
  yearAgo: MonthBaseline;
  deltaVsPrevious: SpendDelta;
  deltaVsYearAgo: SpendDelta;
}

/** Where the recent-average mark sits on a category gauge. */
export const GAUGE_MARK = 75;

function monthHasCharges(charges: LedgerCharge[], month: string): boolean {
  return charges.some(
    (charge) => charge.date.startsWith(month) && charge.amount !== 0
  );
}

/** A month of only one-offs has no typical spending, so it is not a baseline. */
function monthHasTypical(charges: LedgerCharge[], month: string): boolean {
  return charges.some(
    (charge) =>
      charge.date.startsWith(month) && charge.amount !== 0 && !charge.oneOff
  );
}

function fullMonthBaseline(charges: LedgerCharge[], month: string): MonthBaseline {
  if (!monthHasCharges(charges, month)) return { month, typical: null };
  return {
    month,
    typical: sumCharges(charges, { month, mode: "typical" }).total,
  };
}

/**
 * Compare a month's typical spending with all of last month and with all of
 * the same month last year. An open month still stops at today on its own
 * side. The earlier months are complete.
 */
export function compareTypicalMonth(
  charges: LedgerCharge[],
  month: string,
  today: string
): TypicalComparison {
  const throughDay = partialCutoff(month, today);
  const currentTypical = sumCharges(charges, {
    month,
    throughDay,
    mode: "typical",
  }).total;
  const currentTotal = sumCharges(charges, {
    month,
    throughDay,
    mode: "all",
  }).total;
  const previous = fullMonthBaseline(charges, shiftMonth(month, -1));
  const yearAgo = fullMonthBaseline(charges, shiftMonth(month, -12));

  return {
    partial: throughDay != null,
    throughDay,
    currentTypical,
    currentTotal,
    previous,
    yearAgo,
    deltaVsPrevious: spendDelta(currentTypical, previous.typical),
    deltaVsYearAgo: spendDelta(currentTypical, yearAgo.typical),
  };
}

/**
 * Typical average for one category across up to three earlier months.
 * A month of only one-offs is skipped. A month that had other spending but
 * nothing in this category counts as zero, so a rare category does not
 * look like a monthly habit.
 */
export function categoryAverage(
  charges: LedgerCharge[],
  month: string,
  categoryId: string
): number | null {
  const samples: number[] = [];
  for (let i = 1; i <= 3; i++) {
    const candidate = shiftMonth(month, -i);
    if (!monthHasTypical(charges, candidate)) continue;
    samples.push(
      sumCharges(charges, {
        month: candidate,
        mode: "typical",
        categoryId,
      }).total
    );
  }
  if (samples.length === 0 || samples.every((sample) => sample === 0)) return null;
  return roundMoney(samples.reduce((sum, sample) => sum + sample, 0) / samples.length);
}

/**
 * Fill width for a gauge whose average mark is at 75%. Matching the average
 * lands on the mark. Spending more runs toward the end of the track.
 */
export function gaugeFillPercent(current: number, average: number | null): number {
  if (average == null || average <= 0 || current <= 0) return 0;
  return Math.min(100, Math.round((current / average) * GAUGE_MARK));
}

export interface CategoryDelta {
  categoryId: string;
  name: string;
  /** Amount shown for this month. Honors the one-off toggle. The delta does not. */
  amount: number;
  /** All of last month, one-offs removed. */
  previousTypical: number;
  /** Average the gauge mark represents. Null when this category has no recent history. */
  average: number | null;
  /** Width of the gauge fill, 0–100. The average mark stays at {@link GAUGE_MARK}. */
  fill: number;
  delta: SpendDelta;
}

export function categoryDeltas(
  charges: LedgerCharge[],
  month: string,
  today: string,
  hideOneOffs: boolean
): CategoryDelta[] {
  const throughDay = partialCutoff(month, today);
  const previousMonth = shiftMonth(month, -1);
  const hasPrevious = monthHasCharges(charges, previousMonth);
  const mode = hideOneOffs ? "typical" : "all";
  const ids = new Set<string>();
  for (const charge of charges) {
    if (!inMonthWindow(charge.date, month, throughDay)) continue;
    if (charge.amount === 0) continue;
    if (hideOneOffs && charge.oneOff) continue;
    ids.add(charge.categoryId);
  }
  const rows: CategoryDelta[] = [];
  for (const categoryId of ids) {
    const sample = charges.find((charge) => charge.categoryId === categoryId);
    const amount = sumCharges(charges, {
      month,
      throughDay,
      mode,
      categoryId,
    }).total;
    const currentTypical = sumCharges(charges, {
      month,
      throughDay,
      mode: "typical",
      categoryId,
    }).total;
    const previousTypical = hasPrevious
      ? sumCharges(charges, {
          month: previousMonth,
          mode: "typical",
          categoryId,
        }).total
      : 0;
    const average = categoryAverage(charges, month, categoryId);
    rows.push({
      categoryId,
      name: sample?.categoryName ?? "Uncategorized",
      amount,
      previousTypical,
      average,
      fill: gaugeFillPercent(amount, average),
      delta: spendDelta(
        currentTypical,
        hasPrevious ? previousTypical : null
      ),
    });
  }
  rows.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  return rows;
}
