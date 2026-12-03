import { afterEach, describe, expect, it } from "vitest";
import { resetIngestRateLimit } from "@/lib/ingest/auth";
import { GET, POST } from "@/app/api/mcp/route";

const envKeys = ["INGEST_TOKEN", "INGEST_UID"] as const;

afterEach(() => {
  for (const key of envKeys) delete process.env[key];
  resetIngestRateLimit();
});

describe("MCP /api/mcp", () => {
  it("returns 503 when ingest env is unset", async () => {
    const res = await POST(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: { authorization: "Bearer test-token", "content-type": "application/json" },
        body: "{}",
      })
    );
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("Ingest is not configured");
    expect(JSON.stringify(body)).not.toContain("test-token");
  });

  it("rejects a missing or wrong bearer token", async () => {
    process.env.INGEST_TOKEN = "test-token";
    process.env.INGEST_UID = "test-uid";
    const missing = await POST(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      })
    );
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toBe("Bearer");
    const missingBody = await missing.json();
    expect(missingBody.error).toBe("No authorization provided");
    expect(JSON.stringify(missingBody)).not.toContain("resource_metadata");
    expect(JSON.stringify(missingBody)).not.toContain("oauth-protected-resource");
    expect(missing.headers.get("www-authenticate")).not.toContain("resource_metadata");
    expect(missing.headers.get("www-authenticate")).not.toContain("test-token");

    const wrong = await GET(
      new Request("http://localhost/api/mcp", {
        method: "GET",
        headers: { authorization: "Bearer wrong-token" },
      })
    );
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("www-authenticate")).toBe("Bearer");
    const wrongBody = await wrong.json();
    expect(wrongBody.error).toBe("Invalid token");
    expect(wrongBody.error).not.toBe("No authorization provided");
    expect(JSON.stringify(wrongBody)).not.toContain("wrong-token");
    expect(JSON.stringify(wrongBody)).not.toContain("test-token");
    expect(JSON.stringify(wrongBody)).not.toContain("resource_metadata");
    expect(wrong.headers.get("www-authenticate")).not.toContain("oauth-protected-resource");
  });
});
