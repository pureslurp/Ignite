import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/ingest/summary/route";

const envKeys = ["INGEST_TOKEN", "INGEST_UID"] as const;

afterEach(() => {
  for (const key of envKeys) delete process.env[key];
});

describe("GET /api/ingest/summary", () => {
  it("returns 503 when ingest env is unset", async () => {
    const res = await GET(
      new NextRequest(
        "http://localhost/api/ingest/summary?from=2026-09&to=2026-11"
      )
    );
    expect(res.status).toBe(503);
  });

  it("returns 401 without a bearer token and 400 for a bad range", async () => {
    process.env.INGEST_TOKEN = "test-token";
    process.env.INGEST_UID = "test-uid";
    const unauth = await GET(
      new NextRequest(
        "http://localhost/api/ingest/summary?from=2026-09&to=2026-11"
      )
    );
    expect(unauth.status).toBe(401);

    const backwards = await GET(
      new NextRequest(
        "http://localhost/api/ingest/summary?from=2026-11&to=2026-09",
        { headers: { authorization: "Bearer test-token" } }
      )
    );
    expect(backwards.status).toBe(400);

    const missing = await GET(
      new NextRequest("http://localhost/api/ingest/summary?from=2026-09", {
        headers: { authorization: "Bearer test-token" },
      })
    );
    expect(missing.status).toBe(400);

    const badToday = await GET(
      new NextRequest(
        "http://localhost/api/ingest/summary?from=2026-09&to=2026-11&today=2026-11-31",
        { headers: { authorization: "Bearer test-token" } }
      )
    );
    expect(badToday.status).toBe(400);

    const override = await GET(
      new NextRequest(
        "http://localhost/api/ingest/summary?from=2026-09&to=2026-11&today=2026-11-28",
        { headers: { authorization: "Bearer test-token" } }
      )
    );
    expect(override.status).toBe(503);
  });
});