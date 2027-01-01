"use client";

import {
  Suspense,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { chargeFromTransaction } from "@/lib/analytics/charges";
import { displayCategoryColor } from "@/lib/analytics/colors";
import { fullMonthFromDateRange } from "@/lib/analytics/category-trend";
import { drillBounds, parseTransactionDrill } from "@/lib/analytics/drill";
import { formatMoney } from "@/lib/analytics/format";
import { localToday, monthParts, parseYearMonth } from "@/lib/analytics/months";
import { CategoryMonthTrend } from "@/components/ledger/category-trend";
import { Eyebrow, PageTitle } from "@/components/ledger/chrome";
import { useHideOneOffs } from "@/components/ledger/use-hide-one-offs";
import { useAuth } from "@/components/providers/auth-provider";
import {
  useTransactions,
  useCategories,
  useImportRules,
  useUserSettingsRow,
} from "@/hooks/use-live-data";
import {
  upsertTransaction,
  deleteTransaction,
  upsertImportRule,
  saveUserSettings,
} from "@/lib/sync/sync-service";
import {
  TRANSACTION_TABLE_COLUMN_IDS,
  TRANSACTION_TABLE_COLUMN_LABELS,
  countVisibleTransactionColumns,
  mergeTransactionTableColumns,
} from "@/lib/transaction-table-columns";
import { escapeRegexChars, importRuleMatchesTransaction } from "@/lib/csv/parse";
import {
  compareTransactionSource,
  transactionSourceDisplay,
} from "@/lib/transaction-source";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle,
  Columns3,
  Split,
  StickyNote,
  Trash2,
  XCircle,
} from "lucide-react";
import type {
  Category,
  ImportRule,
  Transaction,
  TransactionTableColumnId,
} from "@/types";
import { UNCATEGORIZED_ID } from "@/lib/constants";
import { NotePreviewTooltip } from "@/components/note-preview-tooltip";
import { cn } from "@/lib/utils";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  clampSplitExcluded,
  hasActiveSplit,
  spendingAmountForTransaction,
  stripSplitFromTransaction,
  transactionCountsInTotals,
} from "@/lib/spending-amount";

type RuleMode = "none" | "exact" | "contains" | "starts_with" | "custom";

type RuleMatchChoice = ImportRule["matchType"];

type BuildImportRulePatternResult =
  | { kind: "none" }
  | { kind: "rule"; pattern: string; matchType: RuleMatchChoice }
  | { kind: "invalid"; message: string };

function buildImportRulePattern(
  mode: RuleMode,
  description: string,
  customPattern: string,
  customMatchType: RuleMatchChoice
): BuildImportRulePatternResult {
  if (mode === "none") return { kind: "none" };
  if (
    (mode === "exact" ||
      mode === "contains" ||
      mode === "starts_with") &&
    !description.trim()
  ) {
    return {
      kind: "invalid",
      message: "This transaction has no description to match.",
    };
  }
  if (mode === "exact") {
    return {
      kind: "rule",
      pattern: `^${escapeRegexChars(description)}$`,
      matchType: "regex",
    };
  }
  if (mode === "contains") {
    return { kind: "rule", pattern: description, matchType: "contains" };
  }
  if (mode === "starts_with") {
    return {
      kind: "rule",
      pattern: description,
      matchType: "starts_with",
    };
  }
  const p = customPattern.trim();
  if (!p) {
    return { kind: "invalid", message: "Enter a custom pattern." };
  }
  return { kind: "rule", pattern: p, matchType: customMatchType };
}

function nextImportRulePriority(rules: ImportRule[] | undefined): number {
  const list = rules ?? [];
  return list.length ? Math.max(...list.map((r) => r.priority)) + 1 : 0;
}

type SortKey = "date" | "description" | "source" | "category" | "amount";

const SORT_KEY_LABELS: Record<SortKey, string> = {
  date: "Date",
  description: "Description",
  source: "Source",
  category: "Category",
  amount: "Amount",
};

function withUserEdit(
  t: Transaction,
  patch: Partial<Transaction> = {}
): Transaction {
  return {
    ...t,
    ...patch,
    userEdited: true,
    updatedAt: Date.now(),
  };
}

/**
 * Recategorizing clears a previous exclusion (card payment, reimbursable, …)
 * so the row follows the new category. A non-spending category stays excluded.
 */
function categoryAssignment(
  categoryId: string | null,
  cat: Category | undefined
): Pick<
  Transaction,
  | "categoryId"
  | "countsTowardSpending"
  | "exclusionReason"
  | "reimbursable"
  | "needsReview"
  | "categorySource"
> {
  const counts = cat?.countsTowardSpending ?? true;
  return {
    categoryId,
    countsTowardSpending: counts,
    exclusionReason: counts
      ? null
      : cat?.name.trim().toLowerCase() === "transfer"
        ? "transfer"
        : "investment",
    reimbursable: false,
    needsReview: false,
    categorySource: "user",
  };
}

function TransactionFlags({ t }: { t: Transaction }) {
  const flags: string[] = [];
  if (t.pending) flags.push("Pending");
  if (t.needsReview) flags.push("Needs review");
  if (t.exclusionReason === "reimbursable" || (t.reimbursable && !t.exclusionReason)) {
    flags.push("Reimbursable");
  }
  if (t.exclusionReason === "card_payment") flags.push("Card payment");
  if (t.exclusionReason === "income_credit") flags.push("Credit");
  if (t.exclusionReason === "transfer") flags.push("Transfer");
  if (t.exclusionReason === "investment") flags.push("Investment");
  if (t.exclusionReason === "user_excluded") flags.push("Excluded");
  if (t.oneOff) flags.push("One-off");
  if (!flags.length) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {flags.map((label) => (
        <Badge key={label} variant="secondary">
          {label}
        </Badge>
      ))}
    </span>
  );
}

function categoryLabel(
  t: Transaction,
  catMap: Map<string, { name: string }>
): string {
  const id = t.categoryId;
  if (!id || id === UNCATEGORIZED_ID) return "Uncategorized";
  return catMap.get(id)?.name ?? id;
}

/**
 * One select per row: mounting every category option for every row makes the table
 * huge. We only mount SelectContent while this row's list is open.
 */
