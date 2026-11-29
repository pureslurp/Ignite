import Dexie, { type Table } from "dexie";
import { isIgnitePreview } from "@/lib/preview/mode";
import type { Transaction, Category, ImportRule, BudgetMonth, UserSettings } from "@/types";

export const IGNITE_DB_NAME = "ignite-db";
export const IGNITE_PREVIEW_DB_NAME = "ignite-preview";

export class IgniteDB extends Dexie {
  transactions!: Table<Transaction, string>;
  categories!: Table<Category, string>;
  importRules!: Table<ImportRule, string>;
  budgets!: Table<BudgetMonth, string>;
  settings!: Table<{ key: string } & UserSettings, string>;

  constructor(name = IGNITE_DB_NAME) {
    super(name);
    this.version(1).stores({
      transactions: "id, date, categoryId, countsTowardSpending, dedupeHash",
      categories: "id, sortOrder, name",
      importRules: "id, priority",
      budgets: "id, month",
      settings: "key",
    });
  }
}

let db: IgniteDB | undefined;
let previewDb: IgniteDB | undefined;

export function getDexie(): IgniteDB {
  if (typeof window === "undefined") {
    throw new Error("Dexie is client-only");
  }
  if (isIgnitePreview()) {
    if (!previewDb) previewDb = new IgniteDB(IGNITE_PREVIEW_DB_NAME);
    return previewDb;
  }
  if (!db) db = new IgniteDB(IGNITE_DB_NAME);
  return db;
}
