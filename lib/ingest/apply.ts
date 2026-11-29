import { getAdminFirestore } from "@/lib/firebase/admin";
import { shiftIsoDate } from "@/lib/ingest/cutover";
import { ingestDocId } from "@/lib/ingest/ids";
import { detroitToday } from "@/lib/analytics/months";
import { isSummaryRange, summaryFromTransactions } from "@/lib/analytics/summary";
import {
  ingestResult,
  normalizeIngestSource,
  parseMonth,
  planIngest,
  summarizeIngestMonth,
  type IngestRequest,
  type IngestResult,
} from "@/lib/ingest/plan";
import {
  transactionToFirestoreData,
  txFromDoc,
} from "@/lib/sync/transaction-record";
import type { Category, ImportRule, Transaction } from "@/types";
import type { WriteBatch } from "firebase-admin/firestore";

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Load Sean's categories, rules, and overlap rows, plan the upsert, and write
 * under users/{uid} only. dryRun plans and returns counts without writing.
 */
export async function applyIngest(
  uid: string,
  request: IngestRequest
): Promise<IngestResult> {
  const db = getAdminFirestore();
  const user = db.collection("users").doc(uid);
  const txCol = user.collection("transactions");
  const source = normalizeIngestSource(request.source);

  const ids = new Set<string>();
  for (const row of request.transactions) {
    ids.add(ingestDocId(source, row.externalId));
    if (row.replacesExternalId) {
      ids.add(ingestDocId(source, row.replacesExternalId));
    }
  }

  const existing: Transaction[] = [];
  for (const part of chunk([...ids], 100)) {
    const snaps = await db.getAll(...part.map((id) => txCol.doc(id)));
    for (const snap of snaps) {
      if (!snap.exists) continue;
      existing.push(txFromDoc(snap.id, snap.data() as Record<string, unknown>));
    }
  }

  const [catSnap, ruleSnap, settingsSnap] = await Promise.all([
    user.collection("categories").get(),
    user.collection("importRules").get(),
    user.collection("settings").doc("default").get(),
  ]);

  const categories: Category[] = catSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      name: String(data.name ?? ""),
      color: String(data.color ?? "#888"),
      sortOrder: Number(data.sortOrder ?? 0),
      countsTowardSpending: data.countsTowardSpending !== false,
      createdAt: Number(data.createdAt ?? 0),
      updatedAt: Number(data.updatedAt ?? 0),
    };
  });

  const rules: ImportRule[] = ruleSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      priority: Number(data.priority ?? 0),
      pattern: String(data.pattern ?? ""),
      matchType: (data.matchType as ImportRule["matchType"]) ?? "contains",
      ...(data.matchAmount != null ? { matchAmount: Number(data.matchAmount) } : {}),
      action: data.action as ImportRule["action"],
      createdAt: Number(data.createdAt ?? 0),
      updatedAt: Number(data.updatedAt ?? 0),
    };
  });

  const settings = settingsSnap.data();
  const issuerMap =
    settings &&
    typeof settings.issuerCategoryMappings === "object" &&
    settings.issuerCategoryMappings
      ? (settings.issuerCategoryMappings as Record<string, string>)
      : {};

  let csvCandidates: Transaction[] = [];
  if (request.transactions.length > 0) {
    const dates = [...request.transactions.map((r) => r.date)].sort();
    const start = shiftIsoDate(dates[0]!, -3);
    const end = shiftIsoDate(dates[dates.length - 1]!, 3);
    const windowSnap = await txCol
      .where("date", ">=", start)
      .where("date", "<=", end)
      .get();
    csvCandidates = windowSnap.docs
      .map((d) => txFromDoc(d.id, d.data() as Record<string, unknown>))
      .filter((t) => !t.externalId);
  }

  const plan = planIngest(request, {
    categories,
    rules,
    issuerMap,
    existing,
    csvCandidates,
  });

  if (
    !request.dryRun &&
    (plan.writes.length > 0 ||
      plan.deleteIds.length > 0 ||
      plan.newCategories.length > 0)
  ) {
    const ops: Array<(batch: WriteBatch) => void> = [];
    for (const cat of plan.newCategories) {
      ops.push((batch) => {
        batch.set(user.collection("categories").doc(cat.id), {
          name: cat.name,
          color: cat.color,
          sortOrder: cat.sortOrder,
          countsTowardSpending: cat.countsTowardSpending,
          createdAt: cat.createdAt,
          updatedAt: cat.updatedAt,
        });
      });
    }
    for (const t of plan.writes) {
      ops.push((batch) => {
        batch.set(txCol.doc(t.id), transactionToFirestoreData(t));
      });
    }
    for (const id of plan.deleteIds) {
      ops.push((batch) => {
        batch.delete(txCol.doc(id));
      });
    }
    ops.push((batch) => {
      batch.set(
        user.collection("integrations").doc("plaid_runs"),
        {
          updatedAt: Date.now(),
          source,
          month: plan.totals.month,
          inserted: plan.inserted,
          updated: plan.updated,
          skippedUserEdited: plan.skippedUserEdited,
          replacedPending: plan.replacedPending,
          unknownCategories: plan.unknownCategories,
          needsReview: plan.needsReview,
        },
        { merge: true }
      );
    });

    for (const part of chunk(ops, 400)) {
      const batch = db.batch();
      for (const op of part) op(batch);
      await batch.commit();
    }
  }

  return ingestResult(plan);
}

