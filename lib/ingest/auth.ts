import { createHash, timingSafeEqual } from "crypto";

/** Compare bearer tokens without leaking length or prefix via timing. */
export function tokenMatches(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export interface IngestEnv {
  token: string | null;
  uid: string | null;
}

export function readIngestEnv(env: NodeJS.ProcessEnv = process.env): IngestEnv {
  return {
    token: env.INGEST_TOKEN?.trim() || null,
    uid: env.INGEST_UID?.trim() || null,
  };
}

export function authorizeIngest(
  authorizationHeader: string | null,
  env: IngestEnv
):
  | { ok: true; uid: string }
  | { ok: false; status: 401 | 503; error: string } {
  if (!env.token || !env.uid) {
    return { ok: false, status: 503, error: "Ingest is not configured" };
  }
  const match = authorizationHeader?.match(/^Bearer\s+(\S+)\s*$/i);
  const provided = match?.[1] ?? "";
  if (!tokenMatches(provided, env.token)) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  return { ok: true, uid: env.uid };
}

const hits = new Map<string, number[]>();

/** Light in-memory limit. Serverless isolates don't share it; that's enough here. */
export function allowIngestRequest(
  key: string,
  now = Date.now(),
  limit = 30,
  windowMs = 60_000
): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

export function resetIngestRateLimit(): void {
  hits.clear();
}
