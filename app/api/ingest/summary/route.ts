import { NextRequest, NextResponse } from "next/server";
import { isAdminConfigured } from "@/lib/firebase/admin";
import { resolveSummaryToday } from "@/lib/analytics/months";
import { isSummaryRange } from "@/lib/analytics/summary";
import {
  allowIngestRequest,
  authorizeIngest,
  readIngestEnv,
} from "@/lib/ingest/auth";
import { readIngestSummary } from "@/lib/ingest/apply";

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
  if (!allowIngestRequest(`${auth.uid}:summary`)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  const from = req.nextUrl.searchParams.get("from") ?? "";
  const to = req.nextUrl.searchParams.get("to") ?? "";
  if (!isSummaryRange(from, to)) {
    return NextResponse.json(
      { error: "from and to must be YYYY-MM, with from <= to and at most 120 months" },
      { status: 400 }
    );
  }
  const today = resolveSummaryToday(req.nextUrl.searchParams.get("today"));
  if (!today.ok) {
    return NextResponse.json({ error: today.error }, { status: 400 });
  }
  if (!isAdminConfigured()) {
    return NextResponse.json({ error: "Server not configured" }, { status: 503 });
  }
  try {
    const result = await readIngestSummary(auth.uid, from, to, today.today);
    return NextResponse.json(result);
  } catch (err) {
    console.error(
      "ingest summary failed",
      err instanceof Error ? err.message : "unknown error"
    );
    return NextResponse.json({ error: "Ingest failed" }, { status: 500 });
  }
}
