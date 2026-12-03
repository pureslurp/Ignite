import { NextRequest, NextResponse } from "next/server";
import { updateCategory } from "@/lib/ingest/catalog";
import {
  adminConfigResponse,
  flagFromSearch,
  guardIngestRequest,
  ingestErrorResponse,
  readJsonBody,
} from "@/lib/ingest/http";
import { parseDocId } from "@/lib/ingest/mutations";
import { parseWith, updateCategorySchema } from "@/lib/ingest/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const guard = guardIngestRequest(req.headers.get("authorization"), "categories");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const parsedId = parseDocId(id);
  if (!parsedId.ok) {
    return NextResponse.json({ error: parsedId.error }, { status: 400 });
  }
  const json = await readJsonBody(req);
  if (!json.ok) {
    return NextResponse.json({ error: json.error }, { status: json.status });
  }
  const parsed = parseWith(updateCategorySchema, json.value);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const blocked = adminConfigResponse();
  if (blocked) return blocked;
  const dryRun =
    parsed.value.dryRun === true ||
    flagFromSearch(req.nextUrl.searchParams.get("dryRun"));
  try {
    const result = await updateCategory(
      guard.uid,
      parsedId.id,
      { ...parsed.value, dryRun },
      { source: "rest" }
    );
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    return ingestErrorResponse("ingest category update failed", err);
  }
}
