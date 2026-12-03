import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryFirestore,
  type MemoryFirestore,
} from "@/lib/ingest/memory-firestore";

let mem: MemoryFirestore;

vi.mock("@/lib/firebase/admin", () => ({
  isAdminConfigured: () => true,
  getAdminFirestore: () => {
    const db = (globalThis as { __igniteMem?: MemoryFirestore }).__igniteMem;
    if (!db) throw new Error("memory firestore is not installed");
    return db;
  },
}));

const uid = "user-1";

function seedTx(
  id: string,
  extra: Record<string, unknown> = {}
) {
  mem.put(`users/${uid}/transactions/${id}`, {
    date: "2026-11-04",
    amount: 18,
    description: "Sheetz",
    merchant: "Sheetz",
    categoryId: "gas",
    account: "Chase",
    countsTowardSpending: true,
    exclusionReason: null,
    notes: "road",
    externalId: id === "posted" ? "ext-sheetz" : id,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  });
}

beforeEach(() => {
  mem = createMemoryFirestore();
  (globalThis as { __igniteMem?: MemoryFirestore }).__igniteMem = mem;
  mem.put(`users/${uid}/categories/gas`, {
    name: "Gas",
    color: "#eab308",
    sortOrder: 2,
    countsTowardSpending: true,
    createdAt: 1,
    updatedAt: 1,
  });
  mem.put(`users/${uid}/categories/transfer`, {
    name: "Transfer",
    color: "#94a3b8",
    sortOrder: 7,
    countsTowardSpending: false,
    createdAt: 1,
    updatedAt: 1,
  });
  seedTx("open");
  seedTx("edited", { userEdited: true, categorySource: "user", notes: "keep" });
  seedTx("posted", { externalId: "ext-sheetz" });
});

describe("transaction mutations", () => {
  it("skips a user edit unless force is set, and dryRun does not write", async () => {
    const { updateTransaction } = await import("@/lib/ingest/mutations");
    const skipped = await updateTransaction(
      uid,
      "edited",
      { category: "Gas", notes: "changed" },
      { source: "rest", now: 50 }
    );
    expect(skipped.ok).toBe(false);
    if (!skipped.ok) {
      expect(skipped.status).toBe(409);
      expect(skipped.body.skippedUserEdited).toBe(true);
    }
    expect(mem.get(`users/${uid}/transactions/edited`)?.notes).toBe("keep");

    const forcedEdit = await updateTransaction(
      uid,
      "edited",
      { notes: "changed", force: true },
      { source: "rest", now: 55 }
    );
    expect(forcedEdit.ok).toBe(true);
    if (forcedEdit.ok) {
      expect(forcedEdit.body.after?.userEdited).toBe(true);
      expect(forcedEdit.body.after?.categorySource).toBe("user");
      expect(forcedEdit.body.after?.notes).toBe("changed");
    }
    expect(mem.get(`users/${uid}/transactions/edited`)).toMatchObject({
      userEdited: true,
      categorySource: "user",
      notes: "changed",
    });

    const dry = await updateTransaction(
      uid,
      "open",
      { category: "transfer", notes: "move", dryRun: true },
      { source: "rest", now: 60 }
    );
    expect(dry.ok).toBe(true);
    if (dry.ok) {
      expect(dry.body.dryRun).toBe(true);
      expect(dry.body.after?.category).toBe("Transfer");
      expect(dry.body.after?.notes).toBe("move");
      expect(dry.body.skippedUserEdited).toBe(false);
    }
    expect(mem.get(`users/${uid}/transactions/open`)?.notes).toBe("road");
    expect(mem.get(`users/${uid}/integrations/api_writes`)?.updatedAt).toBe(55);

    const forced = await updateTransaction(
      uid,
      "ext-sheetz",
      { category: "Gas", needsReview: false, force: true, notes: "deduped" },
      { source: "mcp", now: 70 }
    );
    expect(forced.ok).toBe(true);
    if (forced.ok) {
      expect(forced.body.id).toBe("posted");
      expect(forced.body.after?.categorySource).toBe("user");
      expect(forced.body.after?.userEdited).toBe(true);
      expect(forced.body.after?.needsReview).toBe(false);
    }
    expect(mem.get(`users/${uid}/transactions/posted`)).toMatchObject({
      userEdited: true,
      categorySource: "user",
      notes: "deduped",
      updatedAt: 70,
    });

    const unknown = await updateTransaction(
      uid,
      "open",
      { category: "Not a category" },
      { source: "rest", now: 80 }
    );
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.status).toBe(400);
    expect(mem.get(`users/${uid}/transactions/open`)?.categoryId).toBe("gas");
  });

  it("refuses to delete a user edit unless force is set", async () => {
    const { deleteTransaction } = await import("@/lib/ingest/mutations");
    const missing = await deleteTransaction(uid, "missing", {}, { source: "rest", now: 1 });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.status).toBe(404);

    const refused = await deleteTransaction(
      uid,
      "edited",
      { dryRun: true },
      { source: "rest", now: 2 }
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.body.skippedUserEdited).toBe(true);
    expect(mem.has(`users/${uid}/transactions/edited`)).toBe(true);

    const forced = await deleteTransaction(
      uid,
      "edited",
      { force: true },
      { source: "rest", now: 3 }
    );
    expect(forced.ok).toBe(true);
    expect(mem.has(`users/${uid}/transactions/edited`)).toBe(false);
    expect(mem.get(`users/${uid}/integrations/api_writes`)).toMatchObject({
      kind: "delete_transaction",
      id: "edited",
      source: "rest",
      dryRun: false,
    });
  });
});
