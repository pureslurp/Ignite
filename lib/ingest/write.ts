import type { DocumentReference, WriteBatch } from "firebase-admin/firestore";
import { getAdminFirestore } from "@/lib/firebase/admin";

export type ApiWriteSource = "rest" | "mcp";

export type ApiWriteKind =
  | "create_category"
  | "update_category"
  | "create_rule"
  | "update_rule"
  | "delete_rule"
  | "update_transaction"
  | "delete_transaction";

export interface MutationOptions {
  source: ApiWriteSource;
  now?: number;
  createId?: () => string;
}

/** Audit stub for integrations/api_writes. No request body and no token. */
export function apiWriteData(
  source: ApiWriteSource,
  kind: ApiWriteKind,
  id: string,
  now: number
): {
  updatedAt: number;
  kind: ApiWriteKind;
  id: string;
  dryRun: false;
  source: ApiWriteSource;
} {
  return { updatedAt: now, kind, id, dryRun: false, source };
}

/**
 * Apply one user-scoped write plus a short audit stub. dryRun skips both.
 * The stub lives on integrations/api_writes (admin-only). It never includes
 * the request body or the bearer token.
 */
export async function commitApiWrite(
  uid: string,
  source: ApiWriteSource,
  kind: ApiWriteKind,
  id: string,
  dryRun: boolean,
  now: number,
  apply: (batch: WriteBatch, user: DocumentReference) => void
): Promise<void> {
  if (dryRun) return;
  const db = getAdminFirestore();
  const user = db.collection("users").doc(uid);
  const batch = db.batch();
  apply(batch, user);
  batch.set(
    user.collection("integrations").doc("api_writes"),
    apiWriteData(source, kind, id, now),
    { merge: true }
  );
  await batch.commit();
}
