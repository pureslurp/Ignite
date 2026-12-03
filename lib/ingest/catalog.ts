import { getAdminFirestore } from "@/lib/firebase/admin";
import { UNCATEGORIZED_ID } from "@/lib/constants";
import type {
  CreateCategoryInput,
  CreateRuleInput,
  UpdateCategoryInput,
  UpdateRuleInput,
} from "@/lib/ingest/schemas";
import { commitApiWrite, type MutationOptions } from "@/lib/ingest/write";
import type { Category, ImportRule, ImportRuleAction } from "@/types";

export const DEFAULT_INGEST_CATEGORY_COLOR = "#0ea5e9";

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function resolveColor(
  color: string | undefined,
  fallback: string
): { ok: true; color: string } | { ok: false; error: string } {
  if (color === undefined) return { ok: true, color: fallback };
  const trimmed = color.trim();
  if (!HEX_COLOR.test(trimmed)) return { ok: false, error: "color must be #rrggbb" };
  return { ok: true, color: trimmed };
}

export type IngestOutcome<T> =
  | { ok: true; status: 200; body: T }
  | { ok: false; status: 400 | 404 | 409; body: Record<string, unknown> };

export function categoryFromDoc(
  id: string,
  data: Record<string, unknown>
): Category {
  return {
    id,
    name: String(data.name ?? ""),
    color: String(data.color ?? "#888"),
    sortOrder: Number(data.sortOrder ?? 0),
    countsTowardSpending: data.countsTowardSpending !== false,
    createdAt: Number(data.createdAt ?? 0),
    updatedAt: Number(data.updatedAt ?? 0),
  };
}

export function ruleFromDoc(id: string, data: Record<string, unknown>): ImportRule {
  return {
    id,
    priority: Number(data.priority ?? 0),
    pattern: String(data.pattern ?? ""),
    matchType: (data.matchType as ImportRule["matchType"]) ?? "contains",
    ...(data.matchAmount != null ? { matchAmount: Number(data.matchAmount) } : {}),
    action: data.action as ImportRule["action"],
    createdAt: Number(data.createdAt ?? 0),
    updatedAt: Number(data.updatedAt ?? 0),
  };
}

function userRoot(uid: string) {
  return getAdminFirestore().collection("users").doc(uid);
}

export async function loadCategories(uid: string): Promise<Category[]> {
  const snap = await userRoot(uid).collection("categories").get();
  return snap.docs.map((d) =>
    categoryFromDoc(d.id, d.data() as Record<string, unknown>)
  );
}

export async function loadRules(uid: string): Promise<ImportRule[]> {
  const snap = await userRoot(uid).collection("importRules").get();
  return snap.docs.map((d) =>
    ruleFromDoc(d.id, d.data() as Record<string, unknown>)
  );
}

/** Same JSON as GET /api/ingest/config. */
export async function readIngestConfig(uid: string) {
  const user = userRoot(uid);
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

  return {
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
  };
}

function normName(name: string): string {
  return name.trim().toLowerCase();
}

function isUncategorizedName(name: string): boolean {
  return normName(name) === "uncategorized";
}

function categoryData(cat: Category): Record<string, unknown> {
  return {
    name: cat.name,
    color: cat.color,
    sortOrder: cat.sortOrder,
    countsTowardSpending: cat.countsTowardSpending,
    createdAt: cat.createdAt,
    updatedAt: cat.updatedAt,
  };
}

function ruleData(rule: ImportRule): Record<string, unknown> {
  return {
    priority: rule.priority,
    pattern: rule.pattern,
    matchType: rule.matchType,
    action: rule.action,
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
    ...(rule.matchAmount !== undefined ? { matchAmount: rule.matchAmount } : {}),
  };
}

export function actionCategoryId(action: ImportRuleAction): string | null {
  if (action.type === "exclude_spending") return null;
  return action.categoryId;
}

