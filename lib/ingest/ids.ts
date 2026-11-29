import { createHash } from "crypto";

/** Deterministic Firestore id so a re-post overwrites the same document. */
export function ingestDocId(source: string, externalId: string): string {
  return createHash("sha256").update(`${source}\0${externalId}`).digest("hex");
}

/**
 * Same identity the CSV importer uses: sha256(date | abs(amount) | lower(description)).
 * Source file name is not part of the hash.
 */
export function dedupeHashSync(parts: {
  date: string;
  amount: number;
  description: string;
}): string {
  const base = [
    parts.date,
    Math.round(Math.abs(parts.amount) * 100) / 100,
    parts.description.trim().toLowerCase(),
  ].join("|");
  return createHash("sha256").update(base).digest("hex");
}
