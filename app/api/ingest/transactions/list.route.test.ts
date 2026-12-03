import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  createMemoryFirestore,
  type MemoryFirestore,
} from "@/test/memory-firestore";
import { resetIngestRateLimit } from "@/lib/ingest/auth";

let mem: MemoryFirestore;

vi.mock("@/lib/firebase/admin", () => ({
  isAdminConfigured: () => true,
  getAdminFirestore: () => {
    const db = (globalThis as { __igniteMem?: MemoryFirestore }).__igniteMem;
    if (!db) throw new Error("memory firestore is not installed");
    return db;
  },
}));

afterEach(() => {
  delete process.env.INGEST_TOKEN;
  delete process.env.INGEST_UID;
  resetIngestRateLimit();
});

beforeEach(() => {
  mem = createMemoryFirestore();
  (globalThis as { __igniteMem?: MemoryFirestore }).__igniteMem = mem;
  resetIngestRateLimit();
  process.env.INGEST_TOKEN = "test-token";
  process.env.INGEST_UID = "test-uid";
  mem.put("users/test-uid/categories/tickets", {
    name: "Tickets",
    color: "#0ea5e9",
    sortOrder: 3,
    countsTowardSpending: true,
    createdAt: 1,
    updatedAt: 1,
  });
  mem.put("users/test-uid/transactions/seat", {
    date: "2026-11-08",
    amount: 80,
    description: "SeatGeek",
    merchant: "SeatGeek",
    notes: "Glazers",
    categoryId: "tickets",
    account: "Chase",
    accountLabel: "Chase 5515",
    countsTowardSpending: true,
    exclusionReason: null,
    needsReview: false,
    oneOff: false,
    createdAt: 1,
    updatedAt: 1,
  });
});

describe("GET /api/ingest/transactions month", () => {
  it("stays 200-shaped and includes notes", async () => {
    const { GET } = await import("@/app/api/ingest/transactions/route");
    const res = await GET(
      new NextRequest("http://localhost/api/ingest/transactions?month=2026-11", {
        headers: { authorization: "Bearer test-token" },
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.month).toBe("2026-11");
    expect(body.truncated).toBe(false);
    expect(body.totals.spending).toBe(80);
    expect(body.transactions).toHaveLength(1);
    expect(body.transactions[0]).toMatchObject({
      id: "seat",
      date: "2026-11-08",
      amount: 80,
      category: "Tickets",
      categoryId: "tickets",
      spending: 80,
      description: "SeatGeek",
      merchant: "SeatGeek",
      account: "Chase 5515",
      needsReview: false,
      oneOff: false,
      notes: "Glazers",
      pending: false,
      userEdited: false,
      reimbursable: false,
      exclusionReason: null,
      countsTowardSpending: true,
    });

    const unknown = await GET(
      new NextRequest(
        "http://localhost/api/ingest/transactions?month=2026-11&category=Nope",
        { headers: { authorization: "Bearer test-token" } }
      )
    );
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "Unknown category" });
  });
});
