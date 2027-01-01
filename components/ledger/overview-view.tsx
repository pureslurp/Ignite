"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { Loader2Icon } from "lucide-react";
import { useCategories, useTransactions } from "@/hooks/use-live-data";
import {
  categoryDeltas,
  compareTypicalMonth,
  GAUGE_MARK,
  indexCharges,
  oneOffTotal,
  sumCharges,
  type MonthBaseline,
  type SpendDelta,
} from "@/lib/analytics/compare";
import { chargeFromTransaction } from "@/lib/analytics/charges";
import { displayCategoryColor } from "@/lib/analytics/colors";
import { findLikelyDuplicates } from "@/lib/analytics/duplicates";
import { transactionHref } from "@/lib/analytics/drill";
import { formatMoney } from "@/lib/analytics/format";
import {
  localToday,
  monthParts,
  overviewDefaultMonth,
  partialCutoff,
} from "@/lib/analytics/months";
import { UNCATEGORIZED_ID } from "@/lib/constants";
import { cn } from "@/lib/utils";
import {
  DeltaText,
  Eyebrow,
  HideOneOffToggle,
  NoteBanner,
  MonthStepper,
  PageTitle,
  Panel,
} from "@/components/ledger/chrome";
import { useHideOneOffs } from "@/components/ledger/use-hide-one-offs";

function formatDay(date: string): string {
  const parts = monthParts(date.slice(0, 7));
  return `${parts.short} ${Number(date.slice(8, 10))}`;
}

