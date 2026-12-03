import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { resetIngestRateLimit } from "@/lib/ingest/auth";
import { INGEST_MAX_BYTES } from "@/lib/ingest/plan";
import { GET, POST } from "@/app/api/ingest/transactions/route";

const envKeys = ["INGEST_TOKEN", "INGEST_UID"] as const;

afterEach(() => {
  for (const key of envKeys) delete process.env[key];
  resetIngestRateLimit();
});

function post(body: string, headers?: Record<string, string>) {
  return POST(
    new NextRequest("http://localhost/api/ingest/transactions", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
    })
  );
}

describe("POST /api/ingest/transactions", () => {
  it("returns 503 when ingest env is unset", async () => {
    const res = await post("{}");
    expect(res.status).toBe(503);
  });

  it("returns 401 without a bearer token", async () => {
    process.env.INGEST_TOKEN = "test-token";
    process.env.INGEST_UID = "test-uid";
    const res = await post("{}");
    expect(res.status).toBe(401);
  });

  it("returns 401 for the wrong token", async () => {
    process.env.INGEST_TOKEN = "test-token";
    process.env.INGEST_UID = "test-uid";
    const res = await post("{}", { authorization: "Bearer wrong-token" });
    expect(res.status).toBe(401);
  });

  it("returns 400 for a bad month and 401 without a token", async () => {
    const missing = await GET(
      new NextRequest("http://localhost/api/ingest/transactions?month=2026-11")
    );
    expect(missing.status).toBe(503);

    process.env.INGEST_TOKEN = "test-token";
    process.env.INGEST_UID = "test-uid";
    const unauth = await GET(
      new NextRequest("http://localhost/api/ingest/transactions?month=2026-11")
    );
    expect(unauth.status).toBe(401);

    const badMonth = await GET(
      new NextRequest(
        "http://localhost/api/ingest/transactions?month=2026-13",
        { headers: { authorization: "Bearer test-token" } }
      )
    );
    expect(badMonth.status).toBe(400);

    const missingRange = await GET(
      new NextRequest("http://localhost/api/ingest/transactions", {
        headers: { authorization: "Bearer test-token" },
      })
    );
    expect(missingRange.status).toBe(400);

    const halfRange = await GET(
      new NextRequest("http://localhost/api/ingest/transactions?from=2026-11-01", {
        headers: { authorization: "Bearer test-token" },
      })
    );
    expect(halfRange.status).toBe(400);
  });

  it("returns 413 when the body is over the limit", async () => {
    process.env.INGEST_TOKEN = "test-token";
    process.env.INGEST_UID = "test-uid";
    const body = `{"transactions":${"x".repeat(INGEST_MAX_BYTES)}}`;
    const res = await post(body, { authorization: "Bearer test-token" });
    expect(res.status).toBe(413);
  });
});
