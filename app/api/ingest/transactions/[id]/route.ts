import { NextRequest, NextResponse } from "next/server";
import {
  adminConfigResponse,
  flagFromSearch,
  guardIngestRequest,
  ingestErrorResponse,
  readJsonBody,
} from "@/lib/ingest/http";
import { deleteTransaction, updateTransaction } from "@/lib/ingest/mutations";
import {
  deleteMutationSchema,
  parseWith,
  updateTransactionSchema,
} from "@/lib/ingest/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const guard = guardIngestRequest(req.headers.get("authorization"), "transaction");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const json = await readJsonBody(req);
  if (!json.ok) {
    return NextResponse.json({ error: json.error }, { status: json.status });
  }
  const parsed = parseWith(updateTransactionSchema, json.value);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const blocked = adminConfigResponse();
  if (blocked) return blocked;
  const dryRun =
    parsed.value.dryRun === true ||
    flagFromSearch(req.nextUrl.searchParams.get("dryRun"));
  const force =
    parsed.value.force === true ||
    flagFromSearch(req.nextUrl.searchParams.get("force"));
  try {
    const result = await updateTransaction(
      guard.uid,
      id,
      { ...parsed.value, dryRun, force },
      { source: "rest" }
    );
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    return ingestErrorResponse("ingest transaction update failed", err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const guard = guardIngestRequest(req.headers.get("authorization"), "transaction");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const json = await readJsonBody(req);
  if (!json.ok) {
    return NextResponse.json({ error: json.error }, { status: json.status });
  }
  const parsed = parseWith(deleteMutationSchema, json.value);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const blocked = adminConfigResponse();
  if (blocked) return blocked;
  const dryRun =
    parsed.value.dryRun === true ||
    flagFromSearch(req.nextUrl.searchParams.get("dryRun"));
  const force =
    parsed.value.force === true ||
    flagFromSearch(req.nextUrl.searchParams.get("force"));
  try {
    const result = await deleteTransaction(
      guard.uid,
      id,
      { dryRun, force },
      { source: "rest" }
    );
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    return ingestErrorResponse("ingest transaction delete failed", err);
  }
}