export function OverviewView() {
  const transactions = useTransactions();
  const categories = useCategories();
  const today = localToday();
  const currentMonth = today.slice(0, 7);
  const [openedMonth, setOpenedMonth] = useState<string | null>(null);
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const month = pickedMonth ?? openedMonth ?? currentMonth;
  const [hideOneOffs, toggleHide] = useHideOneOffs();
  const [expanded, setExpanded] = useState(false);
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (openedMonth != null || transactions === undefined) return;
    setOpenedMonth(
      overviewDefaultMonth(
        currentMonth,
        // Every stored row counts, including excluded charges.
        transactions.map((transaction) => transaction.date)
      )
    );
  }, [openedMonth, transactions, currentMonth]);

  const charges = useMemo(() => {
    if (!transactions || !categories) return undefined;
    return transactions.map((transaction) =>
      chargeFromTransaction(transaction, categories)
    );
  }, [transactions, categories]);

  const colorFor = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of categories ?? []) {
      const id = category.id === UNCATEGORIZED_ID ? "none" : category.id;
      map.set(id, displayCategoryColor(category.color));
    }
    if (!map.has("none")) map.set("none", displayCategoryColor("#94a3b8"));
    return map;
  }, [categories]);

  const indexed = useMemo(
    () => (charges ? indexCharges(charges) : null),
    [charges]
  );
  const likelyDuplicates = useMemo(
    () => findLikelyDuplicates(charges ?? []),
    [charges]
  );

  const months = useMemo(() => {
    const set = new Set<string>([currentMonth, month]);
    for (const [key, rows] of indexed?.byMonth ?? []) {
      if (rows.some((charge) => charge.amount !== 0 || charge.needsReview)) {
        set.add(key);
      }
    }
    return [...set].sort();
  }, [indexed, currentMonth, month]);

  const parts = monthParts(month);
  const comparison = useMemo(
    () =>
      indexed
        ? compareTypicalMonth(
            indexed,
            month,
            today,
            hideOneOffs ? "typical" : "all"
          )
        : null,
    [indexed, month, today, hideOneOffs]
  );
  const throughDay = partialCutoff(month, today);
  const monthCharges = indexed?.byMonth.get(month) ?? [];
  const displayed = useMemo(
    () =>
      sumCharges(monthCharges, {
        month,
        throughDay,
        mode: hideOneOffs ? "typical" : "all",
      }),
    [monthCharges, month, throughDay, hideOneOffs]
  );
  const lifeEvents = useMemo(
    () => oneOffTotal(monthCharges, month, throughDay),
    [monthCharges, month, throughDay]
  );
  const categoriesShown = useMemo(
    () => (indexed ? categoryDeltas(indexed, month, today, hideOneOffs) : []),
    [indexed, month, today, hideOneOffs]
  );
  const monthReviews = useMemo(() => {
    return monthCharges
      .filter((charge) => charge.needsReview)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [monthCharges]);
  const reviews = monthReviews.slice(0, 5);
  const monthDuplicates = useMemo(() => {
    const reviewIds = new Set(monthReviews.map((charge) => charge.id));
    return likelyDuplicates.filter(
      (item) =>
        !reviewIds.has(item.id) &&
        (item.date.startsWith(month) || item.matchDate.startsWith(month))
    );
  }, [likelyDuplicates, month, monthReviews]);
  const duplicates = monthDuplicates.slice(0, 3);
  const largest = useMemo(() => {
    return monthCharges
      .filter((charge) => {
        if (charge.amount <= 0) return false;
        if (throughDay != null && Number(charge.date.slice(8, 10)) > throughDay) {
          return false;
        }
        if (hideOneOffs && charge.oneOff) return false;
        return true;
      })
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 8);
  }, [monthCharges, throughDay, hideOneOffs]);

  if (!charges || !comparison || openedMonth == null) {
    return (
      <p className="text-sm text-[#7A7266]">Loading your ledger…</p>
    );
  }

  const banners: string[] = [];
  if (comparison.partial && comparison.throughDay) {
    banners.push(
      `${parts.name} is still open, so this total runs through ${parts.short} ${comparison.throughDay}. Last month, ${parts.name} ${Number(parts.year) - 1}, and the averages are complete months.`
    );
  }
  if (!hideOneOffs && lifeEvents > 0) {
    banners.push(
      `This total includes ${formatMoney(lifeEvents)} in one-off life events. Typical ${parts.name} spending is ${formatMoney(comparison.currentTypical)}.`
    );
  }
  if (hideOneOffs && lifeEvents > 0) {
    banners.push(
      `One-off life events (${formatMoney(lifeEvents)}) are hidden. You’re looking at typical ${parts.name} spending of ${formatMoney(comparison.currentTypical)}.`
    );
  }

  const visibleCategories = expanded ? categoriesShown : categoriesShown.slice(0, 8);
  const categoryHint =
    "The line on each bar is this category’s average monthly spend over the last 6 months. If those months have none of it, the line uses the last 12. Hover a bar to see that amount. The bar meets the line when this month matches it, and passes it when you spend more. The change is versus last month. Click a category to see the charges.";

  const queueHint = queueCopy(monthReviews.length, monthDuplicates.length);

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <Eyebrow>Overview</Eyebrow>
          <PageTitle emphasis={parts.name} rest={` ${parts.year}`} />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <MonthStepper
            months={months}
            value={month}
            onChange={(next) => {
              startTransition(() => {
                setPickedMonth(next);
                setExpanded(false);
              });
            }}
          />
          {isPending ? (
            <Loader2Icon
              className="size-4 animate-spin text-[#A82E0A]"
              aria-label="Loading month"
            />
          ) : null}
          <HideOneOffToggle
            id="overview-hide-one-offs"
            checked={hideOneOffs}
            onChange={toggleHide}
          />
        </div>
      </div>

      {banners.map((banner) => (
        <NoteBanner key={banner}>{banner}</NoteBanner>
      ))}

      <div
        aria-busy={isPending}
        className={isPending ? "opacity-60 transition-opacity" : undefined}
      >
      <div className="mb-5">
        <div className="relative overflow-hidden rounded-2xl border border-[rgba(22,19,16,0.1)] bg-[#FFFBF4] px-5 py-5 sm:px-6">
          <div
            aria-hidden
            className="pointer-events-none absolute -top-12 -right-8 size-44 rounded-full"
            style={{
              background:
                "radial-gradient(circle, rgba(214,62,15,0.16), transparent 68%)",
            }}
          />
          <p className="text-[13px] text-[#7A7266]">
            {comparison.partial ? "Spent so far" : "Spent this month"}
          </p>
          <p className="ledger-display my-2 text-[46px] leading-none font-semibold tracking-tight sm:text-[64px]">
            {formatMoney(displayed.total)}
          </p>
          <p className="text-[13.5px] text-[#4C453C]">
            {comparison.partial && comparison.throughDay
              ? `Through ${parts.short} ${comparison.throughDay}`
              : parts.name}{" "}
            · {displayed.count} charge{displayed.count === 1 ? "" : "s"} counted
            toward spending
          </p>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <ComparisonCard
            title={baselineTitle(comparison.previous)}
            delta={comparison.deltaVsPrevious}
            detail={baselineDetail(comparison.previous)}
          />
          <ComparisonCard
            title={baselineTitle(comparison.yearAgo)}
            delta={comparison.deltaVsYearAgo}
            detail={baselineDetail(comparison.yearAgo)}
          />
          <ComparisonCard
            title="6-month average"
            delta={comparison.deltaVsAverage6}
            detail={averageDetail(comparison.average6)}
          />
          <ComparisonCard
            title="12-month average"
            delta={comparison.deltaVsAverage12}
            detail={averageDetail(comparison.average12)}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <Panel title="Where it went" hint={categoryHint}>
          {visibleCategories.length === 0 ? (
            <p className="py-6 text-sm text-[#7A7266]">No spending in this month.</p>
          ) : (
            visibleCategories.map((row) => {
              const color = colorFor.get(row.categoryId) ?? "#8A7E72";
              return (
                <Link
                  key={row.categoryId}
                  href={transactionHref({ month, category: row.categoryId })}
                  className="relative grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1.5 border-t border-[rgba(22,19,16,0.1)] py-2 first:border-t-0 hover:z-20 hover:bg-[rgba(214,62,15,0.04)] focus-visible:z-20 sm:grid-cols-[9.25rem_minmax(0,1fr)_5.75rem_5.9rem] sm:gap-2.5"
                  onMouseEnter={() => setHoveredCategory(row.categoryId)}
                  onMouseLeave={() => setHoveredCategory(null)}
                  onFocus={() => setHoveredCategory(row.categoryId)}
                  onBlur={() => setHoveredCategory(null)}
                >
                  <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-2 text-[13.5px] font-medium">
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ background: color }}
                    />
                    <span className="truncate">{row.name}</span>
                  </span>
                  <span className="relative col-span-3 col-start-1 row-start-2 h-2 sm:col-span-1 sm:col-start-2 sm:row-start-1">
                    <span className="absolute inset-y-[-6px] inset-x-0">
                      <span className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 overflow-hidden rounded-full bg-[#E8E0D2]">
                        <span
                          className="absolute inset-y-0 left-0 rounded-full"
                          style={{ width: `${row.fill}%`, background: color }}
                        />
                      </span>
                    </span>
                    {row.average != null ? (
                      <>
                        <span
                          className="absolute top-[-3px] bottom-[-3px] w-0.5 bg-[#161310]"
                          style={{ left: `${GAUGE_MARK}%` }}
                        />
                        <span
                          role="tooltip"
                          className={cn(
                            "pointer-events-none absolute bottom-[calc(100%+10px)] z-20 -translate-x-1/2 rounded-md bg-[#161310] px-2 py-1 text-[11px] font-medium whitespace-nowrap text-[#FFFBF4] transition-opacity",
                            hoveredCategory === row.categoryId ? "opacity-100" : "opacity-0"
                          )}
                          style={{ left: `${GAUGE_MARK}%` }}
                        >
                          {row.averageSpan === 12 ? "12-month average" : "6-month average"}{" "}
                          {formatMoney(row.average)}
                        </span>
                      </>
                    ) : null}
                  </span>
                  <span className="col-start-2 row-start-1 text-right text-[13.5px] font-semibold tabular-nums sm:col-start-3">
                    {formatMoney(row.amount)}
                  </span>
                  <DeltaText
                    delta={row.delta}
                    className="col-start-3 row-start-1 text-right text-[11px] sm:col-start-4 sm:text-[12.5px]"
                  />
                </Link>
              );
            })
          )}
          {categoriesShown.length > 8 ? (
            <button
              type="button"
              className="mt-1 py-1.5 text-left text-[12.5px] font-semibold text-[#A82E0A]"
              onClick={() => setExpanded((open) => !open)}
            >
              {expanded
                ? "Show top categories"
                : `Show all ${categoriesShown.length} categories`}
            </button>
          ) : null}
        </Panel>

        <div className="flex flex-col gap-3.5">
          <Panel title="Needs a look" hint={queueHint}>
            {reviews.map((charge) => (
              <Link
                key={charge.id}
                href={transactionHref({
                  month: charge.date.slice(0, 7),
                  merchant: charge.merchant,
                  needsReview: true,
                  spend: "all",
                })}
                className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t border-[rgba(22,19,16,0.1)] py-2.5 first:border-t-0"
              >
                <span>
                  <span className="text-[13.5px] font-semibold">
                    {charge.merchant}{" "}
                    <span className="ml-1 inline-flex rounded-full bg-[#F7E6D2] px-1.5 py-0.5 align-middle text-[10.5px] font-semibold tracking-wide text-[#5C3B12] uppercase">
                      Review
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-[#7A7266]">
                    {formatDay(charge.date)} · {charge.categoryName}
                    {charge.notes ? ` · ${charge.notes}` : " · Flagged for review"}
                  </span>
                </span>
                <span className="text-[14px] font-semibold tabular-nums">
                  {formatMoney(charge.amount || charge.rawAmount)}
                </span>
              </Link>
            ))}
            {duplicates.map((item) => (
              <Link
                key={item.id}
                href={transactionHref({ merchant: item.merchant, spend: "all" })}
                className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t border-[rgba(22,19,16,0.1)] py-2.5"
              >
                <span>
                  <span className="text-[13.5px] font-semibold">
                    {item.merchant}{" "}
                    <span className="ml-1 inline-flex rounded-full bg-[#E8E0D2] px-1.5 py-0.5 align-middle text-[10.5px] font-semibold tracking-wide text-[#4C453C] uppercase">
                      Likely duplicate
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-[#7A7266]">
                    {formatDay(item.date)} · {item.note}
                  </span>
                </span>
                <span className="text-[14px] font-semibold tabular-nums">
                  {formatMoney(item.amount)}
                </span>
              </Link>
            ))}
            {reviews.length === 0 && duplicates.length === 0 ? (
              <p className="py-2 text-sm text-[#7A7266]">Nothing is waiting on you.</p>
            ) : null}
            <Link
              href={transactionHref({ month, needsReview: true, spend: "all" })}
              className="mt-1 inline-block py-1.5 text-[12.5px] font-semibold text-[#A82E0A]"
            >
              Open in Transactions →
            </Link>
          </Panel>

          <Panel
            title="Largest charges"
            hint={
              hideOneOffs
                ? "Typical spending only."
                : "Including one-off life events, if any."
            }
          >
            {largest.length === 0 ? (
              <p className="py-2 text-sm text-[#7A7266]">No charges in this month.</p>
            ) : (
              largest.map((charge) => (
                <Link
                  key={charge.id}
                  href={transactionHref({
                    month,
                    merchant: charge.merchant,
                    category: charge.categoryId,
                  })}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t border-[rgba(22,19,16,0.1)] py-2.5 first:border-t-0"
                >
                  <span>
                    <span className="text-[13.5px] font-semibold">
                      {charge.merchant}
                      {charge.oneOff ? (
                        <span className="ml-1.5 inline-flex rounded-full bg-[#F3D9D3] px-1.5 py-0.5 align-middle text-[10.5px] font-semibold tracking-wide text-[#8A1F12] uppercase">
                          One-off
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block text-[12px] text-[#7A7266]">
                      {formatDay(charge.date)} · {charge.categoryName}
                    </span>
                  </span>
                  <span className="text-[14px] font-semibold tabular-nums">
                    {formatMoney(charge.amount)}
                  </span>
                </Link>
              ))
            )}
          </Panel>
        </div>
      </div>
      </div>
    </div>
  );
}

function ComparisonCard({
  title,
  delta,
  detail,
}: {
  title: string;
  delta: SpendDelta;
  detail: string;
}) {
  return (
    <article className="flex flex-col justify-center rounded-[14px] border border-[rgba(22,19,16,0.1)] bg-[#FFFBF4] px-4 py-4">
      <p className="text-[12px] font-semibold text-[#7A7266]">{title}</p>
      <p className="mt-1.5 text-[22px] leading-none tracking-tight">
        <DeltaText delta={delta} className="text-[22px]" />
      </p>
      <p className="mt-1.5 text-[12.5px] text-[#7A7266]">{detail}</p>
    </article>
  );
}

function baselineTitle(baseline: MonthBaseline): string {
  const parts = monthParts(baseline.month);
  return `vs ${parts.name} ${parts.year}`;
}

function baselineDetail(baseline: MonthBaseline): string {
  return baseline.typical == null
    ? "No charges that month"
    : `${formatMoney(baseline.typical)} that month`;
}

function averageDetail(average: { months: number; window: number; typical: number } | null): string {
  if (!average) return "Not enough history";
  const perMonth = `${formatMoney(average.typical)} per month`;
  if (average.months < average.window) {
    const label = average.months === 1 ? "1 month" : `${average.months} months`;
    return `${perMonth} · ${label}`;
  }
  return perMonth;
}

function queueCopy(reviewCount: number, duplicateCount: number): string {
  const review =
    reviewCount === 0
      ? null
      : reviewCount === 1
        ? "One charge still needs a category check"
        : `${reviewCount} charges still need a category check`;
  const duplicate =
    duplicateCount === 0
      ? null
      : duplicateCount === 1
        ? "one likely duplicate"
        : `${duplicateCount} likely duplicates`;
  if (review && duplicate) return `${review}, plus ${duplicate}.`;
  if (review) return `${review}.`;
  if (duplicate) {
    return duplicateCount === 1
      ? "One likely duplicate is still in the ledger."
      : `${duplicateCount} likely duplicates are still in the ledger.`;
  }
  return "Reviewed charges and likely duplicates show up here.";
}
