import type { LedgerCharge } from "@/lib/analytics/charges";
import { roundMoney, formatDeltaDollars } from "@/lib/analytics/format";
import {
  inMonthWindow,
  monthParts,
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
  typical: number;
}

export interface TypicalComparison {
  partial: boolean;
  throughDay: number | null;
  currentTypical: number;
  currentTotal: number;
  previous: MonthBaseline | null;
  /** Up to the three prior calendar months that actually have charges. */
  average: {
    months: string[];
    typical: number;
  } | null;
  deltaVsPrevious: SpendDelta;
  deltaVsAverage: SpendDelta;
}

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

/**
 * Compare a month's typical spending with the previous month and with the
 * average of up to three prior months. An open month uses the same
 * day-of-month cutoff on every side, so a partial November is not scored
 * against a full October.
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

  const previousMonth = shiftMonth(month, -1);
  const previous = monthHasCharges(charges, previousMonth)
    ? {
        month: previousMonth,
        typical: sumCharges(charges, {
          month: previousMonth,
          throughDay,
          mode: "typical",
        }).total,
      }
    : null;

  const averageMonths: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const candidate = shiftMonth(month, -i);
    if (monthHasTypical(charges, candidate)) averageMonths.push(candidate);
  }
  const average =
    averageMonths.length > 0
      ? {
          months: averageMonths,
          typical: roundMoney(
            averageMonths.reduce(
              (sum, candidate) =>
                sum +
                sumCharges(charges, {
                  month: candidate,
                  throughDay,
                  mode: "typical",
                }).total,
              0
            ) / averageMonths.length
          ),
        }
      : null;

  return {
    partial: throughDay != null,
    throughDay,
    currentTypical,
    currentTotal,
    previous,
    average,
    deltaVsPrevious: spendDelta(currentTypical, previous ? previous.typical : null),
    deltaVsAverage: spendDelta(currentTypical, average ? average.typical : null),
  };
}

export function averageLabel(
  months: string[],
  throughDay: number | null = null
): string {
  if (months.length === 0) return "Typical average";
  const ordered = [...months].sort();
  const first = monthParts(ordered[0]!);
  const last = monthParts(ordered[ordered.length - 1]!);
  const span =
    ordered.length === 1 ? first.short : `${first.short}–${last.short}`;
  if (throughDay != null) return `Typical ${span}, days 1–${throughDay}`;
  if (ordered.length === 1) return `Typical ${first.name}`;
  return `Typical avg. of ${span}`;
}

/** The average card repeats "vs previous" when that is its only month. */
export function averageRepeatsPrevious(comparison: TypicalComparison): boolean {
  if (!comparison.average || !comparison.previous) return false;
  return (
    comparison.average.months.length === 1 &&
    comparison.average.months[0] === comparison.previous.month
  );
}

export interface CategoryDelta {
  categoryId: string;
  name: string;
  /** Amount shown for this month. Honors the one-off toggle. The delta does not. */
  amount: number;
  /** Prior month with one-offs removed and the same cutoff. */
  previousTypical: number;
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
          throughDay,
          mode: "typical",
          categoryId,
        }).total
      : 0;
    rows.push({
      categoryId,
      name: sample?.categoryName ?? "Uncategorized",
      amount,
      previousTypical,
      delta: spendDelta(
        currentTypical,
        hasPrevious ? previousTypical : null
      ),
    });
  }
  rows.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  return rows;
}
