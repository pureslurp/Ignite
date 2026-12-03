import { NextRequest, NextResponse } from "next/server";
import { isAdminConfigured } from "@/lib/firebase/admin";
import {
  allowIngestRequest,
  authorizeIngest,
  readIngestEnv,
} from "@/lib/ingest/auth";
import { applyIngest } from "@/lib/ingest/apply";
import { readLimitedBody } from "@/lib/ingest/http";
import { listIngestTransactions, parseIngestListParams } from "@/lib/ingest/list";
import { parseIngestRequest } from "@/lib/ingest/plan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
  const parsed = parseIngestListParams(req.nextUrl.searchParams);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  if (!isAdminConfigured()) {
    return NextResponse.json({ error: "Server not configured" }, { status: 503 });
  }
  try {
    const result = await listIngestTransactions(auth.uid, parsed.value);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json(result.value);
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
