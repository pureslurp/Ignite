import type { Transaction as FirestoreTransaction } from "firebase-admin/firestore";
import { getAdminFirestore } from "@/lib/firebase/admin";
import { UNCATEGORIZED_ID } from "@/lib/constants";
import { loadCategories, type IngestOutcome } from "@/lib/ingest/catalog";
import { toIngestMonthRow, type IngestMonthRow } from "@/lib/ingest/plan";
import type { UpdateTransactionInput } from "@/lib/ingest/schemas";
import {
  apiWriteData,
  type ApiWriteKind,
  type MutationOptions,
} from "@/lib/ingest/write";
import { stripSplitFromTransaction } from "@/lib/spending-amount";
import { txFromDoc, transactionToFirestoreData } from "@/lib/sync/transaction-record";
import type { Category, ExclusionReason, Transaction } from "@/types";

export function parseDocId(
  id: string
): { ok: true; id: string } | { ok: false; error: string } {
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > 500 || /[/\s]/.test(trimmed)) {
    return { ok: false, error: "Invalid id" };
  }
  return { ok: true, id: trimmed };
}

export function resolveCategoryRef(
  categories: Category[],
  ref: string
):
  | { ok: true; categoryId: string; category: Category | undefined }
  | { ok: false; error: string } {
  const trimmed = ref.trim();
  if (!trimmed) return { ok: false, error: "Unknown category" };
  const byId = categories.find((c) => c.id === trimmed);
  if (byId) return { ok: true, categoryId: byId.id, category: byId };
  const name = trimmed.toLowerCase();
  const byName = categories.find((c) => c.name.trim().toLowerCase() === name);
  if (byName) return { ok: true, categoryId: byName.id, category: byName };
  if (name === "uncategorized" || trimmed === UNCATEGORIZED_ID) {
    return {
      ok: true,
      categoryId: UNCATEGORIZED_ID,
      category: categories.find((c) => c.id === UNCATEGORIZED_ID),
    };
  }
  return { ok: false, error: "Unknown category" };
}

/**
 * Recategorizing follows the app: the row takes the category's spending flag
 * and a non-spending category sets exclusion. Explicit user exclusions
 * (user_excluded, card_payment, reimbursable) stay unless the body sets them.
 * Explicit patch fields still win after this.
 */
function categoryAssignment(
  existing: Transaction,
  categoryId: string,
  cat: Category | undefined,
  patch: UpdateTransactionInput
): Pick<
  Transaction,
  | "categoryId"
  | "countsTowardSpending"
  | "exclusionReason"
  | "reimbursable"
  | "needsReview"
> {
  const counts = cat?.countsTowardSpending ?? true;
  const exclusionReason: ExclusionReason = counts
    ? null
    : cat?.name.trim().toLowerCase() === "transfer"
      ? "transfer"
      : "investment";
  let assigned: Pick<
    Transaction,
    | "categoryId"
    | "countsTowardSpending"
    | "exclusionReason"
    | "reimbursable"
    | "needsReview"
  > = {
    categoryId,
    countsTowardSpending: counts,
    exclusionReason,
    reimbursable: false,
    needsReview: false,
  };
  const keepReason =
    patch.exclusionReason === undefined &&
    (existing.exclusionReason === "user_excluded" ||
      existing.exclusionReason === "card_payment");
  if (keepReason) {
    assigned = {
      ...assigned,
      exclusionReason: existing.exclusionReason,
      countsTowardSpending: false,
    };
  }
  if (patch.reimbursable === undefined && existing.reimbursable === true) {
    assigned = { ...assigned, reimbursable: true };
    if (
      patch.exclusionReason === undefined &&
      existing.exclusionReason === "reimbursable"
    ) {
      assigned = {
        ...assigned,
        exclusionReason: "reimbursable",
        countsTowardSpending: false,
      };
    }
  }
  return assigned;
}

function categoryOrExclusionChanged(existing: Transaction, next: Transaction): boolean {
  return (
    next.categoryId !== existing.categoryId ||
    next.exclusionReason !== existing.exclusionReason ||
    (next.reimbursable === true) !== (existing.reimbursable === true) ||
    next.countsTowardSpending !== existing.countsTowardSpending
  );
}

export function applyTransactionPatch(
  existing: Transaction,
  patch: UpdateTransactionInput,
  categories: Category[],
  now: number
): { ok: true; next: Transaction } | { ok: false; error: string } {
  let next: Transaction = { ...existing };
  if (patch.category !== undefined) {
    const resolved = resolveCategoryRef(categories, patch.category);
    if (!resolved.ok) return resolved;
    next = {
      ...next,
      ...categoryAssignment(existing, resolved.categoryId, resolved.category, patch),
    };
  }
  if (patch.exclusionReason !== undefined) {
    next.exclusionReason = patch.exclusionReason;
    if (patch.exclusionReason) {
      next.countsTowardSpending = false;
      if (patch.exclusionReason === "reimbursable") next.reimbursable = true;
    } else {
      const cat = categories.find((c) => c.id === next.categoryId);
      next.countsTowardSpending = cat?.countsTowardSpending ?? true;
    }
  }
  if (patch.reimbursable !== undefined) next.reimbursable = patch.reimbursable;
  if (patch.needsReview !== undefined) next.needsReview = patch.needsReview;
  if (patch.oneOff !== undefined) next.oneOff = patch.oneOff;
  if (patch.notes !== undefined) {
    const trimmed = patch.notes?.trim() ?? "";
    if (trimmed) next.notes = trimmed;
    else delete next.notes;
  }
  if (next.countsTowardSpending === false) {
    next = stripSplitFromTransaction(next);
  }
  if (categoryOrExclusionChanged(existing, next)) {
    next.categorySource = "user";
  }
  next.userEdited = true;
  next.updatedAt = now;
  return { ok: true, next };
}