export function validateRule(
  rule: Pick<ImportRule, "pattern" | "matchType" | "action">,
  categories: Category[]
): string | null {
  if (rule.pattern.length > 200) return "pattern must be at most 200 characters";
  if (rule.matchType === "regex") {
    try {
      new RegExp(rule.pattern);
    } catch {
      return "pattern is not a valid regex";
    }
  }
  const categoryId = actionCategoryId(rule.action);
  if (categoryId && !categories.some((c) => c.id === categoryId)) {
    return "Unknown categoryId";
  }
  return null;
}

export async function createCategory(
  uid: string,
  input: CreateCategoryInput,
  options: MutationOptions
): Promise<
  IngestOutcome<{ id: string; dryRun: boolean; category: Category }>
> {
  const now = options.now ?? Date.now();
  const dryRun = input.dryRun === true;
  const categories = await loadCategories(uid);
  const name = input.name.trim();
  if (isUncategorizedName(name)) {
    const reserved = categories.some(
      (c) => c.id === UNCATEGORIZED_ID || isUncategorizedName(c.name)
    );
    if (reserved) {
      return {
        ok: false,
        status: 400,
        body: { error: "Uncategorized already exists" },
      };
    }
  }
  if (categories.some((c) => normName(c.name) === normName(name))) {
    return {
      ok: false,
      status: 400,
      body: { error: "A category with that name already exists" },
    };
  }
  const color = resolveColor(input.color, DEFAULT_INGEST_CATEGORY_COLOR);
  if (!color.ok) return { ok: false, status: 400, body: { error: color.error } };
  const sortOrder =
    categories.reduce((max, c) => Math.max(max, c.sortOrder), 0) + 1;
  const category: Category = {
    id: (options.createId ?? (() => crypto.randomUUID()))(),
    name,
    color: color.color,
    sortOrder,
    countsTowardSpending: input.countsTowardSpending !== false,
    createdAt: now,
    updatedAt: now,
  };
  await commitApiWrite(
    uid,
    options.source,
    "create_category",
    category.id,
    dryRun,
    now,
    (batch, user) => {
      batch.set(user.collection("categories").doc(category.id), categoryData(category));
    }
  );
  return { ok: true, status: 200, body: { id: category.id, dryRun, category } };
}

export async function updateCategory(
  uid: string,
  id: string,
  input: UpdateCategoryInput,
  options: MutationOptions
): Promise<
  IngestOutcome<{ id: string; dryRun: boolean; before: Category; after: Category }>
> {
  const now = options.now ?? Date.now();
  const dryRun = input.dryRun === true;
  if (
    input.name === undefined &&
    input.color === undefined &&
    input.countsTowardSpending === undefined
  ) {
    return { ok: false, status: 400, body: { error: "No fields to update" } };
  }
  const categories = await loadCategories(uid);
  const existing = categories.find((c) => c.id === id);
  if (!existing) {
    return { ok: false, status: 404, body: { error: "Not found" } };
  }
  if (
    id === UNCATEGORIZED_ID &&
    input.name !== undefined &&
    input.name.trim() !== existing.name.trim()
  ) {
    return {
      ok: false,
      status: 400,
      body: { error: "Cannot rename Uncategorized" },
    };
  }
  if (
    id === UNCATEGORIZED_ID &&
    input.countsTowardSpending !== undefined &&
    input.countsTowardSpending !== existing.countsTowardSpending
  ) {
    return {
      ok: false,
      status: 400,
      body: { error: "Cannot change countsTowardSpending on Uncategorized" },
    };
  }
  const color = resolveColor(input.color, existing.color);
  if (!color.ok) return { ok: false, status: 400, body: { error: color.error } };
  const name = input.name?.trim() ?? existing.name;
  if (
    categories.some((c) => c.id !== id && normName(c.name) === normName(name))
  ) {
    return {
      ok: false,
      status: 400,
      body: { error: "A category with that name already exists" },
    };
  }
  const after: Category = {
    ...existing,
    name,
    color: color.color,
    countsTowardSpending:
      input.countsTowardSpending !== undefined
        ? input.countsTowardSpending
        : existing.countsTowardSpending,
    updatedAt: now,
  };
  await commitApiWrite(
    uid,
    options.source,
    "update_category",
    id,
    dryRun,
    now,
    (batch, user) => {
      batch.set(user.collection("categories").doc(id), categoryData(after));
    }
  );
  return { ok: true, status: 200, body: { id, dryRun, before: existing, after } };
}

