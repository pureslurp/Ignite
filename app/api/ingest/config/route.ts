import { NextRequest, NextResponse } from "next/server";
import { isAdminConfigured } from "@/lib/firebase/admin";
import {
  allowIngestRequest,
  authorizeIngest,
  readIngestEnv,
} from "@/lib/ingest/auth";
import { readIngestConfig } from "@/lib/ingest/catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Live categories, issuer mappings, and import rules for the finance bot. */
export async function GET(req: NextRequest) {
  const auth = authorizeIngest(
    req.headers.get("authorization"),
    readIngestEnv()
  );
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  if (!allowIngestRequest(`${auth.uid}:config`)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  if (!isAdminConfigured()) {
    return NextResponse.json({ error: "Server not configured" }, { status: 503 });
  }

  try {
    const result = await readIngestConfig(auth.uid);
    return NextResponse.json(result);
  } catch (err) {
    console.error(
      "ingest config failed",
      err instanceof Error ? err.message : "unknown error"
    );
    return NextResponse.json({ error: "Config failed" }, { status: 500 });
  }
}
