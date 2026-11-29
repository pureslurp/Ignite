import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { INGEST_MAX_BYTES } from "@/lib/ingest/plan";
import { POST } from "@/app/api/ingest/transactions/route";

const envKeys = ["INGEST_TOKEN", "INGEST_UID"] as const;

afterEach(() => {
  for (const key of envKeys) delete process.env[key];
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

  it("returns 413 when the body is over the limit", async () => {
    process.env.INGEST_TOKEN = "test-token";
    process.env.INGEST_UID = "test-uid";
    const body = `{"transactions":${"x".repeat(INGEST_MAX_BYTES)}}`;
    const res = await post(body, { authorization: "Bearer test-token" });
    expect(res.status).toBe(413);
  });
});