function ruleFromCreate(
  id: string,
  input: CreateRuleInput,
  now: number
): ImportRule {
  return {
    id,
    priority: input.priority,
    pattern: input.pattern.trim(),
    matchType: input.matchType,
    ...(typeof input.matchAmount === "number"
      ? { matchAmount: input.matchAmount }
      : {}),
    action: input.action,
    createdAt: now,
    updatedAt: now,
  };
}

export async function createRule(
  uid: string,
  input: CreateRuleInput,
  options: MutationOptions
): Promise<IngestOutcome<{ id: string; dryRun: boolean; rule: ImportRule }>> {
  const now = options.now ?? Date.now();
  const dryRun = input.dryRun === true;
  const categories = await loadCategories(uid);
  const rule = ruleFromCreate(
    (options.createId ?? (() => crypto.randomUUID()))(),
    input,
    now
  );
  const invalid = validateRule(rule, categories);
  if (invalid) return { ok: false, status: 400, body: { error: invalid } };
  await commitApiWrite(
    uid,
    options.source,
    "create_rule",
    rule.id,
    dryRun,
    now,
    (batch, user) => {
      batch.set(user.collection("importRules").doc(rule.id), ruleData(rule));
    }
  );
  return { ok: true, status: 200, body: { id: rule.id, dryRun, rule } };
}

export async function updateRule(
  uid: string,
  id: string,
  input: UpdateRuleInput,
  options: MutationOptions
): Promise<
  IngestOutcome<{ id: string; dryRun: boolean; before: ImportRule; after: ImportRule }>
> {
  const now = options.now ?? Date.now();
  const dryRun = input.dryRun === true;
  if (
    input.priority === undefined &&
    input.pattern === undefined &&
    input.matchType === undefined &&
    input.matchAmount === undefined &&
    input.action === undefined
  ) {
    return { ok: false, status: 400, body: { error: "No fields to update" } };
  }
  const [rules, categories] = await Promise.all([
    loadRules(uid),
    loadCategories(uid),
  ]);
  const existing = rules.find((r) => r.id === id);
  if (!existing) {
    return { ok: false, status: 404, body: { error: "Not found" } };
  }
  const after: ImportRule = {
    ...existing,
    ...(input.priority !== undefined ? { priority: input.priority } : {}),
    ...(input.pattern !== undefined ? { pattern: input.pattern.trim() } : {}),
    ...(input.matchType !== undefined ? { matchType: input.matchType } : {}),
    ...(input.action !== undefined ? { action: input.action } : {}),
    updatedAt: now,
  };
  if (input.matchAmount === null) {
    delete after.matchAmount;
  } else if (typeof input.matchAmount === "number") {
    after.matchAmount = input.matchAmount;
  }
  const invalid = validateRule(after, categories);
  if (invalid) return { ok: false, status: 400, body: { error: invalid } };
  await commitApiWrite(
    uid,
    options.source,
    "update_rule",
    id,
    dryRun,
    now,
    (batch, user) => {
      batch.set(user.collection("importRules").doc(id), ruleData(after));
    }
  );
  return { ok: true, status: 200, body: { id, dryRun, before: existing, after } };
}

export async function deleteRule(
  uid: string,
  id: string,
  dryRun: boolean,
  options: MutationOptions
): Promise<
  IngestOutcome<{ id: string; dryRun: boolean; deleted: true; before: ImportRule }>
> {
  const now = options.now ?? Date.now();
  const rules = await loadRules(uid);
  const existing = rules.find((r) => r.id === id);
  if (!existing) {
    return { ok: false, status: 404, body: { error: "Not found" } };
  }
  await commitApiWrite(
    uid,
    options.source,
    "delete_rule",
    id,
    dryRun,
    now,
    (batch, user) => {
      batch.delete(user.collection("importRules").doc(id));
    }
  );
  return {
    ok: true,
    status: 200,
    body: { id, dryRun, deleted: true, before: existing },
  };
}
