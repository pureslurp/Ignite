import { NextRequest, NextResponse } from "next/server";
import { isAdminConfigured } from "@/lib/firebase/admin";
import {
  allowIngestRequest,
  authorizeIngest,
  readIngestEnv,
} from "@/lib/ingest/auth";
import { applyIngest, readIngestMonth } from "@/lib/ingest/apply";
import {
  INGEST_MAX_BYTES,
  parseIngestRequest,
  parseMonth,
} from "@/lib/ingest/plan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function readLimitedBody(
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

export async function GET(req: NextRequest) {
  const auth = authorizeIngest(
    req.headers.get("authorization"),
    readIngestEnv()
  );
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  if (!allowIngestRequest(`${auth.uid}:month`)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  const month = req.nextUrl.searchParams.get("month") ?? "";
  if (!parseMonth(month)) {
    return NextResponse.json(
      { error: "month must be YYYY-MM" },
      { status: 400 }
    );
  }
  if (!isAdminConfigured()) {
    return NextResponse.json({ error: "Server not configured" }, { status: 503 });
  }
  try {
    const result = await readIngestMonth(auth.uid, month);
    return NextResponse.json(result);
  } catch (err) {
    console.error(
      "ingest month read failed",
      err instanceof Error ? err.message : "unknown error"
    );
    return NextResponse.json({ error: "Ingest failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = authorizeIngest(
    req.headers.get("authorization"),
    readIngestEnv()
  );
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  if (!allowIngestRequest(auth.uid)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const limited = await readLimitedBody(req);
  if (!limited.ok) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  }

  let json: unknown;
  try {
    json = JSON.parse(limited.text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = parseIngestRequest(json);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }

  if (!isAdminConfigured()) {
    return NextResponse.json({ error: "Server not configured" }, { status: 503 });
  }

  try {
    const result = await applyIngest(auth.uid, parsed.value);
    return NextResponse.json(result);
  } catch (err) {
    console.error(
      "ingest failed",
      err instanceof Error ? err.message : "unknown error"
    );
    return NextResponse.json({ error: "Ingest failed" }, { status: 500 });
  }
}
