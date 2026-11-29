import { NextRequest, NextResponse } from "next/server";
import { isAdminConfigured, getAdminFirestore } from "@/lib/firebase/admin";
import {
  allowIngestRequest,
  authorizeIngest,
  readIngestEnv,
} from "@/lib/ingest/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Live categories, issuer mappings, and import rules for the finance bot. */
export async function GET(req: NextRequest) {
  const auth = authorizeIngest(
    req.headers.get("authorization"),
    readIngestEnv()
  );
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  if (!allowIngestRequest(`${auth.uid}:config`)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  if (!isAdminConfigured()) {
    return NextResponse.json({ error: "Server not configured" }, { status: 503 });
  }

  try {
    const db = getAdminFirestore();
    const user = db.collection("users").doc(auth.uid);
    const [catSnap, ruleSnap, settingsSnap] = await Promise.all([
      user.collection("categories").get(),
      user.collection("importRules").get(),
      user.collection("settings").doc("default").get(),
    ]);
    const settings = settingsSnap.data();
    const issuerCategoryMappings =
      settings &&
      typeof settings.issuerCategoryMappings === "object" &&
      settings.issuerCategoryMappings
        ? settings.issuerCategoryMappings
        : {};

    return NextResponse.json({
      categories: catSnap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: String(data.name ?? ""),
          countsTowardSpending: data.countsTowardSpending !== false,
          color: typeof data.color === "string" ? data.color : null,
        };
      }),
      issuerCategoryMappings,
      importRules: ruleSnap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            priority: Number(data.priority ?? 0),
            pattern: String(data.pattern ?? ""),
            matchType: data.matchType ?? "contains",
            ...(data.matchAmount != null
              ? { matchAmount: Number(data.matchAmount) }
              : {}),
            action: data.action ?? null,
          };
        })
        .sort((a, b) => a.priority - b.priority),
    });
  } catch (err) {
    console.error(
      "ingest config failed",
      err instanceof Error ? err.message : "unknown error"
    );
    return NextResponse.json({ error: "Config failed" }, { status: 500 });
  }
}
