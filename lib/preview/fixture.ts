import { getDexie, IGNITE_PREVIEW_DB_NAME } from "@/lib/db/dexie";
import type { Category, Transaction } from "@/types";

const now = 1_700_000_000_000;

function category(
  id: string,
  name: string,
  color: string,
  sortOrder: number
): Category {
  return {
    id,
    name,
    color,
    sortOrder,
    countsTowardSpending: true,
    createdAt: now,
    updatedAt: now,
  };
}

export const previewCategories: Category[] = [
  category("groceries", "Groceries", "#22c55e", 0),
  category("dining", "Dining", "#f97316", 1),
  category("gas", "Gas & Charging", "#c4a35a", 2),
  category("bills", "Bills", "#3b82f6", 3),
  category("shopping", "Shopping", "#a855f7", 4),
  category("entertainment", "Entertainment", "#ec4899", 5),
  category("mortgage", "Mortgage", "#1b3a4b", 6),
  category("vacation", "Vacation", "#c084fc", 7),
  category("vehicles", "Vehicles", "#7f1d1d", 8),
  category("fitness", "Fitness", "#7c3aed", 9),
  category("weddings", "Weddings", "#ffffff", 10),
  category("fees", "Fees", "#ffff00", 11),
  category("apps", "Apps", "#000000", 12),
  category("uncategorized", "Uncategorized", "#94a3b8", 999),
];

interface Seed {
  id: string;
  date: string;
  amount: number;
  merchant: string;
  categoryId: string;
  account?: string;
  originalCsvName?: string;
  oneOff?: boolean;
  needsReview?: boolean;
  counts?: boolean;
  notes?: string;
}

function transaction(seed: Seed): Transaction {
  const counts = seed.counts !== false;
  const account = seed.account ?? "Harbor Checking";
  return {
    id: seed.id,
    date: seed.date,
    amount: seed.amount,
    description: seed.merchant,
    merchant: seed.merchant,
    categoryId: seed.categoryId,
    account,
    ...(seed.originalCsvName
      ? { originalCsvName: seed.originalCsvName }
      : { accountLabel: account }),
    countsTowardSpending: counts,
    exclusionReason: counts ? null : "user_excluded",
    notes: seed.notes,
    source: "manual",
    categorySource: seed.needsReview ? "bot" : seed.oneOff ? "user" : "rule",
    needsReview: seed.needsReview === true,
    oneOff: seed.oneOff === true,
    userEdited: seed.oneOff === true || seed.counts === false,
    createdAt: now,
    updatedAt: now,
  };
}

