import type { LedgerCharge } from "@/lib/analytics/charges";
import { normalizeMerchant } from "@/lib/analytics/charges";
import { roundMoney } from "@/lib/analytics/format";

export interface LikelyDuplicate {
  id: string;
  matchId: string;
  merchant: string;
  date: string;
  amount: number;
  note: string;
}

function dayNumber(iso: string): number {
  const [year, month, day] = iso.split("-").map(Number);
  return Math.floor(Date.UTC(year!, month! - 1, day!) / 86_400_000);
}

/**
 * Same merchant, same amount, a few days apart. Monthly bills are too far
 * apart to match. The excluded copy is the one to look at; if both counted,
 * the later one is the suspect.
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
      const suspect = left.excluded && !right.excluded ? left : right;
      const twin = suspect === left ? right : left;
      used.add(left.id);
      used.add(right.id);
      found.push({
        id: suspect.id,
        matchId: twin.id,
        merchant: suspect.merchant,
        date: suspect.date,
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
