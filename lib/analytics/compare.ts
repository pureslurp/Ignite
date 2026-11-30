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

export interface MonthAverage {
  /** Months with ordinary spending that went into the average. */
  months: number;
  /** How far back the average looked: 6 or 12. */
  window: 6 | 12;
  typical: number;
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
  /** Full months of typical spending over the previous 6 months. */
  average6: MonthAverage | null;
  /** Full months of typical spending over the previous 12 months. */
  average12: MonthAverage | null;
  deltaVsPrevious: SpendDelta;
  deltaVsYearAgo: SpendDelta;
  deltaVsAverage6: SpendDelta;
  deltaVsAverage12: SpendDelta;
}

/** Where the recent-average mark sits on a category gauge. */
export const GAUGE_MARK = 75;

/** Preferred window for the category gauge, widened when that window has none of the category. */
export const CATEGORY_AVERAGE_MONTHS = 6;
export const CATEGORY_AVERAGE_MONTHS_MAX = 12;

export interface ChargeIndex {
  byMonth: Map<string, LedgerCharge[]>;
}

/** Group charges by calendar month so a month change does not rescan the ledger. */
export function indexCharges(charges: LedgerCharge[]): ChargeIndex {
  const byMonth = new Map<string, LedgerCharge[]>();
  for (const charge of charges) {
    const key = charge.date.slice(0, 7);
    const bucket = byMonth.get(key);
    if (bucket) bucket.push(charge);
    else byMonth.set(key, [charge]);
  }
  return { byMonth };
}

type ChargeSource = LedgerCharge[] | ChargeIndex;

function sourceIndex(source: ChargeSource): ChargeIndex {
  return Array.isArray(source) ? indexCharges(source) : source;
}

function monthRows(index: ChargeIndex, month: string): LedgerCharge[] {
  return index.byMonth.get(month) ?? [];
}

function sumMonth(
  rows: LedgerCharge[],
  options: {
    throughDay?: number | null;
    mode: "all" | "typical";
    categoryId?: string;
  }
): { total: number; count: number } {
  let total = 0;
  let count = 0;
  const throughDay = options.throughDay ?? null;
  for (const charge of rows) {
    if (throughDay != null && Number(charge.date.slice(8, 10)) > throughDay) continue;
    if (options.categoryId && charge.categoryId !== options.categoryId) continue;
    if (charge.amount === 0) continue;
    if (options.mode === "typical" && charge.oneOff) continue;
    total += charge.amount;
    count += 1;
  }
  return { total: roundMoney(total), count };
}

function monthHasCharges(rows: LedgerCharge[]): boolean {
  return rows.some((charge) => charge.amount !== 0);
}

/** A month of only one-offs has no typical spending, so it is not a baseline. */
function monthHasTypical(rows: LedgerCharge[]): boolean {
  return rows.some((charge) => charge.amount !== 0 && !charge.oneOff);
}

function monthIncluded(rows: LedgerCharge[], mode: "all" | "typical"): boolean {
  return mode === "typical" ? monthHasTypical(rows) : monthHasCharges(rows);
}

function fullMonthBaseline(
  index: ChargeIndex,
  month: string,
  mode: "all" | "typical"
): MonthBaseline {
  const rows = monthRows(index, month);
  if (!monthIncluded(rows, mode)) return { month, typical: null };
  return { month, typical: sumMonth(rows, { mode }).total };
}

/** Average spending across the previous window of calendar months. */
function trailingAverage(
  index: ChargeIndex,
  month: string,
  window: 6 | 12,
  mode: "all" | "typical"
): MonthAverage | null {
  const samples: number[] = [];
  for (let i = 1; i <= window; i++) {
    const rows = monthRows(index, shiftMonth(month, -i));
    if (!monthIncluded(rows, mode)) continue;
    samples.push(sumMonth(rows, { mode }).total);
  }
  if (samples.length === 0) return null;
  return {
    months: samples.length,
    window,
    typical: roundMoney(samples.reduce((sum, sample) => sum + sample, 0) / samples.length),
  };
}

/**
 * Compare a month with all of last month, the same month last year, and the
 * 6- and 12-month averages. `typical` leaves one-offs out of every side.
 * `all` keeps them on every side. An open month still stops at today on its
 * own side. The earlier months are complete.
 */
export function compareTypicalMonth(
  source: ChargeSource,
  month: string,
  today: string,
  mode: "all" | "typical" = "typical"
): TypicalComparison {
  const index = sourceIndex(source);
  const throughDay = partialCutoff(month, today);
  const currentRows = monthRows(index, month);
  const currentTypical = sumMonth(currentRows, { throughDay, mode: "typical" }).total;
  const currentTotal = sumMonth(currentRows, { throughDay, mode: "all" }).total;
  const current = mode === "typical" ? currentTypical : currentTotal;
  const previous = fullMonthBaseline(index, shiftMonth(month, -1), mode);
  const yearAgo = fullMonthBaseline(index, shiftMonth(month, -12), mode);
  const average6 = trailingAverage(index, month, 6, mode);
  const average12 = trailingAverage(index, month, 12, mode);

  return {
    partial: throughDay != null,
    throughDay,
    currentTypical,
    currentTotal,
    previous,
    yearAgo,
    average6,
    average12,
    deltaVsPrevious: spendDelta(current, previous.typical),
    deltaVsYearAgo: spendDelta(current, yearAgo.typical),
    deltaVsAverage6: spendDelta(current, average6 ? average6.typical : null),
    deltaVsAverage12: spendDelta(current, average12 ? average12.typical : null),
  };
}

