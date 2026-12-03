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

beforeEach(() => {
  mem = createMemoryFirestore();
  (globalThis as { __igniteMem?: MemoryFirestore }).__igniteMem = mem;
  mem.put(`users/${uid}/categories/uncategorized`, {
    name: "Uncategorized",
    color: "#888",
    sortOrder: 0,
    countsTowardSpending: true,
    createdAt: 1,
    updatedAt: 1,
  });
  mem.put(`users/${uid}/categories/dobi`, {
    name: "DoBi",
    color: "#111",
    sortOrder: 4,
    countsTowardSpending: true,
    createdAt: 1,
    updatedAt: 1,
  });
  mem.put(`users/${uid}/transactions/keep`, {
    date: "2026-11-02",
    amount: 9,
    description: "Canva",
    categoryId: "dobi",
    account: "Chase",
    countsTowardSpending: true,
    exclusionReason: null,
    createdAt: 1,
    updatedAt: 1,
  });
});

describe("catalog writes", () => {
  it("rejects a duplicate name, defaults the color, and skips writes on dryRun", async () => {
    const { createCategory, updateCategory, readIngestConfig } = await import(
      "@/lib/ingest/catalog"
    );
    const duplicate = await createCategory(
      uid,
      { name: " dobi " },
      { source: "rest", now: 10 }
    );
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.status).toBe(400);

    const reserved = await createCategory(
      uid,
      { name: "Uncategorized" },
      { source: "rest", now: 10 }
    );
    expect(reserved.ok).toBe(false);

    const planned = await createCategory(
      uid,
      { name: "Side projects", dryRun: true },
      { source: "rest", now: 20, createId: () => "cat-new" }
    );
    expect(planned.ok).toBe(true);
    if (planned.ok) {
      expect(planned.body.category.color).toBe("#0ea5e9");
      expect(planned.body.category.countsTowardSpending).toBe(true);
      expect(planned.body.category.sortOrder).toBe(5);
      expect(planned.body.dryRun).toBe(true);
    }
    expect(mem.has(`users/${uid}/categories/cat-new`)).toBe(false);
    expect(mem.has(`users/${uid}/integrations/api_writes`)).toBe(false);

    const created = await createCategory(
      uid,
      { name: "Side projects", countsTowardSpending: false },
      { source: "mcp", now: 30, createId: () => "cat-new" }
    );
    expect(created.ok).toBe(true);
    expect(mem.get(`users/${uid}/categories/cat-new`)).toMatchObject({
      name: "Side projects",
      color: "#0ea5e9",
      countsTowardSpending: false,
      sortOrder: 5,
      createdAt: 30,
      updatedAt: 30,
    });
    expect(mem.get(`users/${uid}/integrations/api_writes`)).toEqual({
      updatedAt: 30,
      kind: "create_category",
      id: "cat-new",
      dryRun: false,
      source: "mcp",
    });
    expect(mem.get(`users/${uid}/transactions/keep`)?.countsTowardSpending).toBe(true);

    const renamed = await updateCategory(
      uid,
      "uncategorized",
      { name: "Inbox" },
      { source: "rest", now: 40 }
    );
    expect(renamed.ok).toBe(false);
    if (!renamed.ok) expect(renamed.body.error).toBe("Cannot rename Uncategorized");

    const recolored = await updateCategory(
      uid,
      "dobi",
      { name: "Do Bi", color: "#abcdef", countsTowardSpending: false },
      { source: "rest", now: 41 }
    );
    expect(recolored.ok).toBe(true);
    expect(mem.get(`users/${uid}/categories/dobi`)).toMatchObject({
      name: "Do Bi",
      color: "#abcdef",
      countsTowardSpending: false,
    });
    expect(mem.get(`users/${uid}/transactions/keep`)?.categoryId).toBe("dobi");
    expect(mem.get(`users/${uid}/transactions/keep`)?.countsTowardSpending).toBe(true);

    const config = await readIngestConfig(uid);
    expect(config.importRules).toEqual([]);
    expect(config.categories.find((c) => c.id === "dobi")).toMatchObject({
      name: "Do Bi",
      color: "#abcdef",
      countsTowardSpending: false,
    });

    const badColor = await createCategory(
      uid,
      { name: "Paint", color: "#abc" },
      { source: "rest", now: 42, createId: () => "paint" }
    );
    expect(badColor.ok).toBe(false);
    if (!badColor.ok) expect(badColor.body.error).toBe("color must be #rrggbb");
    expect(mem.has(`users/${uid}/categories/paint`)).toBe(false);

    const badPatch = await updateCategory(
      uid,
      "dobi",
      { color: "blue" },
      { source: "rest", now: 43 }
    );
    expect(badPatch.ok).toBe(false);
    if (!badPatch.ok) expect(badPatch.body.error).toBe("color must be #rrggbb");
    expect(mem.get(`users/${uid}/categories/dobi`)?.color).toBe("#abcdef");

    const upper = await updateCategory(
      uid,
      "dobi",
      { color: "#AABBCC" },
      { source: "rest", now: 44 }
    );
    expect(upper.ok).toBe(true);
    expect(mem.get(`users/${uid}/categories/dobi`)?.color).toBe("#AABBCC");

    const spending = await updateCategory(
      uid,
      "uncategorized",
      { countsTowardSpending: false },
      { source: "rest", now: 45 }
    );
    expect(spending.ok).toBe(false);
    if (!spending.ok) {
      expect(spending.body.error).toBe(
        "Cannot change countsTowardSpending on Uncategorized"
      );
    }
    expect(mem.get(`users/${uid}/categories/uncategorized`)?.countsTowardSpending).toBe(
      true
    );
  });

  it("creates, updates, and deletes rules", async () => {
    const { createRule, updateRule, deleteRule } = await import("@/lib/ingest/catalog");
    const badRegex = await createRule(
      uid,
      {
        priority: 1,
        pattern: "(",
        matchType: "regex",
        action: { type: "exclude_spending", reason: "transfer" },
      },
      { source: "rest", now: 1 }
    );
    expect(badRegex.ok).toBe(false);
    if (!badRegex.ok) expect(badRegex.body.error).toBe("pattern is not a valid regex");

    const unknown = await createRule(
      uid,
      {
        priority: 1,
        pattern: "CANVA",
        matchType: "contains",
        action: { type: "set_category", categoryId: "missing" },
      },
      { source: "rest", now: 1 }
    );
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.body.error).toBe("Unknown categoryId");

    const dry = await createRule(
      uid,
      {
        priority: 2,
        pattern: "CANVA",
        matchType: "starts_with",
        matchAmount: 12.5,
        action: { type: "set_category", categoryId: "dobi" },
        dryRun: true,
      },
      { source: "rest", now: 2, createId: () => "rule-1" }
    );
    expect(dry.ok).toBe(true);
    expect(mem.has(`users/${uid}/importRules/rule-1`)).toBe(false);

    const created = await createRule(
      uid,
      {
        priority: 2,
        pattern: "CANVA",
        matchType: "contains",
        matchAmount: 12.5,
        action: { type: "exclude_spending", reason: "investment" },
      },
      { source: "rest", now: 3, createId: () => "rule-1" }
    );
    expect(created.ok).toBe(true);
    expect(mem.get(`users/${uid}/importRules/rule-1`)).toMatchObject({
      pattern: "CANVA",
      matchType: "contains",
      matchAmount: 12.5,
      action: { type: "exclude_spending", reason: "investment" },
    });

    const updated = await updateRule(
      uid,
      "rule-1",
      {
        action: { type: "set_category_and_exclude", categoryId: "dobi", exclude: true },
        matchAmount: null,
      },
      { source: "rest", now: 4 }
    );
    expect(updated.ok).toBe(true);
    const stored = mem.get(`users/${uid}/importRules/rule-1`);
    expect(stored?.action).toEqual({
      type: "set_category_and_exclude",
      categoryId: "dobi",
      exclude: true,
    });
    expect(stored?.matchAmount).toBeUndefined();

    const missing = await deleteRule(uid, "nope", false, { source: "rest", now: 5 });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.status).toBe(404);

    const removed = await deleteRule(uid, "rule-1", false, { source: "rest", now: 6 });
    expect(removed.ok).toBe(true);
    expect(mem.has(`users/${uid}/importRules/rule-1`)).toBe(false);
  });
});