function txCollection(uid: string) {
  return getAdminFirestore().collection("users").doc(uid).collection("transactions");
}

async function findTransaction(
  uid: string,
  id: string,
  tx: FirestoreTransaction
): Promise<
  | { ok: true; tx: Transaction }
  | { ok: false; status: 404 | 409; error: string }
> {
  const col = txCollection(uid);
  const direct = await tx.get(col.doc(id));
  if (direct.exists) {
    return {
      ok: true,
      tx: txFromDoc(direct.id, direct.data() as Record<string, unknown>),
    };
  }
  const matches = await tx.get(col.where("externalId", "==", id).limit(2));
  if (matches.empty) return { ok: false, status: 404, error: "Not found" };
  if (matches.size > 1) {
    return { ok: false, status: 409, error: "Multiple transactions match that id" };
  }
  const doc = matches.docs[0]!;
  return { ok: true, tx: txFromDoc(doc.id, doc.data() as Record<string, unknown>) };
}

function writeMutation(
  tx: FirestoreTransaction,
  uid: string,
  kind: ApiWriteKind,
  id: string,
  now: number,
  options: MutationOptions,
  apply: (tx: FirestoreTransaction) => void
): void {
  apply(tx);
  tx.set(
    getAdminFirestore()
      .collection("users")
      .doc(uid)
      .collection("integrations")
      .doc("api_writes"),
    apiWriteData(options.source, kind, id, now),
    { merge: true }
  );
}

function patchTouches(input: UpdateTransactionInput): boolean {
  return (
    input.category !== undefined ||
    input.notes !== undefined ||
    input.needsReview !== undefined ||
    input.reimbursable !== undefined ||
    input.exclusionReason !== undefined ||
    input.oneOff !== undefined
  );
}

export interface TransactionMutationBody {
  id: string;
  dryRun: boolean;
  skippedUserEdited: boolean;
  before: IngestMonthRow;
  after?: IngestMonthRow;
  deleted?: true;
  error?: string;
}

export async function updateTransaction(
  uid: string,
  id: string,
  input: UpdateTransactionInput,
  options: MutationOptions
): Promise<IngestOutcome<TransactionMutationBody>> {
  const parsedId = parseDocId(id);
  if (!parsedId.ok) {
    return { ok: false, status: 400, body: { error: parsedId.error } };
  }
  if (!patchTouches(input)) {
    return { ok: false, status: 400, body: { error: "No fields to update" } };
  }
  const now = options.now ?? Date.now();
  const dryRun = input.dryRun === true;
  const categories = await loadCategories(uid);
  // Read, userEdited check, and write share one transaction so an in-app
  // edit that lands before commit is retried against, not overwritten.
  return getAdminFirestore().runTransaction(async (tx) => {
    const found = await findTransaction(uid, parsedId.id, tx);
    if (!found.ok) {
      return { ok: false as const, status: found.status, body: { error: found.error } };
    }
    const before = toIngestMonthRow(found.tx, categories);
    if (found.tx.userEdited === true && input.force !== true) {
      return {
        ok: false as const,
        status: 409 as const,
        body: {
          error: "Transaction was edited by the user",
          id: found.tx.id,
          dryRun,
          skippedUserEdited: true,
          before,
        },
      };
    }
    const applied = applyTransactionPatch(found.tx, input, categories, now);
    if (!applied.ok) {
      return { ok: false as const, status: 400 as const, body: { error: applied.error } };
    }
    if (!dryRun) {
      const docId = found.tx.id;
      writeMutation(tx, uid, "update_transaction", docId, now, options, (transaction) => {
        transaction.set(
          txCollection(uid).doc(docId),
          transactionToFirestoreData(applied.next)
        );
      });
    }
    return {
      ok: true as const,
      status: 200 as const,
      body: {
        id: found.tx.id,
        dryRun,
        skippedUserEdited: false,
        before,
        after: toIngestMonthRow(applied.next, categories),
      },
    };
  });
}

export async function deleteTransaction(
  uid: string,
  id: string,
  input: { force?: boolean; dryRun?: boolean },
  options: MutationOptions
): Promise<IngestOutcome<TransactionMutationBody>> {
  const parsedId = parseDocId(id);
  if (!parsedId.ok) {
    return { ok: false, status: 400, body: { error: parsedId.error } };
  }
  const now = options.now ?? Date.now();
  const dryRun = input.dryRun === true;
  const categories = await loadCategories(uid);
  return getAdminFirestore().runTransaction(async (tx) => {
    const found = await findTransaction(uid, parsedId.id, tx);
    if (!found.ok) {
      return { ok: false as const, status: found.status, body: { error: found.error } };
    }
    const before = toIngestMonthRow(found.tx, categories);
    if (found.tx.userEdited === true && input.force !== true) {
      return {
        ok: false as const,
        status: 409 as const,
        body: {
          error: "Transaction was edited by the user",
          id: found.tx.id,
          dryRun,
          skippedUserEdited: true,
          before,
        },
      };
    }
    if (!dryRun) {
      const docId = found.tx.id;
      writeMutation(tx, uid, "delete_transaction", docId, now, options, (transaction) => {
        transaction.delete(txCollection(uid).doc(docId));
      });
    }
    return {
      ok: true as const,
      status: 200 as const,
      body: {
        id: found.tx.id,
        dryRun,
        skippedUserEdited: false,
        deleted: true as const,
        before,
      },
    };
  });
}