const TransactionCategorySelect = memo(function TransactionCategorySelect({
  txId,
  categoryId,
  catMap,
  categoryOptions,
  categoriesReady,
  onSelectId,
  triggerClassName,
}: {
  txId: string;
  categoryId: string | null;
  catMap: Map<string, { name: string }>;
  categoryOptions: Category[];
  categoriesReady: boolean;
  onSelectId: (txId: string, value: string) => void;
  triggerClassName: string;
}) {
  const value =
    !categoryId || categoryId === UNCATEGORIZED_ID ? "none" : categoryId;

  return (
    <Select
      value={value}
      onValueChange={(v) => onSelectId(txId, v ?? "none")}
      /**
       * `modal` locks scroll and blocks outside pointers; inside a virtualized
       * scroll area that fights dismiss + reopen. Unmounting `SelectContent`
       * when "closed" also broke Base UI’s item map — keep content mounted.
       */
      modal={false}
    >
      <SelectTrigger className={triggerClassName}>
        <SelectValue placeholder="Category">
          {(val: string | null) => {
            if (val === "none" || val == null) {
              return "Uncategorized";
            }
            if (!categoriesReady) {
              return "…";
            }
            return catMap.get(val)?.name ?? "Unknown category";
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">Uncategorized</SelectItem>
        {categoryOptions.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            {c.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
});

/** Notes draft lives here so typing does not re-render the full transactions table. */
function TransactionNotesDialog({
  tx,
  onClose,
  catMap,
  userUid,
  transactions,
}: {
  tx: Transaction | null;
  onClose: () => void;
  catMap: Map<string, { name: string }>;
  userUid: string | undefined;
  transactions: Transaction[] | undefined;
}) {
  const [draft, setDraft] = useState("");
  const [oneOff, setOneOff] = useState(false);
  const [saving, setSaving] = useState(false);
  const open = tx !== null;

  useEffect(() => {
    if (!tx) {
      setDraft("");
      setOneOff(false);
      return;
    }
    setDraft(tx.notes ?? "");
    setOneOff(tx.oneOff === true);
  }, [tx]);

  async function handleSave() {
    if (!userUid || !tx) return;
    const latest = transactions?.find((x) => x.id === tx.id) ?? tx;
    const trimmed = draft.trim();
    setSaving(true);
    try {
      await upsertTransaction(
        userUid,
        withUserEdit(latest, { notes: trimmed || undefined, oneOff })
      );
      toast.success("Saved");
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent
        className="w-[calc(100vw-2rem)] max-w-lg"
        showCloseButton={!saving}
      >
        <DialogHeader>
          <DialogTitle>Transaction details</DialogTitle>
          <DialogDescription>
            Notes are saved with this transaction and sync to your devices.
          </DialogDescription>
        </DialogHeader>
        {tx && (
          <div className="space-y-4">
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <p className="text-muted-foreground text-xs">Date</p>
                <p className="tabular-nums">{tx.date}</p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">Amount (charge)</p>
                <p className="tabular-nums">${tx.amount.toFixed(2)}</p>
              </div>
            </div>
            {tx.countsTowardSpending && hasActiveSplit(tx) ? (
              <div className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <p className="text-muted-foreground text-xs">
                    Reimbursed (not counted)
                  </p>
                  <p className="tabular-nums">
                    $
                    {clampSplitExcluded(
                      tx.amount,
                      tx.splitExcludedAmount
                    ).toFixed(2)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">
                    Counts as your spending
                  </p>
                  <p className="tabular-nums">
                    ${spendingAmountForTransaction(tx).toFixed(2)}
                  </p>
                </div>
              </div>
            ) : null}
            <div>
              <p className="text-muted-foreground text-xs">Description</p>
              <p className="font-mono text-[13px] leading-relaxed break-words">
                {tx.description}
              </p>
              <TransactionFlags t={tx} />
            </div>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <p className="text-muted-foreground text-xs">Category</p>
                <p>{categoryLabel(tx, catMap)}</p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">Account</p>
                <p className="truncate">{tx.account || "—"}</p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-muted-foreground text-xs">
                  Counts toward spending
                </p>
                <p>
                  {tx.countsTowardSpending ? "Yes" : "No — excluded"}
                </p>
              </div>
            </div>
            <label className="flex items-start gap-3 rounded-xl border border-border bg-muted/40 px-3 py-2.5">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-[#D63E0F]"
                checked={oneOff}
                disabled={saving}
                onChange={(event) => setOneOff(event.target.checked)}
              />
              <span>
                <span className="block text-sm font-semibold">One-off life event</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Left out of typical spending and comparisons. This is a user
                  edit, so a later ingest will not overwrite it. The amount
                  alone never sets this.
                </span>
              </span>
            </label>
            <div className="space-y-2">
              <Label htmlFor="tx-notes">Notes</Label>
              <Textarea
                id="tx-notes"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Add a note…"
                rows={4}
                disabled={saving}
                className="min-h-[100px] resize-y"
              />
            </div>
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function compareForSort(
  a: Transaction,
  b: Transaction,
  sortKey: SortKey,
  sortDir: "asc" | "desc",
  catMap: Map<string, { name: string }>
): number {
  let cmp = 0;
  switch (sortKey) {
    case "date":
      cmp = a.date.localeCompare(b.date);
      break;
    case "description":
      cmp = a.description.localeCompare(b.description, undefined, {
        sensitivity: "base",
      });
      break;
    case "source":
      cmp = compareTransactionSource(a, b);
      break;
    case "category":
      cmp = categoryLabel(a, catMap).localeCompare(
        categoryLabel(b, catMap),
        undefined,
        { sensitivity: "base" }
      );
      break;
    case "amount":
      cmp = a.amount - b.amount;
      break;
    default:
      break;
  }
  return sortDir === "asc" ? cmp : -cmp;
}

function SortableHead({
  label,
  columnKey,
  sortKey,
  sortDir,
  onSort,
  className,
  align = "start",
}: {
  label: string;
  columnKey: SortKey;
  sortKey: SortKey;
  sortDir: "asc" | "desc";
  onSort: (k: SortKey) => void;
  className?: string;
  align?: "start" | "end";
}) {
  const active = sortKey === columnKey;
  return (
    <TableHead className={className}>
      <div
        className={cn(
          align === "end" && "flex justify-end",
          align === "start" && "-ml-1"
        )}
      >
        <button
          type="button"
          className={cn(
            "inline-flex max-w-full items-center gap-1 rounded-md px-1 py-0.5 font-medium hover:bg-muted/80",
            align === "end" ? "text-right" : "text-left",
            active && "text-foreground"
          )}
          onClick={() => onSort(columnKey)}
          aria-sort={
            active
              ? sortDir === "asc"
                ? "ascending"
                : "descending"
              : "none"
          }
        >
          <span className="min-w-0 truncate">{label}</span>
          {active ? (
            sortDir === "asc" ? (
              <ArrowUp className="size-3.5 shrink-0 opacity-70" aria-hidden />
            ) : (
              <ArrowDown className="size-3.5 shrink-0 opacity-70" aria-hidden />
            )
          ) : (
            <ArrowUpDown className="size-3.5 shrink-0 opacity-35" aria-hidden />
          )}
        </button>
      </div>
    </TableHead>
  );
}

/** Long rule labels + full transaction description; override Select value line-clamp. */
const ruleDialogSelectTriggerClass =
  "h-auto min-h-9 w-full max-w-full py-2 text-left whitespace-normal [&_[data-slot=select-value]]:line-clamp-none [&_[data-slot=select-value]]:whitespace-normal [&_[data-slot=select-value]]:text-left";

function TransactionsPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user } = useAuth();
  const [hideOneOffs] = useHideOneOffs();
  const today = localToday();
  const transactions = useTransactions();
  const categories = useCategories();
  const importRules = useImportRules();
  const settingsRow = useUserSettingsRow();
  const txColumns = useMemo(
    () => mergeTransactionTableColumns(settingsRow?.transactionTableColumns),
    [settingsRow?.transactionTableColumns]
  );
  const tableColSpan = 1 + countVisibleTransactionColumns(txColumns);

  const initialDrill = parseTransactionDrill(searchParams);
  const initialBounds = drillBounds(initialDrill);

  const [search, setSearch] = useState("");
  const [filterSpend, setFilterSpend] = useState<"all" | "spending" | "excluded">(
    initialDrill.needsReview || initialDrill.spend === "all"
      ? "all"
      : initialDrill.spend === "excluded"
        ? "excluded"
        : "spending"
  );
  const [filterNeedsReview, setFilterNeedsReview] = useState(
    initialDrill.needsReview
  );
  const [filterMerchant, setFilterMerchant] = useState(initialDrill.merchant ?? "");
  const [filterOneOff, setFilterOneOff] = useState(initialDrill.oneOff);
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [filterCategoryId, setFilterCategoryId] = useState<string>("all");
  const [filterDateFrom, setFilterDateFrom] = useState(
    initialBounds && initialBounds.from !== "0000-01-01" ? initialBounds.from : ""
  );
  const [filterDateTo, setFilterDateTo] = useState(
    initialBounds && initialBounds.to !== "9999-12-31" ? initialBounds.to : ""
  );
  const [filterAmountMin, setFilterAmountMin] = useState("");
  const [filterAmountMax, setFilterAmountMax] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [excludeDialogOpen, setExcludeDialogOpen] = useState(false);
  const [pendingExclude, setPendingExclude] = useState<Transaction | null>(
    null
  );
  const [excludeRuleMode, setExcludeRuleMode] = useState<RuleMode>("none");
  const [customPattern, setCustomPattern] = useState("");
  const [customMatchType, setCustomMatchType] =
    useState<RuleMatchChoice>("contains");
  const [applyRuleToExisting, setApplyRuleToExisting] = useState(false);
  /** When creating a rule, also require the same dollar amount as this transaction. */
  const [excludeRuleRequireAmount, setExcludeRuleRequireAmount] =
    useState(false);
  const [excludeNoteDraft, setExcludeNoteDraft] = useState("");
  const [excludeSubmitting, setExcludeSubmitting] = useState(false);

  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [pendingCategory, setPendingCategory] = useState<{
    tx: Transaction;
    newCategoryId: string;
  } | null>(null);
  const [categoryRuleMode, setCategoryRuleMode] = useState<RuleMode>("none");
  const [categoryCustomPattern, setCategoryCustomPattern] = useState("");
  const [categoryCustomMatchType, setCategoryCustomMatchType] =
    useState<RuleMatchChoice>("contains");
  const [categoryApplyExisting, setCategoryApplyExisting] = useState(false);
  const [categoryRuleRequireAmount, setCategoryRuleRequireAmount] =
    useState(false);
  const [categorySubmitting, setCategorySubmitting] = useState(false);

  const [detailTx, setDetailTx] = useState<Transaction | null>(null);

  const [splitDialogTx, setSplitDialogTx] = useState<Transaction | null>(null);
  const [splitExcludedInput, setSplitExcludedInput] = useState("");
  const [splitSaving, setSplitSaving] = useState(false);

  /** After picking a category, show Add rule for this row for 5s. */
  const [categoryRuleHint, setCategoryRuleHint] = useState<{
    txId: string;
    categoryId: string;
  } | null>(null);
  const categoryRuleHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  /** Keep row visible ~5s after categorizing so filters (e.g. Uncategorized) don’t hide it before Add rule */
  const [lingerRowIds, setLingerRowIds] = useState<Set<string>>(
    () => new Set()
  );
  const lingerTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );

  function clearCategoryRuleHintTimer() {
    if (categoryRuleHintTimerRef.current != null) {
      clearTimeout(categoryRuleHintTimerRef.current);
      categoryRuleHintTimerRef.current = null;
    }
  }

  function scheduleCategoryRowLinger(txId: string) {
    const prevTimer = lingerTimersRef.current.get(txId);
    if (prevTimer != null) clearTimeout(prevTimer);
    setLingerRowIds((prev) => new Set(prev).add(txId));
    const tid = setTimeout(() => {
      setLingerRowIds((prev) => {
        const next = new Set(prev);
        next.delete(txId);
        return next;
      });
      lingerTimersRef.current.delete(txId);
    }, 5000);
    lingerTimersRef.current.set(txId, tid);
  }

  useEffect(() => () => clearCategoryRuleHintTimer(), []);

  useEffect(
    () => () => {
      for (const t of lingerTimersRef.current.values()) clearTimeout(t);
      lingerTimersRef.current.clear();
    },
    []
  );

  const drillKey = searchParams.toString();
  useEffect(() => {
    const drill = parseTransactionDrill(searchParams);
    const bounds = drillBounds(drill);
    const hasDates = Boolean(drill.month || drill.from || drill.to);
    setFilterDateFrom(
      hasDates && bounds && bounds.from !== "0000-01-01" ? bounds.from : ""
    );
    setFilterDateTo(
      hasDates && bounds && bounds.to !== "9999-12-31" ? bounds.to : ""
    );
    setFilterMerchant(drill.merchant ?? "");
    setFilterNeedsReview(drill.needsReview);
    setFilterOneOff(drill.oneOff);
    if (drill.spend) setFilterSpend(drill.spend);
    else if (drill.needsReview) setFilterSpend("all");

    const raw = searchParams.get("category");
    if (raw == null || raw.trim() === "") {
      setFilterCategoryId("all");
      return;
    }
    const v = raw.trim();
    if (v === "all" || v === "none") {
      setFilterCategoryId(v);
      return;
    }
    const byId = categories?.find((category) => category.id === v);
    if (byId) {
      setFilterCategoryId(byId.id);
      return;
    }
    const byName = categories?.find(
      (category) => category.name.toLowerCase() === v.toLowerCase()
    );
    if (byName) {
      setFilterCategoryId(byName.id);
      return;
    }
    if (categories) setFilterCategoryId(v);
  }, [drillKey, categories, searchParams]);

  const catMap = useMemo(
    () => new Map(categories?.map((c) => [c.id, c]) ?? []),
    [categories]
  );

  const categoryOptions = useMemo(
    () => categories?.filter((c) => c.id !== UNCATEGORIZED_ID) ?? [],
    [categories]
  );

  function handleSortClick(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(
        key === "date" || key === "amount" ? "desc" : "asc"
      );
    }
  }

  const filtered = useMemo(() => {
    if (!transactions) return [];
    const minAmt = parseFloat(filterAmountMin);
    const maxAmt = parseFloat(filterAmountMax);
    const hasMin = filterAmountMin.trim() !== "" && !Number.isNaN(minAmt);
    const hasMax = filterAmountMax.trim() !== "" && !Number.isNaN(maxAmt);

    function matchesNonCategory(t: Transaction): boolean {
      /** Row is "pinned" briefly after a category change so it stays visible even if
       * the new category toggles `countsTowardSpending` (e.g. Parking) under Spending-only,
       * or clears category under Excluded-only — same as category-filter linger below. */
      const linger = lingerRowIds.has(t.id);
      if (!linger) {
        if (filterSpend === "spending" && !transactionCountsInTotals(t)) return false;
        if (filterSpend === "excluded" && transactionCountsInTotals(t)) return false;
        if (filterNeedsReview && !t.needsReview) return false;
        if (filterOneOff && t.oneOff !== true) return false;
      }
      if (filterMerchant.trim()) {
        const q = filterMerchant.trim().toLowerCase();
        const hay = `${t.merchant ?? ""} ${t.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        const hay = `${t.description} ${t.merchant ?? ""} ${t.notes ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterDateFrom && t.date < filterDateFrom) return false;
      if (filterDateTo && t.date > filterDateTo) return false;
      if (hasMin && t.amount < minAmt) return false;
      if (hasMax && t.amount > maxAmt) return false;
      return true;
    }

    function matchesCategory(t: Transaction): boolean {
      if (filterCategoryId === "all") return true;
      const cid = t.categoryId;
      if (filterCategoryId === "none") {
        if (cid && cid !== UNCATEGORIZED_ID) return false;
      } else if (cid !== filterCategoryId) {
        return false;
      }
      return true;
    }

    const rows = transactions.filter((t) => {
      if (!matchesNonCategory(t)) return false;
      if (matchesCategory(t)) return true;
      if (lingerRowIds.has(t.id)) return true;
      return false;
    });

    rows.sort((a, b) =>
      compareForSort(a, b, sortKey, sortDir, catMap)
    );
    return rows;
  }, [
    transactions,
    search,
    filterSpend,
    filterNeedsReview,
    filterOneOff,
    filterMerchant,
    filterCategoryId,
    filterDateFrom,
    filterDateTo,
    filterAmountMin,
    filterAmountMax,
    sortKey,
    sortDir,
    catMap,
    lingerRowIds,
  ]);

  const tableScrollParentRef = useRef<HTMLDivElement>(null);
  const mobileScrollParentRef = useRef<HTMLDivElement>(null);

  const rowVirtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => tableScrollParentRef.current,
    estimateSize: () => 56,
    overscan: 12,
    getItemKey: (index) => filtered[index]?.id ?? index,
  });

  const mobileVirtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => mobileScrollParentRef.current,
    estimateSize: () => 200,
    overscan: 6,
    getItemKey: (index) => filtered[index]?.id ?? index,
  });

  const listScrollResetKey = useMemo(
    () =>
      `${sortKey}\0${sortDir}\0${search}\0${filterSpend}\0${filterNeedsReview}\0${filterOneOff}\0${filterMerchant}\0${filterCategoryId}\0${filterDateFrom}\0${filterDateTo}\0${filterAmountMin}\0${filterAmountMax}`,
    [
      sortKey,
      sortDir,
      search,
      filterSpend,
      filterNeedsReview,
      filterOneOff,
      filterMerchant,
      filterCategoryId,
      filterDateFrom,
      filterDateTo,
      filterAmountMin,
      filterAmountMax,
    ]
  );

  const rowVirtualizerRef = useRef(rowVirtualizer);
  rowVirtualizerRef.current = rowVirtualizer;
  const mobileVirtualizerRef = useRef(mobileVirtualizer);
  mobileVirtualizerRef.current = mobileVirtualizer;

  useEffect(() => {
    rowVirtualizerRef.current.scrollToOffset(0);
    mobileVirtualizerRef.current.scrollToOffset(0);
  }, [listScrollResetKey]);

  const desktopVirtualItems = rowVirtualizer.getVirtualItems();
  const desktopPadTop =
    desktopVirtualItems.length > 0 ? desktopVirtualItems[0]!.start : 0;
  const desktopPadBottom =
    desktopVirtualItems.length > 0
      ? rowVirtualizer.getTotalSize() -
        desktopVirtualItems[desktopVirtualItems.length - 1]!.end
      : 0;

  function openExcludeDialog(t: Transaction) {
    setPendingExclude(t);
    setExcludeRuleMode("none");
    setCustomPattern(t.description);
    setCustomMatchType("contains");
    setApplyRuleToExisting(false);
    setExcludeRuleRequireAmount(false);
    setExcludeNoteDraft(t.notes ?? "");
    setExcludeDialogOpen(true);
  }

  function closeExcludeDialog() {
    setExcludeDialogOpen(false);
    setPendingExclude(null);
    setExcludeNoteDraft("");
  }

  async function confirmExcludeFromDialog() {
    if (!user || !pendingExclude) return;
    const t = pendingExclude;
    const desc = t.description;

    const built = buildImportRulePattern(
      excludeRuleMode,
      desc,
      customPattern,
      customMatchType
    );
    if (excludeRuleMode !== "none") {
      if (built.kind === "invalid") {
        toast.error(built.message);
        return;
      }
    }

    setExcludeSubmitting(true);
    try {
      let newRule: ImportRule | null = null;

      if (excludeRuleMode !== "none" && built.kind === "rule") {
        const amt = Math.round(t.amount * 100) / 100;
        newRule = {
          id: crypto.randomUUID(),
          priority: nextImportRulePriority(importRules),
          pattern: built.pattern,
          matchType: built.matchType,
          ...(excludeRuleRequireAmount ? { matchAmount: amt } : {}),
          action: { type: "exclude_spending", reason: "transfer" },
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        await upsertImportRule(user.uid, newRule);
      }

      const latest = transactions?.find((x) => x.id === t.id) ?? t;
      const trimmedNote = excludeNoteDraft.trim();
      await upsertTransaction(
        user.uid,
        withUserEdit(stripSplitFromTransaction(latest), {
          countsTowardSpending: false,
          exclusionReason: "user_excluded",
          reimbursable: false,
          needsReview: false,
          notes: trimmedNote || undefined,
        })
      );

      if (newRule && applyRuleToExisting) {
        let n = 0;
        for (const row of transactions ?? []) {
          if (row.id === t.id) continue;
          if (!row.countsTowardSpending) continue;
          if (
            !importRuleMatchesTransaction(
              newRule,
              row.description,
              row.amount
            )
          )
            continue;
          await upsertTransaction(
            user.uid,
            withUserEdit(stripSplitFromTransaction(row), {
              countsTowardSpending: false,
              exclusionReason: "transfer",
              reimbursable: false,
              needsReview: false,
            })
          );
          n++;
        }
        if (n > 0) {
          toast.message(`Matched ${n} other transaction${n === 1 ? "" : "s"}`);
        }
      }

      toast.success(
        newRule
          ? "Excluded and rule saved under Settings → Rules."
          : "Excluded from spending"
      );
      closeExcludeDialog();
    } finally {
      setExcludeSubmitting(false);
    }
  }

  async function toggleExclude(t: Transaction, on: boolean) {
    if (!user) return;
    const base = on ? stripSplitFromTransaction(t) : t;
    await upsertTransaction(
      user.uid,
      withUserEdit(base, {
        countsTowardSpending: !on,
        exclusionReason: on ? "user_excluded" : null,
        reimbursable: false,
        needsReview: false,
      })
    );
    toast.success(on ? "Excluded from spending" : "Counts toward spending");
  }

  async function setCategory(t: Transaction, categoryId: string | null) {
    if (!user) return;
    const id = categoryId ?? "none";
    const cat = id === "none" ? undefined : catMap.get(id);
    await upsertTransaction(
      user.uid,
      withUserEdit(
        t,
        categoryAssignment(id === "none" ? null : id, cat)
      )
    );
  }

  function openCategoryDialog(t: Transaction, newCategoryId: string) {
    setPendingCategory({ tx: t, newCategoryId });
    setCategoryRuleMode("none");
    setCategoryCustomPattern(t.description);
    setCategoryCustomMatchType("contains");
    setCategoryApplyExisting(false);
    setCategoryRuleRequireAmount(false);
    setCategoryDialogOpen(true);
  }

  function closeCategoryDialog() {
    setCategoryDialogOpen(false);
    setPendingCategory(null);
  }

  async function onCategorySelect(t: Transaction, v: string) {
    const current = t.categoryId ?? "none";
    if (v === current) return;
    clearCategoryRuleHintTimer();
    setCategoryRuleHint(null);
    if (v === "none") {
      await setCategory(t, null);
      scheduleCategoryRowLinger(t.id);
      return;
    }
    await setCategory(t, v);
    scheduleCategoryRowLinger(t.id);
    setCategoryRuleHint({ txId: t.id, categoryId: v });
    categoryRuleHintTimerRef.current = setTimeout(() => {
      setCategoryRuleHint(null);
      categoryRuleHintTimerRef.current = null;
    }, 5000);
  }

  const onCategorySelectRef = useRef(onCategorySelect);
  onCategorySelectRef.current = onCategorySelect;
  const transactionsForCategoryRef = useRef(transactions);
  transactionsForCategoryRef.current = transactions;

  const handleCategorySelectById = useCallback(
    (txId: string, v: string) => {
      const row = transactionsForCategoryRef.current?.find((x) => x.id === txId);
      if (row) void onCategorySelectRef.current(row, v);
    },
    []
  );

  function handleAddRuleClick(txId: string) {
    if (!categoryRuleHint || categoryRuleHint.txId !== txId) return;
    const row = transactions?.find((x) => x.id === txId);
    if (!row) return;
    const { categoryId } = categoryRuleHint;
    clearCategoryRuleHintTimer();
    setCategoryRuleHint(null);
    openCategoryDialog(row, categoryId);
  }

  async function confirmCategoryFromDialog() {
    if (!user || !pendingCategory) return;
    const { tx, newCategoryId } = pendingCategory;
    const desc = tx.description;
    const cat = catMap.get(newCategoryId);
    if (!cat) {
      toast.error("Category not found.");
      return;
    }

    const built = buildImportRulePattern(
      categoryRuleMode,
      desc,
      categoryCustomPattern,
      categoryCustomMatchType
    );
    if (categoryRuleMode !== "none" && built.kind === "invalid") {
      toast.error(built.message);
      return;
    }

    setCategorySubmitting(true);
    try {
      let newRule: ImportRule | null = null;
      if (categoryRuleMode !== "none" && built.kind === "rule") {
        const amt = Math.round(tx.amount * 100) / 100;
        newRule = {
          id: crypto.randomUUID(),
          priority: nextImportRulePriority(importRules),
          pattern: built.pattern,
          matchType: built.matchType,
          ...(categoryRuleRequireAmount ? { matchAmount: amt } : {}),
          action: { type: "set_category", categoryId: newCategoryId },
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        await upsertImportRule(user.uid, newRule);
      }

      await upsertTransaction(
        user.uid,
        withUserEdit(tx, categoryAssignment(newCategoryId, cat))
      );
      scheduleCategoryRowLinger(tx.id);

      if (newRule && categoryApplyExisting) {
        let n = 0;
        for (const row of transactions ?? []) {
          if (row.id === tx.id) continue;
          if (
            !importRuleMatchesTransaction(
              newRule,
              row.description,
              row.amount
            )
          )
            continue;
          if (row.categoryId === newCategoryId) continue;
          await upsertTransaction(
            user.uid,
            withUserEdit(row, categoryAssignment(newCategoryId, cat))
          );
          n++;
        }
        if (n > 0) {
          toast.message(
            `Updated ${n} other transaction${n === 1 ? "" : "s"} to match`
          );
        }
      }

      toast.success(
        newRule
          ? "Categorized and rule saved under Settings → Rules."
          : "Category updated."
      );
      closeCategoryDialog();
    } finally {
      setCategorySubmitting(false);
    }
  }

  const [bulkCategoryBusy, setBulkCategoryBusy] = useState(false);

  async function bulkSetCategory(v: string) {
    if (!user || selected.size === 0) return;
    setBulkCategoryBusy(true);
    try {
      const ids = [...selected];
      let n = 0;
      for (const id of ids) {
        const t = transactions?.find((x) => x.id === id);
        if (!t) continue;
        await setCategory(t, v === "none" ? null : v);
        scheduleCategoryRowLinger(id);
        n++;
      }
      setSelected(new Set());
      toast.success(
        n === 1 ? "Updated 1 transaction" : `Updated ${n} transactions`
      );
    } finally {
      setBulkCategoryBusy(false);
    }
  }

  async function bulkExclude() {
    if (!user || selected.size === 0) return;
    for (const id of selected) {
      const t = transactions?.find((x) => x.id === id);
      if (t)
        await upsertTransaction(
          user.uid,
          withUserEdit(stripSplitFromTransaction(t), {
            countsTowardSpending: false,
            exclusionReason: "user_excluded",
            reimbursable: false,
            needsReview: false,
          })
        );
    }
    setSelected(new Set());
    toast.success("Updated selected rows");
  }

  async function bulkSetOneOff(oneOff: boolean) {
    if (!user || selected.size === 0) return;
    for (const id of selected) {
      const t = transactions?.find((x) => x.id === id);
      if (!t) continue;
      await upsertTransaction(user.uid, withUserEdit(t, { oneOff }));
    }
    setSelected(new Set());
    toast.success(oneOff ? "Marked as one-off" : "Cleared one-off");
  }

  function closeSplitDialog() {
    setSplitDialogTx(null);
    setSplitExcludedInput("");
  }

  function openSplitDialog(t: Transaction) {
    if (!t.countsTowardSpending) {
      toast.error("Include this transaction in spending before splitting.");
      return;
    }
    setSplitDialogTx(t);
    setSplitExcludedInput(
      t.splitExcludedAmount != null && t.splitExcludedAmount > 0
        ? String(t.splitExcludedAmount)
        : ""
    );
  }

  async function saveSplit() {
    if (!user || !splitDialogTx) return;
    const latest =
      transactions?.find((x) => x.id === splitDialogTx.id) ?? splitDialogTx;
    const raw = parseFloat(splitExcludedInput);
    const ex = clampSplitExcluded(latest.amount, Number.isNaN(raw) ? 0 : raw);
    const { splitExcludedAmount: _, ...base } = latest;
    setSplitSaving(true);
    try {
      await upsertTransaction(
        user.uid,
        withUserEdit(ex > 0 ? { ...base, splitExcludedAmount: ex } : base, {
          needsReview: false,
        })
      );
      toast.success(ex > 0 ? "Split saved" : "Split cleared");
      closeSplitDialog();
    } finally {
      setSplitSaving(false);
    }
  }

  async function removeRow(id: string) {
    if (!user) return;
    await deleteTransaction(user.uid, id);
    if (detailTx?.id === id) closeTransactionDetail();
    if (splitDialogTx?.id === id) closeSplitDialog();
    toast.success("Deleted");
  }

  async function setTxColumn(id: TransactionTableColumnId, visible: boolean) {
    if (!user) return;
    if (!visible) {
      const next = { ...txColumns, [id]: false };
      if (countVisibleTransactionColumns(next) === 0) {
        toast.error("Keep at least one column visible.");
        return;
      }
    }
    await saveUserSettings(user.uid, {
      transactionTableColumns: { ...txColumns, [id]: visible },
    });
  }

  const openTransactionDetail = useCallback((t: Transaction) => {
    setDetailTx(t);
  }, []);

  const closeTransactionDetail = useCallback(() => {
    setDetailTx(null);
  }, []);

  const hasColumnFilters =
    filterCategoryId !== "all" ||
    Boolean(filterDateFrom) ||
    Boolean(filterDateTo) ||
    filterAmountMin.trim() !== "" ||
    filterAmountMax.trim() !== "";

  const drillActive =
    filterNeedsReview ||
    filterOneOff ||
    filterMerchant.trim() !== "" ||
    filterCategoryId !== "all" ||
    Boolean(filterDateFrom) ||
    Boolean(filterDateTo);
  const counted = filtered.reduce(
    (sum, row) => sum + spendingAmountForTransaction(row),
    0
  );
  const trendMonth = fullMonthFromDateRange(filterDateFrom, filterDateTo);
  const showCategoryTrend =
    filterCategoryId !== "all" && trendMonth != null && Boolean(transactions && categories);
  const trendCharges = useMemo(() => {
    if (!transactions || !categories) return [];
    return transactions.map((transaction) =>
      chargeFromTransaction(transaction, categories)
    );
  }, [transactions, categories]);
  const trendCategoryName =
    filterCategoryId === "none"
      ? "Uncategorized"
      : (catMap.get(filterCategoryId)?.name ?? "Category");
  const trendCategoryColor = displayCategoryColor(
    filterCategoryId === "none"
      ? (catMap.get(UNCATEGORIZED_ID)?.color ?? "#94a3b8")
      : catMap.get(filterCategoryId)?.color
  );

  function showCategoryMonth(nextMonth: string) {
    const bounds = parseYearMonth(nextMonth);
    if (bounds) {
      setFilterDateFrom(bounds.start);
      setFilterDateTo(bounds.end);
    }
    const params = new URLSearchParams(searchParams.toString());
    params.set("month", nextMonth);
    params.delete("from");
    params.delete("to");
    params.set("category", filterCategoryId);
    router.push(`/transactions?${params.toString()}`);
  }

  const titleEmphasis = filterNeedsReview
    ? "To review"
    : filterDateFrom && filterDateFrom.slice(0, 7) === filterDateTo.slice(0, 7)
      ? monthParts(filterDateFrom.slice(0, 7)).name
      : "All charges";

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Eyebrow>Transactions</Eyebrow>
          <PageTitle emphasis={titleEmphasis} />
          <p className="mt-2 text-sm text-[#7A7266]">
            {filtered.length} row{filtered.length === 1 ? "" : "s"} ·{" "}
            {formatMoney(counted)} counted toward spending. Click a description
            to add notes or mark a one-off life event.
          </p>
          {drillActive ? (
            <p className="mt-2 text-[13px] text-[#4C453C]">
              {filterMerchant ? <span>Merchant “{filterMerchant}”. </span> : null}
              {filterOneOff ? <span>One-off life events. </span> : null}
              {filterNeedsReview ? <span>Review queue. </span> : null}
              <Link href="/transactions" className="font-semibold text-[#A82E0A]">
                Clear filters
              </Link>
            </p>
          ) : null}
        </div>
        <div className="flex w-full min-w-0 flex-wrap gap-2">
          <Input
            placeholder="Search merchants or memos"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-w-0 flex-1 sm:w-56 sm:flex-none"
          />
          <Select
            value={filterSpend}
            onValueChange={(v) => setFilterSpend(v as typeof filterSpend)}
          >
            <SelectTrigger className="w-full min-w-[10rem] sm:w-[160px]">
              <SelectValue>
                {(val: string | null) =>
                  val === "excluded"
                    ? "Excluded only"
                    : val === "all"
                      ? "All"
                      : "Spending only"
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="spending">Spending only</SelectItem>
              <SelectItem value="excluded">Excluded only</SelectItem>
              <SelectItem value="all">All</SelectItem>
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant={filterNeedsReview ? "default" : "outline"}
            aria-pressed={filterNeedsReview}
            onClick={() => setFilterNeedsReview((on) => !on)}
          >
            Review queue
            {transactions?.some((t) => t.needsReview)
              ? ` (${transactions.filter((t) => t.needsReview).length})`
              : ""}
          </Button>
          <Button
            type="button"
            variant={filterOneOff ? "default" : "outline"}
            aria-pressed={filterOneOff}
            onClick={() => setFilterOneOff((on) => !on)}
          >
            One-off
          </Button>
          {selected.size > 0 && (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger
                  className={cn(
                    buttonVariants({ variant: "secondary" }),
                    "min-w-0 shrink"
                  )}
                  disabled={bulkCategoryBusy}
                >
                  Set category ({selected.size})…
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  className="max-h-[min(24rem,var(--available-height))] w-[min(100vw-2rem,16rem)] overflow-y-auto"
                >
                  <DropdownMenuItem
                    onClick={() => void bulkSetCategory("none")}
                    disabled={bulkCategoryBusy}
                  >
                    Uncategorized
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {categories
                    ?.filter((c) => c.id !== UNCATEGORIZED_ID)
                    .map((c) => (
                      <DropdownMenuItem
                        key={c.id}
                        onClick={() => void bulkSetCategory(c.id)}
                        disabled={bulkCategoryBusy}
                      >
                        {c.name}
                      </DropdownMenuItem>
                    ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                variant="secondary"
                onClick={() => void bulkExclude()}
                disabled={bulkCategoryBusy}
              >
                Exclude {selected.size} from spending
              </Button>
              <Button
                variant="secondary"
                onClick={() => void bulkSetOneOff(true)}
                disabled={bulkCategoryBusy}
              >
                Mark one-off
              </Button>
              <Button
                variant="secondary"
                onClick={() => void bulkSetOneOff(false)}
                disabled={bulkCategoryBusy}
              >
                Clear one-off
              </Button>
            </>
          )}
        </div>
      </div>

      {showCategoryTrend && trendMonth ? (
        <CategoryMonthTrend
          charges={trendCharges}
          categoryId={filterCategoryId}
          categoryName={trendCategoryName}
          color={trendCategoryColor}
          month={trendMonth}
          today={today}
          hideOneOffs={hideOneOffs}
          onSelectMonth={showCategoryMonth}
        />
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="space-y-1.5">
          <Label
            htmlFor="tx-filter-category"
            className="text-muted-foreground text-xs"
          >
            Category
          </Label>
          <Select
            value={filterCategoryId}
            onValueChange={(v) => v && setFilterCategoryId(v)}
          >
            <SelectTrigger
              id="tx-filter-category"
              className="w-full min-w-0 sm:w-[220px]"
            >
              <SelectValue placeholder="All categories">
                {(val: string | null) => {
                  if (val == null || val === "all") return "All categories";
                  if (val === "none") return "Uncategorized";
                  return catMap.get(val)?.name ?? "All categories";
                }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              <SelectItem value="none">Uncategorized</SelectItem>
              {categories
                ?.filter((c) => c.id !== UNCATEGORIZED_ID)
                .map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label
            htmlFor="tx-filter-date-from"
            className="text-muted-foreground text-xs"
          >
            From date
          </Label>
          <Input
            id="tx-filter-date-from"
            type="date"
            value={filterDateFrom}
            onChange={(e) => setFilterDateFrom(e.target.value)}
            className="w-[11rem]"
          />
        </div>
        <div className="space-y-1.5">
          <Label
            htmlFor="tx-filter-date-to"
            className="text-muted-foreground text-xs"
          >
            To date
          </Label>
          <Input
            id="tx-filter-date-to"
            type="date"
            value={filterDateTo}
            onChange={(e) => setFilterDateTo(e.target.value)}
            className="w-[11rem]"
          />
        </div>
        <div className="space-y-1.5">
          <Label
            htmlFor="tx-filter-amt-min"
            className="text-muted-foreground text-xs"
          >
            Min amount
          </Label>
          <Input
            id="tx-filter-amt-min"
            type="number"
            inputMode="decimal"
            placeholder="Any"
            value={filterAmountMin}
            onChange={(e) => setFilterAmountMin(e.target.value)}
            className="w-28"
          />
        </div>
        <div className="space-y-1.5">
          <Label
            htmlFor="tx-filter-amt-max"
            className="text-muted-foreground text-xs"
          >
            Max amount
          </Label>
          <Input
            id="tx-filter-amt-max"
            type="number"
            inputMode="decimal"
            placeholder="Any"
            value={filterAmountMax}
            onChange={(e) => setFilterAmountMax(e.target.value)}
            className="w-28"
          />
        </div>
        {hasColumnFilters && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={() => {
              setFilterCategoryId("all");
              setFilterDateFrom("");
              setFilterDateTo("");
              setFilterAmountMin("");
              setFilterAmountMax("");
            }}
          >
            Clear column filters
          </Button>
        )}
        <div className="flex items-end gap-2 md:hidden">
          <div className="space-y-1.5">
            <Label
              htmlFor="tx-sort-key"
              className="text-muted-foreground text-xs"
            >
              Sort
            </Label>
            <Select
              value={sortKey}
              onValueChange={(v) => {
                if (!v) return;
                const key = v as SortKey;
                if (key === sortKey) return;
                setSortKey(key);
                setSortDir(key === "date" || key === "amount" ? "desc" : "asc");
              }}
            >
              <SelectTrigger
                id="tx-sort-key"
                className="w-[10.5rem]"
                aria-label="Sort transactions"
              >
                <SelectValue>
                  {(val: string | null) =>
                    val && val in SORT_KEY_LABELS
                      ? SORT_KEY_LABELS[val as SortKey]
                      : "Date"
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SORT_KEY_LABELS) as SortKey[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {SORT_KEY_LABELS[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            type="button"
            variant="outline"
            className="shrink-0"
            onClick={() =>
              setSortDir((d) => (d === "asc" ? "desc" : "asc"))
            }
            aria-label={
              sortDir === "asc" ? "Sort descending" : "Sort ascending"
            }
          >
            {sortDir === "asc" ? (
              <ArrowUp className="size-4" aria-hidden />
            ) : (
              <ArrowDown className="size-4" aria-hidden />
            )}
            {sortDir === "asc" ? "Asc" : "Desc"}
          </Button>
        </div>
        <div className="flex items-end sm:ml-auto">
          <DropdownMenu>
            <DropdownMenuTrigger
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "gap-2"
              )}
            >
              <Columns3 className="size-4" aria-hidden />
              Columns
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Visible columns</DropdownMenuLabel>
                {TRANSACTION_TABLE_COLUMN_IDS.map((id) => (
                  <DropdownMenuCheckboxItem
                    key={id}
                    checked={txColumns[id]}
                    onCheckedChange={(c) => void setTxColumn(id, c === true)}
                  >
                    {TRANSACTION_TABLE_COLUMN_LABELS[id]}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="rounded-md border border-border">
        {filtered.length === 0 ? (
          <p className="text-muted-foreground p-8 text-center text-sm">
            No transactions match. Import a CSV or change filters.
          </p>
        ) : (
          <>
            <div
              ref={mobileScrollParentRef}
              className="md:hidden max-h-[min(65vh,calc(100vh-12rem))] overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
            >
              <div
                className="relative w-full"
                style={{ height: mobileVirtualizer.getTotalSize() }}
              >
                {mobileVirtualizer.getVirtualItems().map((virtualRow) => {
                  const t = filtered[virtualRow.index]!;
                  return (
                    <div
                      key={t.id}
                      className="absolute top-0 left-0 w-full space-y-3 border-b border-border p-3 sm:p-4"
                      style={{
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                      data-index={virtualRow.index}
                      ref={mobileVirtualizer.measureElement}
                    >
                      <div className="flex gap-3">
                        <Checkbox
                          className="mt-1 shrink-0"
                          checked={selected.has(t.id)}
                          onCheckedChange={(c) => {
                            const n = new Set(selected);
                            if (c) n.add(t.id);
                            else n.delete(t.id);
                            setSelected(n);
                          }}
                        />
                        <div className="min-w-0 flex-1 space-y-2">
                          {(txColumns.date || txColumns.amount) && (
                            <div className="flex items-start justify-between gap-2">
                              {txColumns.date ? (
                                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                                  {t.date}
                                </span>
                              ) : (
                                <span className="min-w-0 flex-1" />
                              )}
                              {txColumns.amount ? (
                                <div className="flex flex-col items-end gap-0 text-right">
                                  <span className="shrink-0 text-sm font-semibold tabular-nums">
                                    ${t.amount.toFixed(2)}
                                  </span>
                                  {hasActiveSplit(t) ? (
                                    <span className="text-muted-foreground text-[10px] leading-tight tabular-nums">
                                      spends{" "}
                                      {spendingAmountForTransaction(t).toFixed(
                                        2
                                      )}
                                    </span>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          )}
                          {txColumns.description && (
                            <button
                              type="button"
                              aria-label="View details and notes"
                              className="w-full rounded-md px-1 py-1 text-left text-sm leading-snug hover:bg-muted/60"
                              onClick={() => openTransactionDetail(t)}
                            >
                              <span className="inline-flex items-start gap-1.5 break-words [word-break:break-word]">
                                {t.notes?.trim() ? (
                                  <NotePreviewTooltip
                                    note={t.notes ?? ""}
                                    className="mt-0.5"
                                  >
                                    <StickyNote
                                      className="text-muted-foreground size-3.5 shrink-0"
                                      aria-hidden
                                    />
                                  </NotePreviewTooltip>
                                ) : null}
                                <span>{t.description}</span>
                              </span>
                              <TransactionFlags t={t} />
                            </button>
                          )}
                          <p
                            className="text-muted-foreground text-[11px] leading-snug break-all"
                            title={transactionSourceDisplay(t)}
                          >
                            {transactionSourceDisplay(t)}
                          </p>
                        </div>
                      </div>
                      {txColumns.category && (
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                          <TransactionCategorySelect
                            txId={t.id}
                            categoryId={t.categoryId}
                            catMap={catMap}
                            categoryOptions={categoryOptions}
                            categoriesReady={categories !== undefined}
                            onSelectId={handleCategorySelectById}
                            triggerClassName="h-9 w-full min-w-0 sm:max-w-xs"
                          />
                          <div className="flex h-9 shrink-0 items-center justify-start sm:w-[4.5rem] sm:justify-end">
                            {categoryRuleHint?.txId === t.id ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                className="h-8 max-w-none shrink-0 px-2 text-xs whitespace-nowrap"
                                onClick={() => handleAddRuleClick(t.id)}
                              >
                                Add rule
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      )}
                      {txColumns.actions && (
                        <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="touch-manipulation"
                          title={
                            t.countsTowardSpending
                              ? "Split — mark reimbursed amount"
                              : "Include in spending to split"
                          }
                          aria-label="Split transaction"
                          disabled={!t.countsTowardSpending}
                          onClick={() => openSplitDialog(t)}
                        >
                          <Split className="size-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="touch-manipulation"
                          title={
                            t.countsTowardSpending ? "Exclude" : "Include"
                          }
                          aria-label={
                            t.countsTowardSpending
                              ? "Exclude from spending"
                              : "Include in spending"
                          }
                          onClick={() =>
                            t.countsTowardSpending
                              ? openExcludeDialog(t)
                              : toggleExclude(t, t.countsTowardSpending)
                          }
                        >
                          {t.countsTowardSpending ? (
                            <XCircle className="size-4" />
                          ) : (
                            <CheckCircle className="size-4" />
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="touch-manipulation text-destructive"
                          title="Delete"
                          aria-label="Delete transaction"
                          onClick={() => removeRow(t.id)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="hidden md:block">
              <div
                ref={tableScrollParentRef}
                className="max-h-[min(70vh,calc(100vh-12rem))] overflow-x-auto overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
              >
              <Table
                className={cn(
                  "w-full",
                  txColumns.source ? "min-w-[1000px]" : "min-w-[880px]"
                )}
              >
                <TableHeader className="sticky top-0 z-20 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/75">
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        checked={
                          filtered.length > 0 &&
                          selected.size === filtered.length
                        }
                        onCheckedChange={(c) => {
                          if (c)
                            setSelected(new Set(filtered.map((x) => x.id)));
                          else setSelected(new Set());
                        }}
                      />
                    </TableHead>
                    {txColumns.date && (
                      <SortableHead
                        label="Date"
                        columnKey="date"
                        sortKey={sortKey}
                        sortDir={sortDir}
                        onSort={handleSortClick}
                        className="w-[10ch] max-w-[10ch] whitespace-nowrap"
                      />
                    )}
                    {txColumns.description && (
                      <SortableHead
                        label="Description"
                        columnKey="description"
                        sortKey={sortKey}
                        sortDir={sortDir}
                        onSort={handleSortClick}
                        className="min-w-[220px]"
                      />
                    )}
                    {txColumns.source && (
                      <SortableHead
                        label="Source"
                        columnKey="source"
                        sortKey={sortKey}
                        sortDir={sortDir}
                        onSort={handleSortClick}
                        className="max-w-[12rem] min-w-[7rem]"
                      />
                    )}
                    {txColumns.category && (
                      <SortableHead
                        label="Category"
                        columnKey="category"
                        sortKey={sortKey}
                        sortDir={sortDir}
                        onSort={handleSortClick}
                        className="w-[14rem] max-w-[14rem]"
                      />
                    )}
                    {txColumns.amount && (
                      <SortableHead
                        label="Amount"
                        columnKey="amount"
                        sortKey={sortKey}
                        sortDir={sortDir}
                        onSort={handleSortClick}
                        align="end"
                        className="w-24 whitespace-nowrap"
                      />
                    )}
                    {txColumns.actions && (
                      <TableHead className="w-[188px] text-muted-foreground">
                        {/** Same width as row: 3× icon (size-8) + gap-1; label centered over middle button */}
                        <div className="flex justify-end pr-1">
                          <div className="flex w-[6.5rem] shrink-0 justify-center">
                            <span className="text-xs font-medium">Actions</span>
                          </div>
                        </div>
                      </TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {desktopPadTop > 0 ? (
                    <TableRow className="border-0 hover:bg-transparent">
                      <TableCell
                        colSpan={tableColSpan}
                        className="border-0 p-0"
                        style={{ height: desktopPadTop }}
                      />
                    </TableRow>
                  ) : null}
                  {desktopVirtualItems.map((virtualRow) => {
                    const t = filtered[virtualRow.index]!;
                    return (
                      <TableRow
                        key={t.id}
                        data-index={virtualRow.index}
                        ref={rowVirtualizer.measureElement}
                      >
                        <TableCell>
                          <Checkbox
                            checked={selected.has(t.id)}
                            onCheckedChange={(c) => {
                              const n = new Set(selected);
                              if (c) n.add(t.id);
                              else n.delete(t.id);
                              setSelected(n);
                            }}
                          />
                        </TableCell>
                        {txColumns.date && (
                          <TableCell className="w-[10ch] max-w-[10ch] whitespace-nowrap text-sm tabular-nums">
                            {t.date}
                          </TableCell>
                        )}
                        {txColumns.description && (
                          <TableCell className="min-w-[220px] max-w-md whitespace-normal p-2 align-top">
                            <button
                              type="button"
                              aria-label="View details and notes"
                              className="flex min-w-0 max-w-full items-start gap-1.5 rounded-md px-1 py-0.5 text-left text-sm hover:bg-muted/60"
                              onClick={() => openTransactionDetail(t)}
                            >
                              {t.notes?.trim() ? (
                                <NotePreviewTooltip
                                  note={t.notes ?? ""}
                                  className="mt-0.5"
                                >
                                  <StickyNote
                                    className="text-muted-foreground size-3.5 shrink-0"
                                    aria-hidden
                                  />
                                </NotePreviewTooltip>
                              ) : null}
                              <span className="min-w-0">
                                <span className="break-words [word-break:break-word]">
                                  {t.description}
                                </span>
                                <TransactionFlags t={t} />
                              </span>
                            </button>
                          </TableCell>
                        )}
                        {txColumns.source && (
                          <TableCell className="max-w-[12rem] align-top text-xs text-muted-foreground">
                            <span
                              className="line-clamp-2 break-all"
                              title={transactionSourceDisplay(t)}
                            >
                              {transactionSourceDisplay(t)}
                            </span>
                          </TableCell>
                        )}
                        {txColumns.category && (
                          <TableCell className="w-[14rem] max-w-[14rem] align-middle">
                            <div className="inline-flex max-w-full flex-nowrap items-center gap-2">
                              <TransactionCategorySelect
                                txId={t.id}
                                categoryId={t.categoryId}
                                catMap={catMap}
                                categoryOptions={categoryOptions}
                                categoriesReady={categories !== undefined}
                                onSelectId={handleCategorySelectById}
                                triggerClassName="h-8 w-[140px] shrink-0"
                              />
                              <div className="flex h-8 w-[4.5rem] shrink-0 items-center justify-end">
                                {categoryRuleHint?.txId === t.id ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    className="h-8 max-w-none shrink-0 px-2 text-xs whitespace-nowrap"
                                    onClick={() => handleAddRuleClick(t.id)}
                                  >
                                    Add rule
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                          </TableCell>
                        )}
                        {txColumns.amount && (
                          <TableCell className="text-right align-top tabular-nums">
                            <div className="flex flex-col items-end gap-0">
                              <span>${t.amount.toFixed(2)}</span>
                              {hasActiveSplit(t) ? (
                                <span className="text-muted-foreground text-xs leading-tight">
                                  spends{" "}
                                  {spendingAmountForTransaction(t).toFixed(2)}
                                </span>
                              ) : null}
                            </div>
                          </TableCell>
                        )}
                        {txColumns.actions && (
                          <TableCell className="py-2 pl-2 pr-1">
                            <div className="flex justify-end gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                title={
                                  t.countsTowardSpending
                                    ? "Split — mark reimbursed amount"
                                    : "Include in spending to split"
                                }
                                aria-label="Split transaction"
                                disabled={!t.countsTowardSpending}
                                onClick={() => openSplitDialog(t)}
                              >
                                <Split className="size-4" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                title={
                                  t.countsTowardSpending ? "Exclude" : "Include"
                                }
                                aria-label={
                                  t.countsTowardSpending
                                    ? "Exclude from spending"
                                    : "Include in spending"
                                }
                                onClick={() =>
                                  t.countsTowardSpending
                                    ? openExcludeDialog(t)
                                    : toggleExclude(t, t.countsTowardSpending)
                                }
                              >
                                {t.countsTowardSpending ? (
                                  <XCircle className="size-4" />
                                ) : (
                                  <CheckCircle className="size-4" />
                                )}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="text-destructive"
                                title="Delete"
                                aria-label="Delete transaction"
                                onClick={() => removeRow(t.id)}
                              >
                                <Trash2 className="size-4" />
                              </Button>
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                  {desktopPadBottom > 0 ? (
                    <TableRow className="border-0 hover:bg-transparent">
                      <TableCell
                        colSpan={tableColSpan}
                        className="border-0 p-0"
                        style={{ height: desktopPadBottom }}
                      />
                    </TableRow>
                  ) : null}
                </TableBody>
              </Table>
              </div>
            </div>
          </>
        )}
      </div>

      <Dialog
        open={excludeDialogOpen}
        onOpenChange={(open) => {
          setExcludeDialogOpen(open);
          if (!open) {
            setPendingExclude(null);
            setExcludeNoteDraft("");
          }
        }}
      >
        <DialogContent
          className="w-[calc(100vw-2rem)] max-w-2xl sm:max-w-2xl"
          showCloseButton={!excludeSubmitting}
        >
          <DialogHeader>
            <DialogTitle>Exclude from spending</DialogTitle>
            <DialogDescription className="sr-only">
              Choose whether to create an import rule from this transaction
              description.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <p className="text-muted-foreground text-xs">Description</p>
            <div className="max-h-60 min-h-12 w-full overflow-y-auto rounded-md border border-border bg-muted/30 p-3 text-left font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap">
              {pendingExclude?.description ?? ""}
            </div>
            {pendingExclude != null && (
              <p className="text-muted-foreground text-xs">
                Amount:{" "}
                <span className="font-medium text-foreground tabular-nums">
                  ${pendingExclude.amount.toFixed(2)}
                </span>
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="exclude-notes">Note (optional)</Label>
            <Textarea
              id="exclude-notes"
              value={excludeNoteDraft}
              onChange={(e) => setExcludeNoteDraft(e.target.value)}
              placeholder="Add a note…"
              rows={3}
              disabled={excludeSubmitting}
              className="min-h-[80px] resize-y"
            />
          </div>

          <div className="space-y-3">
            <p className="text-muted-foreground text-xs leading-snug">
              Specific rules first: in Settings → Rules, put a longer match (e.g.{" "}
              <span className="font-medium text-foreground">Kroger Fuel</span>)
              above a shorter one (
              <span className="font-medium text-foreground">Kroger</span>), or use
              Starts with / Regex so they don’t overlap.
            </p>
            <div className="space-y-2">
              <Label htmlFor="exclude-rule-mode">Future imports</Label>
              <Select
                value={excludeRuleMode}
                onValueChange={(v) => setExcludeRuleMode(v as RuleMode)}
              >
                <SelectTrigger
                  id="exclude-rule-mode"
                  className={ruleDialogSelectTriggerClass}
                >
                </SelectTrigger>
                <SelectContent className="max-h-[min(24rem,var(--available-height))] w-[var(--anchor-width)] min-w-[min(100vw-2rem,36rem)]">
                  <SelectItem value="exact">
                    Exact line only (whole description must match)
                  </SelectItem>
                  <SelectItem value="contains">
                    Contains this full text (substring)
                  </SelectItem>
                  <SelectItem value="custom">Custom pattern…</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {excludeRuleMode === "custom" && (
              <div className="space-y-2">
                <Label htmlFor="custom-pattern">Pattern</Label>
                <Input
                  id="custom-pattern"
                  value={customPattern}
                  onChange={(e) => setCustomPattern(e.target.value)}
                  placeholder="Text to find, or a regex"
                />
                <Select
                  value={customMatchType}
                  onValueChange={(v) =>
                    setCustomMatchType(v as RuleMatchChoice)
                  }
                >
                  <SelectTrigger className={ruleDialogSelectTriggerClass}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="w-[var(--anchor-width)] min-w-[min(100vw-2rem,36rem)]">
                    <SelectItem value="contains">Contains (substring)</SelectItem>
                    <SelectItem value="starts_with">
                      Starts with (prefix must match)
                    </SelectItem>
                    <SelectItem value="regex">Regular expression</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            {excludeRuleMode !== "none" && pendingExclude != null && (
              <div className="flex items-start gap-2">
                <Checkbox
                  id="exclude-rule-amount"
                  checked={excludeRuleRequireAmount}
                  onCheckedChange={(c) =>
                    setExcludeRuleRequireAmount(c === true)
                  }
                />
                <Label
                  htmlFor="exclude-rule-amount"
                  className="text-muted-foreground cursor-pointer text-sm leading-snug font-normal"
                >
                  Also require this exact amount (
                  <span className="tabular-nums">
                    ${pendingExclude.amount.toFixed(2)}
                  </span>
                  ) — text match and amount must both fit.
                </Label>
              </div>
            )}

            <div className="flex items-start gap-2">
              <Checkbox
                id="apply-existing"
                checked={applyRuleToExisting}
                disabled={excludeRuleMode === "none"}
                onCheckedChange={(c) =>
                  setApplyRuleToExisting(c === true)
                }
              />
              <Label
                htmlFor="apply-existing"
                className="text-muted-foreground cursor-pointer text-sm leading-snug font-normal"
              >
                Also exclude existing transactions that match this rule (not
                only new imports).
              </Label>
            </div>
          </div>

          <DialogFooter className="border-t-0 bg-transparent p-0 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={excludeSubmitting}
              onClick={closeExcludeDialog}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={excludeSubmitting}
              onClick={confirmExcludeFromDialog}
            >
              {excludeSubmitting ? "Saving…" : "Exclude"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={categoryDialogOpen}
        onOpenChange={(open) => {
          setCategoryDialogOpen(open);
          if (!open) setPendingCategory(null);
        }}
      >
        <DialogContent
          className="w-[calc(100vw-2rem)] max-w-2xl sm:max-w-2xl"
          showCloseButton={!categorySubmitting}
        >
          <DialogHeader>
            <DialogTitle>Set category</DialogTitle>
            <DialogDescription className="sr-only">
              Choose category and optional import rule for this description.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-foreground font-medium">
              {pendingCategory
                ? (catMap.get(pendingCategory.newCategoryId)?.name ??
                  "Category")
                : ""}
            </p>
            <div className="space-y-1.5">
              <p className="text-muted-foreground text-xs">Description</p>
              <div className="max-h-60 min-h-12 w-full overflow-y-auto rounded-md border border-border bg-muted/30 p-3 text-left font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap">
                {pendingCategory?.tx.description ?? ""}
              </div>
              {pendingCategory != null && (
                <p className="text-muted-foreground text-xs">
                  Amount:{" "}
                  <span className="font-medium text-foreground tabular-nums">
                    ${pendingCategory.tx.amount.toFixed(2)}
                  </span>
                </p>
              )}
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <p className="text-muted-foreground text-xs leading-snug">
              Put a more specific rule (e.g.{" "}
              <span className="font-medium text-foreground">Kroger Fuel</span>)
              {" "}above a general{" "}
              <span className="font-medium text-foreground">Kroger</span> rule in
              Settings → Rules, or use Starts with / Regex.
            </p>
            <div className="space-y-2">
              <Label htmlFor="category-rule-mode">Future imports</Label>
              <Select
                value={categoryRuleMode}
                onValueChange={(v) => setCategoryRuleMode(v as RuleMode)}
              >
                <SelectTrigger
                  id="category-rule-mode"
                  className={ruleDialogSelectTriggerClass}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-[min(24rem,var(--available-height))] w-[var(--anchor-width)] min-w-[min(100vw-2rem,36rem)]">
                  <SelectItem value="none">This transaction only</SelectItem>
                  <SelectItem value="exact">
                    Exact line only (whole description must match)
                  </SelectItem>
                  <SelectItem value="contains">
                    Contains this full text (substring)
                  </SelectItem>
                  <SelectItem value="starts_with">
                    Starts with this text (prefix — good for fuel vs grocery)
                  </SelectItem>
                  <SelectItem value="custom">Custom pattern…</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {categoryRuleMode === "custom" && (
              <div className="space-y-2">
                <Label htmlFor="category-custom-pattern">Pattern</Label>
                <Input
                  id="category-custom-pattern"
                  value={categoryCustomPattern}
                  onChange={(e) => setCategoryCustomPattern(e.target.value)}
                  placeholder="Text to find, or a regex"
                />
                <Select
                  value={categoryCustomMatchType}
                  onValueChange={(v) =>
                    setCategoryCustomMatchType(v as RuleMatchChoice)
                  }
                >
                  <SelectTrigger className={ruleDialogSelectTriggerClass}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="w-[var(--anchor-width)] min-w-[min(100vw-2rem,36rem)]">
                    <SelectItem value="contains">Contains (substring)</SelectItem>
                    <SelectItem value="starts_with">
                      Starts with (prefix must match)
                    </SelectItem>
                    <SelectItem value="regex">Regular expression</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            {categoryRuleMode !== "none" && pendingCategory != null && (
              <div className="flex items-start gap-2">
                <Checkbox
                  id="category-rule-amount"
                  checked={categoryRuleRequireAmount}
                  onCheckedChange={(c) =>
                    setCategoryRuleRequireAmount(c === true)
                  }
                />
                <Label
                  htmlFor="category-rule-amount"
                  className="text-muted-foreground cursor-pointer text-sm leading-snug font-normal"
                >
                  Also require this exact amount (
                  <span className="tabular-nums">
                    ${pendingCategory.tx.amount.toFixed(2)}
                  </span>
                  ) — text match and amount must both fit.
                </Label>
              </div>
            )}

            <div className="flex items-start gap-2">
              <Checkbox
                id="category-apply-existing"
                checked={categoryApplyExisting}
                disabled={categoryRuleMode === "none"}
                onCheckedChange={(c) =>
                  setCategoryApplyExisting(c === true)
                }
              />
              <Label
                htmlFor="category-apply-existing"
                className="text-muted-foreground cursor-pointer text-sm leading-snug font-normal"
              >
                Also set category on existing transactions that match this rule.
              </Label>
            </div>
          </div>

          <DialogFooter className="border-t-0 bg-transparent p-0 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={categorySubmitting}
              onClick={closeCategoryDialog}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={categorySubmitting}
              onClick={confirmCategoryFromDialog}
            >
              {categorySubmitting ? "Saving…" : "Apply"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={splitDialogTx !== null}
        onOpenChange={(o) => {
          if (!o) closeSplitDialog();
        }}
      >
        <DialogContent
          className="w-[calc(100vw-2rem)] max-w-md"
          showCloseButton={!splitSaving}
        >
          <DialogHeader>
            <DialogTitle>Split spending</DialogTitle>
            <DialogDescription>
              Enter cash or other reimbursements you received for this charge.
              That amount won&apos;t count in Overview or Reports; the rest
              stays in your category totals.
            </DialogDescription>
          </DialogHeader>
          {splitDialogTx ? (
            <div className="space-y-4">
              <p className="text-sm">
                Full charge:{" "}
                <span className="font-medium tabular-nums">
                  ${splitDialogTx.amount.toFixed(2)}
                </span>
              </p>
              <div className="space-y-2">
                <Label htmlFor="split-excluded">Excluded (reimbursed)</Label>
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">$</span>
                  <Input
                    id="split-excluded"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    max={splitDialogTx.amount}
                    value={splitExcludedInput}
                    onChange={(e) => setSplitExcludedInput(e.target.value)}
                    placeholder="0.00"
                    disabled={splitSaving}
                    className="tabular-nums"
                  />
                </div>
              </div>
              <p className="text-sm">
                Counts as your spending:{" "}
                <span className="font-medium tabular-nums">
                  $
                  {spendingAmountForTransaction({
                    ...splitDialogTx,
                    splitExcludedAmount: clampSplitExcluded(
                      splitDialogTx.amount,
                      parseFloat(splitExcludedInput)
                    ),
                  }).toFixed(2)}
                </span>
              </p>
            </div>
          ) : null}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              disabled={splitSaving}
              onClick={closeSplitDialog}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={splitSaving}
              onClick={() => void saveSplit()}
            >
              {splitSaving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TransactionNotesDialog
        tx={detailTx}
        onClose={closeTransactionDetail}
        catMap={catMap}
        userUid={user?.uid}
        transactions={transactions}
      />
    </div>
  );
}

export default function TransactionsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-w-0 space-y-6">
          <div>
            <h1 className="text-2xl font-semibold">Transactions</h1>
            <p className="text-muted-foreground text-sm">Loading…</p>
          </div>
        </div>
      }
    >
      <TransactionsPageContent />
    </Suspense>
  );
}
