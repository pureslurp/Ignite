import { NextRequest, NextResponse } from "next/server";
import { deleteRule, updateRule } from "@/lib/ingest/catalog";
import {
  adminConfigResponse,
  flagFromSearch,
  guardIngestRequest,
  ingestErrorResponse,
  readJsonBody,
} from "@/lib/ingest/http";
import { parseDocId } from "@/lib/ingest/mutations";
import { deleteMutationSchema, parseWith, updateRuleSchema } from "@/lib/ingest/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function readFlags(req: NextRequest) {
  const json = await readJsonBody(req);
  if (!json.ok) return json;
  const parsed = parseWith(deleteMutationSchema, json.value);
  if (!parsed.ok) return { ok: false as const, status: 400 as const, error: parsed.error };
  return {
    ok: true as const,
    dryRun:
      parsed.value.dryRun === true ||
      flagFromSearch(req.nextUrl.searchParams.get("dryRun")),
  };
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const guard = guardIngestRequest(req.headers.get("authorization"), "rules");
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
  const parsed = parseWith(updateRuleSchema, json.value);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const blocked = adminConfigResponse();
  if (blocked) return blocked;
  const dryRun =
    parsed.value.dryRun === true ||
    flagFromSearch(req.nextUrl.searchParams.get("dryRun"));
  try {
    const result = await updateRule(
      guard.uid,
      parsedId.id,
      { ...parsed.value, dryRun },
      { source: "rest" }
    );
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    return ingestErrorResponse("ingest rule update failed", err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const guard = guardIngestRequest(req.headers.get("authorization"), "rules");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const parsedId = parseDocId(id);
  if (!parsedId.ok) {
    return NextResponse.json({ error: parsedId.error }, { status: 400 });
  }
  const flags = await readFlags(req);
  if (!flags.ok) {
    return NextResponse.json({ error: flags.error }, { status: flags.status });
  }
  const blocked = adminConfigResponse();
  if (blocked) return blocked;
  try {
    const result = await deleteRule(guard.uid, parsedId.id, flags.dryRun, {
      source: "rest",
    });
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    return ingestErrorResponse("ingest rule delete failed", err);
  }
}
