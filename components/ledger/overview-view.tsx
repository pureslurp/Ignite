"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useCategories, useTransactions } from "@/hooks/use-live-data";
import {
  averageLabel,
  averageRepeatsPrevious,
  categoryDeltas,
  compareTypicalMonth,
  oneOffTotal,
  sumCharges,
} from "@/lib/analytics/compare";
import { chargeFromTransaction } from "@/lib/analytics/charges";
import { displayCategoryColor } from "@/lib/analytics/colors";
import { findLikelyDuplicates } from "@/lib/analytics/duplicates";
import { transactionHref } from "@/lib/analytics/drill";
import { formatMoney } from "@/lib/analytics/format";
import { localToday, monthParts, partialCutoff } from "@/lib/analytics/months";
import { UNCATEGORIZED_ID } from "@/lib/constants";
import {
  DeltaText,
  Eyebrow,
  HideOneOffToggle,
  NoteBanner,
  PageTitle,
  Panel,
  Segmented,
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
  const [month, setMonth] = useState(today.slice(0, 7));
  const [hideOneOffs, toggleHide] = useHideOneOffs();
  const [expanded, setExpanded] = useState(false);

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

  const months = useMemo(() => {
    const set = new Set<string>([today.slice(0, 7)]);
    for (const charge of charges ?? []) {
      if (charge.amount !== 0 || charge.needsReview) set.add(charge.date.slice(0, 7));
    }
    return [...set].sort();
  }, [charges, today]);

  const parts = monthParts(month);
  const comparison = useMemo(
    () => (charges ? compareTypicalMonth(charges, month, today) : null),
    [charges, month, today]
  );
  const throughDay = partialCutoff(month, today);
  const displayed = useMemo(
    () =>
      charges
        ? sumCharges(charges, {
            month,
            throughDay,
            mode: hideOneOffs ? "typical" : "all",
          })
        : { total: 0, count: 0 },
    [charges, month, throughDay, hideOneOffs]
  );
  const lifeEvents = useMemo(
    () => (charges ? oneOffTotal(charges, month, throughDay) : 0),
    [charges, month, throughDay]
  );
  const categoriesShown = useMemo(
    () => (charges ? categoryDeltas(charges, month, today, hideOneOffs) : []),
    [charges, month, today, hideOneOffs]
  );
  const monthReviews = useMemo(() => {
    return (charges ?? [])
      .filter((charge) => charge.needsReview && charge.date.startsWith(month))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [charges, month]);
  const reviews = monthReviews.slice(0, 5);
  const monthDuplicates = useMemo(() => {
    const reviewIds = new Set(monthReviews.map((charge) => charge.id));
    return findLikelyDuplicates(charges ?? []).filter(
      (item) =>
        !reviewIds.has(item.id) &&
        (item.date.startsWith(month) || item.matchDate.startsWith(month))
    );
  }, [charges, month, monthReviews]);
  const duplicates = monthDuplicates.slice(0, 3);
  const largest = useMemo(() => {
    return (charges ?? [])
      .filter((charge) => {
        if (!charge.date.startsWith(month) || charge.amount <= 0) return false;
        if (throughDay != null && Number(charge.date.slice(8, 10)) > throughDay) {
          return false;
        }
        if (hideOneOffs && charge.oneOff) return false;
        return true;
      })
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 8);
  }, [charges, month, throughDay, hideOneOffs]);

  if (!charges || !comparison) {
    return (
      <p className="text-sm text-[#7A7266]">Loading your ledger…</p>
    );
  }

  const banners: string[] = [];
  if (comparison.partial && comparison.throughDay) {
    banners.push(
      `${parts.name} is still open. Totals run through ${parts.short} ${comparison.throughDay}, and comparisons use that same day-of-month cutoff in earlier months.`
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

  const previousLabel = comparison.previous
    ? comparison.partial && comparison.throughDay
      ? `typical ${monthParts(comparison.previous.month).short} 1–${comparison.throughDay}`
      : `typical ${monthParts(comparison.previous.month).name}`
    : "previous month";
  const maxCategory = categoriesShown[0]?.amount || 1;
  const visibleCategories = expanded ? categoriesShown : categoriesShown.slice(0, 8);
  const categoryHint = comparison.previous
    ? comparison.partial && comparison.throughDay
      ? `Deltas vs typical ${monthParts(comparison.previous.month).short} 1–${comparison.throughDay}, so one-off life events don’t warp the comparison. Click a category to see the charges.`
      : `Deltas vs typical ${monthParts(comparison.previous.month).name}. Click a category to see the charges.`
    : "Click a category to see the charges.";

  const queueHint = queueCopy(monthReviews.length, monthDuplicates.length);
  const showAverage =
    comparison.average != null && !averageRepeatsPrevious(comparison);

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <Eyebrow>Overview</Eyebrow>
          <PageTitle emphasis={parts.name} rest={` ${parts.year}`} />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Segmented
            ariaLabel="Month"
            value={month}
            onChange={(next) => {
              setMonth(next);
              setExpanded(false);
            }}
            options={months.map((key) => ({
              id: key,
              label: monthParts(key).short,
            }))}
          />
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

      <div className="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-[1.15fr_1fr]">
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
          <article className="flex flex-col justify-center rounded-[14px] border border-[rgba(22,19,16,0.1)] bg-[#FFFBF4] px-4 py-4">
            <p className="text-[12px] font-semibold text-[#7A7266]">vs {previousLabel}</p>
            <div className="mt-1.5 flex items-baseline justify-between gap-3">
              <p className="text-[22px] font-semibold tracking-tight tabular-nums">
                {comparison.previous ? formatMoney(comparison.previous.typical) : "—"}
              </p>
              <DeltaText delta={comparison.deltaVsPrevious} />
            </div>
          </article>
          {showAverage && comparison.average ? (
            <article className="flex flex-col justify-center rounded-[14px] border border-[rgba(22,19,16,0.1)] bg-[#FFFBF4] px-4 py-4">
              <p className="text-[12px] font-semibold text-[#7A7266]">
                {averageLabel(
                  comparison.average.months,
                  comparison.partial ? comparison.throughDay : null
                )}
              </p>
              <div className="mt-1.5 flex items-baseline justify-between gap-3">
                <p className="text-[22px] font-semibold tracking-tight tabular-nums">
                  {formatMoney(comparison.average.typical)}
                </p>
                <DeltaText delta={comparison.deltaVsAverage} />
              </div>
            </article>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <Panel title="Where it went" hint={categoryHint}>
          {visibleCategories.length === 0 ? (
            <p className="py-6 text-sm text-[#7A7266]">No spending in this month.</p>
          ) : (
            visibleCategories.map((row) => {
              const width = Math.max(4, Math.round((row.amount / maxCategory) * 100));
              const color = colorFor.get(row.categoryId) ?? "#8A7E72";
              return (
                <Link
                  key={row.categoryId}
                  href={transactionHref({ month, category: row.categoryId })}
                  className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1.5 border-t border-[rgba(22,19,16,0.1)] py-2 first:border-t-0 hover:bg-[rgba(214,62,15,0.04)] sm:grid-cols-[9.25rem_minmax(0,1fr)_5.75rem_5.9rem] sm:gap-2.5"
                >
                  <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-2 text-[13.5px] font-medium">
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ background: color }}
                    />
                    <span className="truncate">{row.name}</span>
                  </span>
                  <span className="col-span-3 col-start-1 row-start-2 h-1.5 overflow-hidden rounded-full bg-[#E8E0D2] sm:col-span-1 sm:col-start-2 sm:row-start-1">
                    <span
                      className="block h-full rounded-full"
                      style={{ width: `${width}%`, background: color }}
                    />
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
  );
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
