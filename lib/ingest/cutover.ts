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

function last4s(s: string): string[] {
  return s.match(/\d{4}/g) ?? [];
}

export function accountsCompatible(incoming: string, existing: string): boolean {
  const incomingMasks = last4s(incoming);
  const existingMasks = last4s(existing);
  if (
    incomingMasks.length > 0 &&
    incomingMasks.some((m) => existingMasks.includes(m) || existing.includes(m))
  ) {
    return true;
  }
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const a = norm(incoming);
  const b = norm(existing);
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) {
    return true;
  }
  return false;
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
 * Exact dedupe hash wins. Otherwise one candidate within 3 days, same amount,
 * compatible account, and a similar description. Ambiguous matches are skipped.
 */
export function findCutoverMatch(args: {
  dedupeHash: string;
  date: string;
  amount: number;
  description: string;
  account: string;
  candidates: Transaction[];
}): Transaction | undefined {
  const open = args.candidates.filter((c) => !c.externalId);
  const exact = open.filter((c) => c.dedupeHash && c.dedupeHash === args.dedupeHash);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return undefined;

  const loose = open.filter((c) => {
    if (Math.abs(Math.abs(c.amount) - Math.abs(args.amount)) > 0.009) return false;
    if (daysApart(c.date, args.date) > 3) return false;
    const existingAccount = c.accountLabel || c.account || c.originalCsvName || "";
    if (!accountsCompatible(args.account, existingAccount)) return false;
    return descriptionsSimilar(args.description, c.description);
  });
  return loose.length === 1 ? loose[0] : undefined;
}
