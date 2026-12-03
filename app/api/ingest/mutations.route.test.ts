import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { resetIngestRateLimit } from "@/lib/ingest/auth";
import { INGEST_MAX_BYTES } from "@/lib/ingest/plan";
import { POST as postCategory } from "@/app/api/ingest/categories/route";
import { PATCH as patchCategory } from "@/app/api/ingest/categories/[id]/route";
import { POST as postRule } from "@/app/api/ingest/rules/route";
import { DELETE as deleteRule } from "@/app/api/ingest/rules/[id]/route";
import { PATCH as patchTx, DELETE as deleteTx } from "@/app/api/ingest/transactions/[id]/route";

const envKeys = ["INGEST_TOKEN", "INGEST_UID"] as const;

afterEach(() => {
  for (const key of envKeys) delete process.env[key];
  resetIngestRateLimit();
});

function call(
  run: (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => Promise<Response>,
  url: string,
  method: string,
  body?: string
) {
  return run(
    new NextRequest(url, {
      method,
      headers: body
        ? { "content-type": "application/json", authorization: "Bearer test-token" }
        : undefined,
      body,
    }),
    { params: Promise.resolve({ id: "row-1" }) }
  );
}

describe("ingest mutation routes", () => {
  it("returns 503 when ingest env is unset", async () => {
    const res = await postCategory(
      new NextRequest("http://localhost/api/ingest/categories", {
        method: "POST",
        body: "{}",
      })
    );
    expect(res.status).toBe(503);
    const rule = await deleteRule(
      new NextRequest("http://localhost/api/ingest/rules/rule-1", { method: "DELETE" }),
      { params: Promise.resolve({ id: "rule-1" }) }
    );
    expect(rule.status).toBe(503);
  });

  it("returns 401 for a missing or wrong bearer token", async () => {
    process.env.INGEST_TOKEN = "test-token";
    process.env.INGEST_UID = "test-uid";
    const missing = await postRule(
      new NextRequest("http://localhost/api/ingest/rules", {
        method: "POST",
        body: "{}",
      })
    );
    expect(missing.status).toBe(401);
    const wrong = await patchTx(
      new NextRequest("http://localhost/api/ingest/transactions/abc", {
        method: "PATCH",
        headers: { authorization: "Bearer wrong-token", "content-type": "application/json" },
        body: "{}",
      }),
      { params: Promise.resolve({ id: "abc" }) }
    );
    expect(wrong.status).toBe(401);
    const text = await wrong.text();
    expect(text).not.toContain("wrong-token");
    expect(text).not.toContain("test-token");
  });

  it("returns 400 for an invalid body and 413 when the body is over the limit", async () => {
    process.env.INGEST_TOKEN = "test-token";
    process.env.INGEST_UID = "test-uid";
    const bad = await call(
      patchCategory,
      "http://localhost/api/ingest/categories/cat",
      "PATCH",
      '{"name":""}'
    );
    expect(bad.status).toBe(400);

    const huge = await postCategory(
      new NextRequest("http://localhost/api/ingest/categories", {
        method: "POST",
        headers: { authorization: "Bearer test-token", "content-type": "application/json" },
        body: `{"name":"${"x".repeat(INGEST_MAX_BYTES)}"}`,
      })
    );
    expect(huge.status).toBe(413);

    const del = await deleteTx(
      new NextRequest("http://localhost/api/ingest/transactions/abc?dryRun=true", {
        method: "DELETE",
        headers: { authorization: "Bearer test-token" },
      }),
      { params: Promise.resolve({ id: "abc" }) }
    );
    expect(del.status).toBe(503);
  });
});
