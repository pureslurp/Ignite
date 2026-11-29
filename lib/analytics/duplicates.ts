import type { LedgerCharge } from "@/lib/analytics/charges";
import { normalizeMerchant } from "@/lib/analytics/charges";
import { roundMoney } from "@/lib/analytics/format";

export interface LikelyDuplicate {
  id: string;
  matchId: string;
  merchant: string;
  /** Date of the row that needs a look (the excluded or zero copy). */
  date: string;
  /** Date of the other row in the pair. */
  matchDate: string;
  amount: number;
  note: string;
}

function dayNumber(iso: string): number {
  const [year, month, day] = iso.split("-").map(Number);
  return Math.floor(Date.UTC(year!, month! - 1, day!) / 86_400_000);
}

function countsAsZero(charge: LedgerCharge): boolean {
  return charge.excluded || charge.amount === 0;
}

/**
 * Same merchant, same amount, a few days apart. Monthly bills are too far
 * apart to match. A pair is a likely duplicate only when one copy is already
 * excluded or counts as $0. Two counted purchases are left alone.
 */
export function findLikelyDuplicates(
  charges: LedgerCharge[],
  windowDays = 4
): LikelyDuplicate[] {
  const found: LikelyDuplicate[] = [];
  const used = new Set<string>();
  const sorted = [...charges].sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 0; i < sorted.length; i++) {
    const left = sorted[i]!;
    if (used.has(left.id)) continue;
    const merchant = normalizeMerchant(left.merchant);
    if (!merchant) continue;
    for (let j = i + 1; j < sorted.length; j++) {
      const right = sorted[j]!;
      if (used.has(right.id)) continue;
      if (normalizeMerchant(right.merchant) !== merchant) continue;
      const apart = dayNumber(right.date) - dayNumber(left.date);
      if (apart > windowDays) break;
      if (apart < 0) continue;
      const amount = roundMoney(Math.abs(left.rawAmount));
      if (Math.abs(amount - roundMoney(Math.abs(right.rawAmount))) > 0.009) {
        continue;
      }
      if (amount <= 0) continue;
      const leftQuiet = countsAsZero(left);
      const rightQuiet = countsAsZero(right);
      if (leftQuiet === rightQuiet) continue;
      const suspect = leftQuiet ? left : right;
      const twin = leftQuiet ? right : left;
      used.add(left.id);
      used.add(right.id);
      found.push({
        id: suspect.id,
        matchId: twin.id,
        merchant: suspect.merchant,
        date: suspect.date,
        matchDate: twin.date,
        amount,
        note:
          suspect.notes ||
          `Same amount as ${twin.merchant} on ${twin.date}. Likely a duplicate.`,
      });
      break;
    }
  }
  found.sort((a, b) => b.date.localeCompare(a.date));
  return found;
}