export interface CategoryAverageResult {
  value: number | null;
  /** 6 when the recent window had this category, 12 when that window was empty. */
  span: 6 | 12 | null;
}

/**
 * Typical average for one category. Uses the previous 6 months that had
 * ordinary spending. When those months have none of this category, uses the
 * previous 12. A month of only one-offs is skipped. A month that had other
 * spending but nothing in this category counts as zero.
 */
export function categoryAverage(
  source: ChargeSource,
  month: string,
  categoryId: string,
  mode: "all" | "typical" = "typical"
): number | null {
  return categoryAverageResult(source, month, categoryId, mode).value;
}

export function categoryAverageResult(
  source: ChargeSource,
  month: string,
  categoryId: string,
  mode: "all" | "typical" = "typical"
): CategoryAverageResult {
  return categoryAverageFrom(sourceIndex(source), month, categoryId, mode);
}

function categorySamples(
  index: ChargeIndex,
  month: string,
  categoryId: string,
  from: number,
  to: number,
  mode: "all" | "typical"
): number[] {
  const samples: number[] = [];
  for (let i = from; i <= to; i++) {
    const rows = monthRows(index, shiftMonth(month, -i));
    if (!monthIncluded(rows, mode)) continue;
    samples.push(sumMonth(rows, { mode, categoryId }).total);
  }
  return samples;
}

function meanSample(samples: number[]): number | null {
  if (samples.length === 0 || samples.every((sample) => sample === 0)) return null;
  return roundMoney(samples.reduce((sum, sample) => sum + sample, 0) / samples.length);
}

function categoryAverageFrom(
  index: ChargeIndex,
  month: string,
  categoryId: string,
  mode: "all" | "typical" = "typical"
): CategoryAverageResult {
  const recent = categorySamples(
    index,
    month,
    categoryId,
    1,
    CATEGORY_AVERAGE_MONTHS,
    mode
  );
  const recentMean = meanSample(recent);
  if (recentMean != null) return { value: recentMean, span: 6 };
  const extended = recent.concat(
    categorySamples(
      index,
      month,
      categoryId,
      CATEGORY_AVERAGE_MONTHS + 1,
      CATEGORY_AVERAGE_MONTHS_MAX,
      mode
    )
  );
  const extendedMean = meanSample(extended);
  if (extendedMean != null) return { value: extendedMean, span: 12 };
  return { value: null, span: null };
}

/** True when this category had a counted charge in the previous 12 months. */
function categoryUsedBefore(
  index: ChargeIndex,
  month: string,
  categoryId: string
): boolean {
  for (let i = 1; i <= CATEGORY_AVERAGE_MONTHS_MAX; i++) {
    const rows = monthRows(index, shiftMonth(month, -i));
    for (const charge of rows) {
      if (charge.categoryId === categoryId && charge.amount !== 0) return true;
    }
  }
  return false;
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
  /** Amount shown for this month. Follows the one-off toggle, and so does the delta. */
  amount: number;
  /** Last month on the same side of the one-off toggle. */
  previousTypical: number;
  /** Average the gauge mark represents. Six months, or twelve when those six have none of this category. */
  average: number | null;
  averageSpan: 6 | 12 | null;
  /** Width of the gauge fill, 0–100. The average mark stays at {@link GAUGE_MARK}. */
  fill: number;
  delta: SpendDelta;
}

export function categoryDeltas(
  source: ChargeSource,
  month: string,
  today: string,
  hideOneOffs: boolean
): CategoryDelta[] {
  const index = sourceIndex(source);
  const throughDay = partialCutoff(month, today);
  const currentRows = monthRows(index, month);
  const previousRows = monthRows(index, shiftMonth(month, -1));
  const hasPrevious = monthHasCharges(previousRows);
  const mode = hideOneOffs ? "typical" : "all";
  const ids = new Set<string>();
  for (const charge of currentRows) {
    if (throughDay != null && Number(charge.date.slice(8, 10)) > throughDay) continue;
    if (charge.amount === 0) continue;
    if (hideOneOffs && charge.oneOff) continue;
    ids.add(charge.categoryId);
  }
  const rows: CategoryDelta[] = [];
  for (const categoryId of ids) {
    const sample = currentRows.find((charge) => charge.categoryId === categoryId);
    const amount = sumMonth(currentRows, { throughDay, mode, categoryId }).total;
    const previousTypical = hasPrevious
      ? sumMonth(previousRows, { mode, categoryId }).total
      : 0;
    const averageResult = categoryAverageFrom(index, month, categoryId, mode);
    let delta = spendDelta(amount, hasPrevious ? previousTypical : null);
    if (
      delta.label === "new" &&
      categoryUsedBefore(index, month, categoryId)
    ) {
      delta = {
        label: formatDeltaDollars(amount),
        tone: "up",
        amount: roundMoney(amount),
        pct: null,
      };
    }
    rows.push({
      categoryId,
      name: sample?.categoryName ?? "Uncategorized",
      amount,
      previousTypical,
      average: averageResult.value,
      averageSpan: averageResult.span,
      fill: gaugeFillPercent(amount, averageResult.value),
      delta,
    });
  }
  rows.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  return rows;
}
