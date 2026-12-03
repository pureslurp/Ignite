import { NextRequest, NextResponse } from "next/server";
import { isAdminConfigured } from "@/lib/firebase/admin";
import { INGEST_MAX_BYTES } from "@/lib/ingest/plan";
import {
  allowIngestRequest,
  authorizeIngest,
  readIngestEnv,
} from "@/lib/ingest/auth";

export async function readLimitedBody(
  req: NextRequest
): Promise<{ ok: true; text: string } | { ok: false }> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > INGEST_MAX_BYTES) {
    return { ok: false };
  }
  const reader = req.body?.getReader();
  if (!reader) {
    const text = await req.text();
    if (Buffer.byteLength(text) > INGEST_MAX_BYTES) return { ok: false };
    return { ok: true, text };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > INGEST_MAX_BYTES) {
      await reader.cancel();
      return { ok: false };
    }
    chunks.push(value);
  }
  return { ok: true, text: new TextDecoder().decode(Buffer.concat(chunks)) };
}

export async function readJsonBody(
  req: NextRequest
): Promise<
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 413; error: string }
> {
  const limited = await readLimitedBody(req);
  if (!limited.ok) {
    return { ok: false, status: 413, error: "Payload too large" };
  }
  if (!limited.text.trim()) {
    return { ok: true, value: {} };
  }
  try {
    return { ok: true, value: JSON.parse(limited.text) as unknown };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON" };
  }
}

export function guardIngestRequest(
  authorizationHeader: string | null,
  rateSuffix: string,
  limit = 30
):
  | { ok: true; uid: string }
  | { ok: false; response: NextResponse } {
  const auth = authorizeIngest(authorizationHeader, readIngestEnv());
  if (!auth.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: auth.error }, { status: auth.status }),
    };
  }
  const key = rateSuffix ? `${auth.uid}:${rateSuffix}` : auth.uid;
  if (!allowIngestRequest(key, Date.now(), limit)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Too many requests" }, { status: 429 }),
    };
  }
  return { ok: true, uid: auth.uid };
}

export function adminConfigResponse(): NextResponse | null {
  if (isAdminConfigured()) return null;
  return NextResponse.json({ error: "Server not configured" }, { status: 503 });
}

export function ingestErrorResponse(message: string, err: unknown): NextResponse {
  console.error(message, err instanceof Error ? err.message : "unknown error");
  return NextResponse.json({ error: "Ingest failed" }, { status: 500 });
}

export function flagFromSearch(value: string | null): boolean {
  return value === "true";
}
