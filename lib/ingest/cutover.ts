import type { Transaction } from "@/types";

const STOP = new Set([
  "payment",
  "purchase",
  "pos",
  "debit",
  "credit",
  "sale",
  "the",
  "and",
  "for",
  "from",
  "to",
  "com",
  "www",
]);

function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

/** Loose description match for the one-time CSV → Plaid overlap. */
export function descriptionsSimilar(a: string, b: string): boolean {
  const left = new Set(tokens(a));
  const right = new Set(tokens(b));
  if (!left.size || !right.size) return false;
  let inter = 0;
  for (const w of left) if (right.has(w)) inter++;
  if (inter === 0) return false;
  const smaller = Math.min(left.size, right.size);
  if (smaller === 1 && inter === 1) return true;
  const union = left.size + right.size - inter;
  return inter / union >= 0.5;
}

/** Four-digit card masks. Years and longer digit runs (dates like 20261002) are ignored. */
function cardMasks(s: string): string[] {
  const out: string[] = [];
  for (const match of s.matchAll(/(?:^|\D)(\d{4})(?=\D|$)/g)) {
    const digits = match[1]!;
    if (/^(19|20)\d{2}$/.test(digits)) continue;
    out.push(digits);
  }
  return out;
}

function institutionKey(s: string): string | null {
  const compact = s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (compact.includes("capitalone") || compact.includes("capone")) return "capitalone";
  if (compact.includes("applecard") || compact.includes("apple")) return "apple";
  if (compact.includes("chase")) return "chase";
  return null;
}

/**
 * Same account for cutover. Last-4 must agree when both sides have one.
 * `CapOne_2026-10-02_transaction_download.csv` has no last-4, so it matches
 * `Capital One 4436` / `CapitalOne4436` by institution alias.
 */
export function accountsCompatible(incoming: string, existing: string): boolean {
  const incomingMasks = cardMasks(incoming);
  const existingMasks = cardMasks(existing);
  if (incomingMasks.length > 0 && existingMasks.length > 0) {
    return incomingMasks.some((m) => existingMasks.includes(m));
  }
  if (
    incomingMasks.some((m) => existing.includes(m)) ||
    existingMasks.some((m) => incoming.includes(m))
  ) {
    return true;
  }
  const left = institutionKey(incoming);
  const right = institutionKey(existing);
  return left != null && left === right;
}

/** Stricter than `descriptionsSimilar`: same merchant text, not a shared first token. */
export function descriptionsVerySimilar(a: string, b: string): boolean {
  const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const left = compact(a);
  const right = compact(b);
  if (left.length < 4 || right.length < 4) return false;
  if (left === right) return true;
  const shorter = left.length < right.length ? left : right;
  const longer = left.length < right.length ? right : left;
  return longer.startsWith(shorter) && shorter.length / longer.length >= 0.8;
}

export function daysApart(a: string, b: string): number {
  const da = isoUtc(a);
  const db = isoUtc(b);
  if (da == null || db == null) return Number.POSITIVE_INFINITY;
  return Math.abs(da - db) / 86_400_000;
}

export function shiftIsoDate(iso: string, days: number): string {
  const utc = isoUtc(iso);
  if (utc == null) return iso;
  return new Date(utc + days * 86_400_000).toISOString().slice(0, 10);
}

function isoUtc(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/**
 * Match a Plaid row to a CSV import from the overlap window.
 * Exact dedupe hash always wins. Loose matching (3 days, amount, account,
 * similar description) runs only when `looseBefore` is set, and only for
 * legacy rows dated before that day. Ambiguous matches are skipped.
 */
export function findCutoverMatch(args: {
  dedupeHash: string;
  date: string;
  amount: number;
  description: string;
  account: string;
  /** Exclusive upper bound. Omit to disable loose matching. */
  looseBefore?: string;
  candidates: Transaction[];
}): Transaction | undefined {
  const open = args.candidates.filter((c) => !c.externalId);
  const exact = open.filter((c) => c.dedupeHash && c.dedupeHash === args.dedupeHash);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return undefined;
  if (!args.looseBefore) return undefined;

  const loose = open.filter((c) => {
    if (!(c.date < args.looseBefore!)) return false;
    if (Math.abs(Math.abs(c.amount) - Math.abs(args.amount)) > 0.009) return false;
    const days = daysApart(c.date, args.date);
    if (days > 3) return false;
    const existingAccount = c.accountLabel || c.account || c.originalCsvName || "";
    const accountOk = accountsCompatible(args.account, existingAccount);
    if (accountOk && descriptionsSimilar(args.description, c.description)) return true;
    // Same day and nearly the same text. Still require a compatible account,
    // unless the legacy label has no last-4 and no known institution
    // (mystery-export.csv). A Chase 1057 row must not adopt onto Chase 5515,
    // and a Capital One file must not adopt onto Chase.
    const unlabeled =
      cardMasks(existingAccount).length === 0 &&
      institutionKey(existingAccount) == null;
    return (
      days === 0 &&
      descriptionsVerySimilar(args.description, c.description) &&
      (accountOk || unlabeled)
    );
  });
  return loose.length === 1 ? loose[0] : undefined;
}
