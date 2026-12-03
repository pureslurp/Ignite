import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryFirestore,
  type MemoryFirestore,
} from "@/test/memory-firestore";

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
      expect(forced.body.after?.categorySource).toBeNull();
      expect(forced.body.after?.userEdited).toBe(true);
      expect(forced.body.after?.needsReview).toBe(false);
    }
    expect(mem.get(`users/${uid}/transactions/posted`)).toMatchObject({
      userEdited: true,
      categorySource: null,
      notes: "deduped",
      categoryId: "gas",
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

  it("sets categorySource only when the category or an exclusion changes", async () => {
    const { updateTransaction } = await import("@/lib/ingest/mutations");
    mem.put(`users/${uid}/categories/dining`, {
      name: "Dining",
      color: "#f97316",
      sortOrder: 1,
      countsTowardSpending: true,
      createdAt: 1,
      updatedAt: 1,
    });
    seedTx("noted", { categorySource: "bot", notes: "keep" });
    const notes = await updateTransaction(
      uid,
      "noted",
      { notes: "edited note" },
      { source: "rest", now: 10 }
    );
    expect(notes.ok).toBe(true);
    if (notes.ok) {
      expect(notes.body.after?.userEdited).toBe(true);
      expect(notes.body.after?.categorySource).toBe("bot");
      expect(notes.body.after?.notes).toBe("edited note");
    }
    expect(mem.get(`users/${uid}/transactions/noted`)).toMatchObject({
      userEdited: true,
      categorySource: "bot",
      notes: "edited note",
    });

    const moved = await updateTransaction(
      uid,
      "noted",
      { category: "Dining", force: true },
      { source: "rest", now: 11 }
    );
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      expect(moved.body.after?.category).toBe("Dining");
      expect(moved.body.after?.categorySource).toBe("user");
    }
  });

  it("keeps explicit exclusions when the category changes", async () => {
    const { updateTransaction } = await import("@/lib/ingest/mutations");
    mem.put(`users/${uid}/categories/dining`, {
      name: "Dining",
      color: "#f97316",
      sortOrder: 1,
      countsTowardSpending: true,
      createdAt: 1,
      updatedAt: 1,
    });
    seedTx("card", {
      exclusionReason: "card_payment",
      countsTowardSpending: false,
      categorySource: "bot",
    });
    seedTx("reimb", {
      reimbursable: true,
      exclusionReason: "reimbursable",
      countsTowardSpending: false,
      categorySource: "rule",
    });

    const card = await updateTransaction(
      uid,
      "card",
      { category: "Dining" },
      { source: "rest", now: 12 }
    );
    expect(card.ok).toBe(true);
    if (card.ok) {
      expect(card.body.after?.categoryId).toBe("dining");
      expect(card.body.after?.exclusionReason).toBe("card_payment");
      expect(card.body.after?.countsTowardSpending).toBe(false);
      expect(card.body.after?.categorySource).toBe("user");
    }

    const cleared = await updateTransaction(
      uid,
      "card",
      { category: "Gas", exclusionReason: null, force: true },
      { source: "rest", now: 13 }
    );
    expect(cleared.ok).toBe(true);
    if (cleared.ok) {
      expect(cleared.body.after?.exclusionReason).toBeNull();
      expect(cleared.body.after?.countsTowardSpending).toBe(true);
    }

    const reimb = await updateTransaction(
      uid,
      "reimb",
      { category: "Transfer" },
      { source: "rest", now: 14 }
    );
    expect(reimb.ok).toBe(true);
    if (reimb.ok) {
      expect(reimb.body.after?.category).toBe("Transfer");
      expect(reimb.body.after?.reimbursable).toBe(true);
      expect(reimb.body.after?.exclusionReason).toBe("reimbursable");
      expect(reimb.body.after?.countsTowardSpending).toBe(false);
      expect(reimb.body.after?.categorySource).toBe("user");
    }
  });

  it("does not clobber an in-app edit that lands during the write", async () => {
    const { updateTransaction, deleteTransaction } = await import("@/lib/ingest/mutations");
    mem.conflictOnce(() => {
      const current = mem.get(`users/${uid}/transactions/open`);
      if (!current) throw new Error("missing open row");
      mem.put(`users/${uid}/transactions/open`, {
        ...current,
        userEdited: true,
        notes: "from the app",
        categorySource: "user",
      });
    });
    const skipped = await updateTransaction(
      uid,
      "open",
      { notes: "from api" },
      { source: "rest", now: 20 }
    );
    expect(skipped.ok).toBe(false);
    if (!skipped.ok) expect(skipped.body.skippedUserEdited).toBe(true);
    expect(mem.get(`users/${uid}/transactions/open`)).toMatchObject({
      notes: "from the app",
      userEdited: true,
      categoryId: "gas",
    });
    expect(mem.has(`users/${uid}/integrations/api_writes`)).toBe(false);

    mem.conflictOnce(() => {
      const current = mem.get(`users/${uid}/transactions/posted`);
      if (!current) throw new Error("missing posted row");
      mem.put(`users/${uid}/transactions/posted`, {
        ...current,
        amount: 99,
        pending: true,
      });
    });
    const retried = await updateTransaction(
      uid,
      "posted",
      { notes: "kept amount" },
      { source: "rest", now: 21 }
    );
    expect(retried.ok).toBe(true);
    expect(mem.get(`users/${uid}/transactions/posted`)).toMatchObject({
      amount: 99,
      pending: true,
      notes: "kept amount",
      userEdited: true,
    });

    seedTx("plain");
    mem.conflictOnce(() => {
      const current = mem.get(`users/${uid}/transactions/plain`);
      if (!current) throw new Error("missing plain row");
      mem.put(`users/${uid}/transactions/plain`, {
        ...current,
        userEdited: true,
        notes: "still the app",
      });
    });
    const refused = await deleteTransaction(
      uid,
      "plain",
      { force: false },
      { source: "rest", now: 22 }
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.body.skippedUserEdited).toBe(true);
    expect(mem.has(`users/${uid}/transactions/plain`)).toBe(true);
    expect(mem.get(`users/${uid}/transactions/plain`)?.notes).toBe("still the app");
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
