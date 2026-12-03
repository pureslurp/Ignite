import { NextRequest, NextResponse } from "next/server";
import { createCategory } from "@/lib/ingest/catalog";
import {
  adminConfigResponse,
  flagFromSearch,
  guardIngestRequest,
  ingestErrorResponse,
  readJsonBody,
} from "@/lib/ingest/http";
import { createCategorySchema, parseWith } from "@/lib/ingest/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const guard = guardIngestRequest(req.headers.get("authorization"), "categories");
  if (!guard.ok) return guard.response;
  const json = await readJsonBody(req);
  if (!json.ok) {
    return NextResponse.json({ error: json.error }, { status: json.status });
  }
  const parsed = parseWith(createCategorySchema, json.value);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const blocked = adminConfigResponse();
  if (blocked) return blocked;
  const dryRun =
    parsed.value.dryRun === true ||
    flagFromSearch(req.nextUrl.searchParams.get("dryRun"));
  try {
    const result = await createCategory(
      guard.uid,
      { ...parsed.value, dryRun },
      { source: "rest" }
    );
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    return ingestErrorResponse("ingest category create failed", err);
  }
}