const seeds: Seed[] = [
  { id: "sep-mortgage", date: "2026-09-01", amount: 1284.16, merchant: "Northwind Mortgage", categoryId: "mortgage", account: "North Card" },
  { id: "sep-market-1", date: "2026-09-03", amount: 86.22, merchant: "Harbor Market", categoryId: "groceries", account: "Chase5515" },
  { id: "sep-market-2", date: "2026-09-04", amount: 54.1, merchant: "Harbor Market", categoryId: "groceries" },
  { id: "sep-diner", date: "2026-09-06", amount: 42.18, merchant: "Lantern Diner", categoryId: "dining" },
  { id: "sep-stream", date: "2026-09-08", amount: 15.99, merchant: "StreamBox", categoryId: "entertainment", account: "North Card" },
  { id: "sep-power", date: "2026-09-09", amount: 118.4, merchant: "City Power", categoryId: "bills" },
  { id: "sep-gym", date: "2026-09-11", amount: 72, merchant: "Harbor Gym", categoryId: "fitness" },
  { id: "sep-wedding", date: "2026-09-12", amount: 6400, merchant: "Maple Hall", categoryId: "weddings", account: "North Card", oneOff: true, notes: "One-off life event" },
  { id: "sep-loan", date: "2026-09-15", amount: 410, merchant: "Atlas Loan", categoryId: "vehicles" },
  { id: "sep-inn", date: "2026-09-18", amount: 186.4, merchant: "Weekend Inn", categoryId: "vacation", account: "North Card" },
  { id: "sep-diner-2", date: "2026-09-20", amount: 67.4, merchant: "Lantern Diner", categoryId: "dining" },
  { id: "sep-market-3", date: "2026-09-22", amount: 91.15, merchant: "Harbor Market", categoryId: "groceries" },
  { id: "sep-books", date: "2026-09-24", amount: 28, merchant: "Corner Books", categoryId: "shopping" },
  { id: "sep-fuel", date: "2026-09-28", amount: 86.4, merchant: "Fuel Stop", categoryId: "gas" },
  { id: "sep-transit", date: "2026-09-14", amount: 64, merchant: "Redline Transit", categoryId: "gas" },

  { id: "oct-mortgage", date: "2026-10-01", amount: 1284.16, merchant: "Northwind Mortgage", categoryId: "mortgage", account: "North Card" },
  { id: "oct-fuel-dup", date: "2026-10-01", amount: 86.4, merchant: "Fuel Stop", categoryId: "gas", counts: false, notes: "Duplicate of the Sep 28 Fuel Stop charge. This copy does not count toward spending." },
  { id: "oct-market", date: "2026-10-02", amount: 102.44, merchant: "Harbor Market", categoryId: "groceries" },
  { id: "oct-paper", date: "2026-10-04", amount: 11, merchant: "Paper Club", categoryId: "apps", account: "North Card" },
  { id: "oct-diner", date: "2026-10-05", amount: 88.2, merchant: "Lantern Diner", categoryId: "dining" },
  { id: "oct-stream", date: "2026-10-08", amount: 15.99, merchant: "StreamBox", categoryId: "entertainment", account: "North Card" },
  { id: "oct-power", date: "2026-10-09", amount: 124.1, merchant: "City Power", categoryId: "bills" },
  { id: "oct-gym", date: "2026-10-11", amount: 72, merchant: "Harbor Gym", categoryId: "fitness" },
  { id: "oct-hotel", date: "2026-10-12", amount: 1680, merchant: "Oak & Pine Hotel", categoryId: "vacation", account: "North Card" },
  { id: "oct-shop", date: "2026-10-13", amount: 214.5, merchant: "Trail Outfitters", categoryId: "shopping", account: "North Card" },
  { id: "oct-loan", date: "2026-10-15", amount: 410, merchant: "Atlas Loan", categoryId: "vehicles" },
  { id: "oct-buyout", date: "2026-10-16", amount: 8500, merchant: "Atlas Motors", categoryId: "vehicles", account: "Harbor Checking", oneOff: true, notes: "Lease buyout — one-off life event" },
  { id: "oct-diner-2", date: "2026-10-18", amount: 126.4, merchant: "Lantern Diner", categoryId: "dining" },
  { id: "oct-market-2", date: "2026-10-20", amount: 73.88, merchant: "Harbor Market", categoryId: "groceries" },
  { id: "oct-fee", date: "2026-10-22", amount: 12, merchant: "County Fees", categoryId: "fees" },
  { id: "oct-transit", date: "2026-10-24", amount: 58, merchant: "Redline Transit", categoryId: "gas" },
  { id: "oct-cafe", date: "2026-10-28", amount: 54.22, merchant: "Bramble Cafe", categoryId: "dining" },
  { id: "oct-cafe-late", date: "2026-10-30", amount: 640, merchant: "Bramble Cafe", categoryId: "dining" },

  { id: "nov-mortgage", date: "2026-11-01", amount: 1284.16, merchant: "Northwind Mortgage", categoryId: "mortgage", account: "North Card" },
  { id: "nov-market", date: "2026-11-02", amount: 96.4, merchant: "Harbor Market", categoryId: "groceries" },
  { id: "nov-paper", date: "2026-11-04", amount: 11, merchant: "Paper Club", categoryId: "apps", account: "North Card" },
  { id: "nov-diner", date: "2026-11-05", amount: 73.15, merchant: "Lantern Diner", categoryId: "dining" },
  { id: "nov-review-market", date: "2026-11-06", amount: 3.18, merchant: "Corner Market", categoryId: "shopping", needsReview: true, notes: "Flagged at ingest — confirm this category." },
  { id: "nov-market-2", date: "2026-11-08", amount: 61.2, merchant: "Harbor Market", categoryId: "groceries" },
  { id: "nov-power", date: "2026-11-09", amount: 121.55, merchant: "City Power", categoryId: "bills" },
  { id: "nov-gym", date: "2026-11-11", amount: 96, merchant: "Harbor Gym", categoryId: "fitness" },
  { id: "nov-hotel", date: "2026-11-12", amount: 980, merchant: "Oak & Pine Hotel", categoryId: "vacation", account: "North Card" },
  { id: "nov-transit", date: "2026-11-14", amount: 44.8, merchant: "Redline Transit", categoryId: "gas" },
  { id: "nov-show", date: "2026-11-15", amount: 75, merchant: "Night Window", categoryId: "entertainment", account: "North Card" },
  { id: "nov-diner-2", date: "2026-11-16", amount: 118.6, merchant: "Lantern Diner", categoryId: "dining" },
  { id: "nov-gift", date: "2026-11-18", amount: 46, merchant: "Field Day", categoryId: "weddings" },
  { id: "nov-clerk", date: "2026-11-19", amount: 18, merchant: "County Clerk", categoryId: "bills", needsReview: true, notes: "Flagged at ingest — confirm this category." },
  { id: "nov-market-3", date: "2026-11-21", amount: 88.14, merchant: "Harbor Market", categoryId: "groceries" },
  { id: "nov-loan", date: "2026-11-22", amount: 410, merchant: "Atlas Loan", categoryId: "vehicles" },
  { id: "nov-cafe", date: "2026-11-24", amount: 92.4, merchant: "Bramble Cafe", categoryId: "dining" },
  { id: "nov-shop", date: "2026-11-26", amount: 64, merchant: "Trail Outfitters", categoryId: "shopping", account: "North Card" },
  { id: "nov-app", date: "2026-11-27", amount: 6.99, merchant: "Pocket Tools", categoryId: "apps", account: "AppleCard" },
  { id: "nov-csv", date: "2026-11-28", amount: 22.4, merchant: "Corner Market", categoryId: "groceries", account: "", originalCsvName: "Chase1057_Activity.csv" },
  { id: "nov-diner-3", date: "2026-11-29", amount: 38.5, merchant: "Lantern Diner", categoryId: "dining" },
  { id: "ly-grocer", date: "2025-11-08", amount: 420, merchant: "Linden Grocer", categoryId: "groceries" },
  { id: "ly-heat", date: "2025-11-12", amount: 180, merchant: "Linden Heat", categoryId: "bills" },
  { id: "old-press", date: "2024-12-04", amount: 36, merchant: "Winter Press", categoryId: "shopping" },
];

export const previewTransactions: Transaction[] = seeds.map(transaction);

export async function seedPreviewLedger(): Promise<void> {
  const dexie = getDexie();
  if (dexie.name !== IGNITE_PREVIEW_DB_NAME) {
    throw new Error("Preview seed refused to touch the shared ledger");
  }
  await dexie.transaction(
    "rw",
    dexie.transactions,
    dexie.categories,
    async () => {
      await dexie.transactions.clear();
      await dexie.categories.clear();
      await dexie.categories.bulkPut(previewCategories);
      await dexie.transactions.bulkPut(previewTransactions);
    }
  );
}
