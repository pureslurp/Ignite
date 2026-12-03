import type { AuthInfo } from "@modelcontextprotocol/server";
import { createMcpHandler } from "mcp-handler";
import {
  allowIngestRequest,
  readIngestEnv,
  tokenMatches,
} from "@/lib/ingest/auth";
import { registerIngestTools } from "@/lib/ingest/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MCP_RATE_LIMIT = 60;

const handler = createMcpHandler(
  (server) => {
    registerIngestTools(server);
  },
  {
    serverInfo: { name: "ignite", version: "0.1.0" },
    instructions:
      "Ignite ledger for one user. Reads mirror /api/ingest. Writes accept dryRun and do not touch Firestore when it is true. A userEdited transaction is left unchanged unless force is true. forceCategory on monthly ingest is a different flag and is unchanged.",
    maxSubscriptions: 0,
    verboseLogs: false,
    telemetry: false,
  }
);

function mcpUnauthorized(error: string): Response {
  return Response.json(
    { error },
    {
      status: 401,
      headers: { "WWW-Authenticate": "Bearer" },
    }
  );
}

async function handleMcp(req: Request): Promise<Response> {
  const env = readIngestEnv();
  if (!env.token || !env.uid) {
    return Response.json({ error: "Ingest is not configured" }, { status: 503 });
  }
  const match = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)\s*$/i);
  const provided = match?.[1];
  if (!provided) return mcpUnauthorized("No authorization provided");
  if (!tokenMatches(provided, env.token)) return mcpUnauthorized("Invalid token");
  if (!allowIngestRequest(`${env.uid}:mcp`, Date.now(), MCP_RATE_LIMIT)) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }
  (req as Request & { auth?: AuthInfo }).auth = {
    token: provided,
    scopes: [],
    clientId: env.uid,
    extra: { uid: env.uid },
  };
  return handler(req);
}

export { handleMcp as GET, handleMcp as POST };
