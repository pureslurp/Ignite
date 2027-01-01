import type { LedgerCharge } from "@/lib/analytics/charges";
import {
  categoryAverageResult,
  indexCharges,
  spendDelta,
  sumCharges,
  type SpendDelta,
} from "@/lib/analytics/compare";
import {
  isYearMonth,
  monthsInRange,
  parseYearMonth,
  partialCutoff,
  shiftMonth,
} from "@/lib/analytics/months";

/** Bars on the Transactions category chart. */
export const CATEGORY_TREND_MONTHS = 6;

export interface CategoryTrendMonth {
  month: string;
  amount: number;
  partial: boolean;
  throughDay: number | null;
  selected: boolean;
}

export interface CategoryMonthTrend {
  categoryId: string;
  month: string;
  months: CategoryTrendMonth[];
  current: number;
  previousMonth: string;
  /** Full previous month. Null when that month has no counted charges. */
  previous: number | null;
  average: number | null;
  averageSpan: 6 | 12 | null;
  deltaVsPrevious: SpendDelta;
  deltaVsAverage: SpendDelta;
  partial: boolean;
  throughDay: number | null;
}

/**
 * A Transactions date filter is a single month when it covers that month's
 * first and last civil day. Overview's category click lands on that range.
 */
export function fullMonthFromDateRange(
  from: string,
  to: string
): string | null {
  if (!from || !to) return null;
  const month = from.slice(0, 7);
  if (!isYearMonth(month)) return null;
  const bounds = parseYearMonth(month);
  if (!bounds) return null;
  if (from === bounds.start && to === bounds.end) return month;
  return null;
}

function monthHasCountedCharges(rows: LedgerCharge[]): boolean {
  return rows.some((charge) => charge.amount !== 0);
}

/**
 * Six months of one category, ending at `month`. Amounts follow Overview:
 * excluded and pending rows are already zero, splits are already netted,
 * one-offs drop out in typical mode, and an open month stops at today.
 * Earlier months in the window stay complete. The previous-month and
 * recent-average comparisons match the Overview category row.
 */
export function categoryMonthTrend(
  charges: LedgerCharge[],
  categoryId: string,
  month: string,
  today: string,
  hideOneOffs: boolean
): CategoryMonthTrend {
  const mode = hideOneOffs ? "typical" : "all";
  const index = indexCharges(charges);
  const start = shiftMonth(month, 1 - CATEGORY_TREND_MONTHS);
  const window = monthsInRange(start, month);
  const months: CategoryTrendMonth[] = window.map((entry) => {
    const throughDay = partialCutoff(entry, today);
    const rows = index.byMonth.get(entry) ?? [];
    return {
      month: entry,
      amount: sumCharges(rows, {
        month: entry,
        throughDay,
        mode,
        categoryId,
      }).total,
      partial: throughDay != null,
      throughDay,
      selected: entry === month,
    };
  });

  const selected = months.find((entry) => entry.selected);
  const throughDay = selected?.throughDay ?? partialCutoff(month, today);
  const current = selected?.amount ?? 0;
  const previousMonth = shiftMonth(month, -1);
  const previousRows = index.byMonth.get(previousMonth) ?? [];
  const hasPrevious = monthHasCountedCharges(previousRows);
  const previous = hasPrevious
    ? sumCharges(previousRows, {
        month: previousMonth,
        mode,
        categoryId,
      }).total
    : null;
  const averageResult = categoryAverageResult(index, month, categoryId, mode);

  return {
    categoryId,
    month,
    months,
    current,
    previousMonth,
    previous,
    average: averageResult.value,
    averageSpan: averageResult.span,
    deltaVsPrevious: spendDelta(current, previous),
    deltaVsAverage: spendDelta(current, averageResult.value),
    partial: throughDay != null,
    throughDay,
  };
}
