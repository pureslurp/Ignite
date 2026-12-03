import type { AuthInfo } from "@modelcontextprotocol/server";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import {
  allowIngestRequest,
  authorizeIngest,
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

const verifyToken = async (
  _req: Request,
  bearerToken?: string
): Promise<AuthInfo | undefined> => {
  const env = readIngestEnv();
  if (!env.token || !env.uid || !bearerToken) return undefined;
  if (!tokenMatches(bearerToken, env.token)) return undefined;
  return {
    token: bearerToken,
    scopes: [],
    clientId: env.uid,
    extra: { uid: env.uid },
  };
};

const authHandler = withMcpAuth(handler, verifyToken, { required: true });

async function handleMcp(req: Request): Promise<Response> {
  const env = readIngestEnv();
  if (!env.token || !env.uid) {
    return Response.json({ error: "Ingest is not configured" }, { status: 503 });
  }
  const auth = authorizeIngest(req.headers.get("authorization"), env);
  if (auth.ok && !allowIngestRequest(`${auth.uid}:mcp`, Date.now(), MCP_RATE_LIMIT)) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }
  return authHandler(req);
}

export { handleMcp as GET, handleMcp as POST };