/** Ids, categories, and spending totals for one calendar month. */
export async function readIngestMonth(uid: string, month: string) {
  const bounds = parseMonth(month);
  if (!bounds) {
    throw new Error("month must be YYYY-MM");
  }
  const db = getAdminFirestore();
  const user = db.collection("users").doc(uid);
  const [txSnap, catSnap] = await Promise.all([
    user
      .collection("transactions")
      .where("date", ">=", bounds.start)
      .where("date", "<=", bounds.end)
      .get(),
    user.collection("categories").get(),
  ]);
  const categories: Category[] = catSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      name: String(data.name ?? ""),
      color: String(data.color ?? "#888"),
      sortOrder: Number(data.sortOrder ?? 0),
      countsTowardSpending: data.countsTowardSpending !== false,
      createdAt: Number(data.createdAt ?? 0),
      updatedAt: Number(data.updatedAt ?? 0),
    };
  });
  const transactions = txSnap.docs.map((d) =>
    txFromDoc(d.id, d.data() as Record<string, unknown>)
  );
  return summarizeIngestMonth(bounds.start.slice(0, 7), transactions, categories);
}

/** Typical-vs-total rollup for an inclusive YYYY-MM range. */
export async function readIngestSummary(
  uid: string,
  from: string,
  to: string,
  today = detroitToday()
) {
  if (!isSummaryRange(from, to)) {
    throw new Error("from and to must be YYYY-MM, from <= to, at most 120 months");
  }
  const start = parseMonth(from);
  const end = parseMonth(to);
  if (!start || !end) {
    throw new Error("from and to must be YYYY-MM");
  }
  const db = getAdminFirestore();
  const user = db.collection("users").doc(uid);
  const [txSnap, catSnap] = await Promise.all([
    user
      .collection("transactions")
      .where("date", ">=", start.start)
      .where("date", "<=", end.end)
      .get(),
    user.collection("categories").get(),
  ]);
  const categories: Category[] = catSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      name: String(data.name ?? ""),
      color: String(data.color ?? "#888"),
      sortOrder: Number(data.sortOrder ?? 0),
      countsTowardSpending: data.countsTowardSpending !== false,
      createdAt: Number(data.createdAt ?? 0),
      updatedAt: Number(data.updatedAt ?? 0),
    };
  });
  const transactions = txSnap.docs.map((d) =>
    txFromDoc(d.id, d.data() as Record<string, unknown>)
  );
  return summaryFromTransactions(transactions, categories, { from, to }, today);
}
