import type { LedgerCharge } from "@/lib/analytics/charges";
import { chargeFromTransaction, normalizeMerchant } from "@/lib/analytics/charges";
import { roundMoney } from "@/lib/analytics/format";
import {
  inMonthWindow,
  isYearMonth,
  detroitToday,
  monthsInRange,
  partialCutoff,
} from "@/lib/analytics/months";
import type { Category, Transaction } from "@/types";

export interface CategoryRollup {
  total: number;
  typical: number;
}

export interface MonthRollup {
  total: number;
  typical: number;
  oneOff: number;
  count: number;
  partial: boolean;
  throughDay: number | null;
  byCategory: Record<string, CategoryRollup>;
}

export interface MerchantRollup {
  merchant: string;
  category: string;
  count: number;
  total: number;
  typical: number;
  byMonth: Record<string, { total: number; typical: number }>;
}

export interface IngestSummary {
  from: string;
  to: string;
  total: number;
  typical: number;
  oneOff: number;
  byMonth: Record<string, MonthRollup>;
  merchants: MerchantRollup[];
}

const MERCHANT_CAP = 200;

function addCategory(
  bucket: Record<string, CategoryRollup>,
  name: string,
  amount: number,
  oneOff: boolean
) {
  const current = bucket[name] ?? { total: 0, typical: 0 };
  current.total = roundMoney(current.total + amount);
  if (!oneOff) current.typical = roundMoney(current.typical + amount);
  bucket[name] = current;
}

/**
 * Multi-month rollup for GET /api/ingest/summary. Typical spending drops
 * rows whose oneOff flag is set. The amount never implies the flag.
 */
export function buildIngestSummary(
  charges: LedgerCharge[],
  range: { from: string; to: string },
  today = detroitToday()
): IngestSummary {
  const months = monthsInRange(range.from, range.to);
  const byMonth: Record<string, MonthRollup> = {};
  for (const month of months) {
    const throughDay = partialCutoff(month, today);
    byMonth[month] = {
      total: 0,
      typical: 0,
      oneOff: 0,
      count: 0,
      partial: throughDay != null,
      throughDay,
      byCategory: {},
    };
  }

  const merchants = new Map<
    string,
    {
      merchant: string;
      category: string;
      count: number;
      total: number;
      typical: number;
      byMonth: Record<string, { total: number; typical: number }>;
    }
  >();

  for (const charge of charges) {
    const month = charge.date.slice(0, 7);
    const bucket = byMonth[month];
    if (!bucket || charge.amount === 0) continue;
    if (!inMonthWindow(charge.date, month, bucket.throughDay)) continue;
    bucket.total = roundMoney(bucket.total + charge.amount);
    bucket.count += 1;
    if (charge.oneOff) {
      bucket.oneOff = roundMoney(bucket.oneOff + charge.amount);
    } else {
      bucket.typical = roundMoney(bucket.typical + charge.amount);
    }
    addCategory(bucket.byCategory, charge.categoryName, charge.amount, charge.oneOff);

    const key = normalizeMerchant(charge.merchant) || "unknown";
    const merchant = merchants.get(key) ?? {
      merchant: charge.merchant || "Unknown",
      category: charge.categoryName,
      count: 0,
      total: 0,
      typical: 0,
      byMonth: {},
    };
    merchant.count += 1;
    merchant.total = roundMoney(merchant.total + charge.amount);
    const monthCell = merchant.byMonth[month] ?? { total: 0, typical: 0 };
    monthCell.total = roundMoney(monthCell.total + charge.amount);
    if (!charge.oneOff) {
      merchant.typical = roundMoney(merchant.typical + charge.amount);
      monthCell.typical = roundMoney(monthCell.typical + charge.amount);
    }
    merchant.byMonth[month] = monthCell;
    if (charge.amount > 0 && merchant.category !== charge.categoryName) {
      // Keep the category that contributed the most by leaving the first
      // unless this charge is larger than everything seen so far.
      if (charge.amount > merchant.total - charge.amount) {
        merchant.category = charge.categoryName;
      }
    }
    merchants.set(key, merchant);
  }

  let total = 0;
  let typical = 0;
  for (const month of Object.values(byMonth)) {
    total = roundMoney(total + month.total);
    typical = roundMoney(typical + month.typical);
  }

  return {
    from: range.from,
    to: range.to,
    total,
    typical,
    oneOff: roundMoney(total - typical),
    byMonth,
    merchants: [...merchants.values()]
      .sort((a, b) => b.total - a.total || a.merchant.localeCompare(b.merchant))
      .slice(0, MERCHANT_CAP),
  };
}

export function summaryFromTransactions(
  transactions: Transaction[],
  categories: Category[],
  range: { from: string; to: string },
  today?: string
): IngestSummary {
  const charges = transactions.map((transaction) =>
    chargeFromTransaction(transaction, categories)
  );
  return buildIngestSummary(charges, range, today);
}

export function isSummaryRange(from: string, to: string): boolean {
  if (!isYearMonth(from) || !isYearMonth(to) || from > to) return false;
  return monthsInRange(from, to).length <= 120;
}
