"use client";

import { useMemo } from "react";
import type { LedgerCharge } from "@/lib/analytics/charges";
import { categoryMonthTrend } from "@/lib/analytics/category-trend";
import { formatMoney } from "@/lib/analytics/format";
import { monthParts } from "@/lib/analytics/months";
import { DeltaText } from "@/components/ledger/chrome";
import { cn } from "@/lib/utils";

function compactMoney(amount: number): string {
  const abs = Math.abs(amount);
  if (abs < 1000) {
    const body = abs.toLocaleString("en-US", {
      maximumFractionDigits: abs >= 100 ? 0 : 2,
      minimumFractionDigits: 0,
    });
    return `${amount < 0 ? "−$" : "$"}${body}`;
  }
  const thousands = abs / 1000;
  const body =
    thousands >= 10
      ? Math.round(thousands).toLocaleString("en-US")
      : thousands.toFixed(1).replace(/\.0$/, "");
  return `${amount < 0 ? "−$" : "$"}${body}k`;
}

export function CategoryMonthTrend({
  charges,
  categoryId,
  categoryName,
  color,
  month,
  today,
  hideOneOffs,
  onSelectMonth,
}: {
  charges: LedgerCharge[];
  categoryId: string;
  categoryName: string;
  color: string;
  month: string;
  today: string;
  hideOneOffs: boolean;
  onSelectMonth: (month: string) => void;
}) {
  const trend = useMemo(
    () => categoryMonthTrend(charges, categoryId, month, today, hideOneOffs),
    [charges, categoryId, month, today, hideOneOffs]
  );
  const peak = Math.max(...trend.months.map((entry) => entry.amount), 0);
  const parts = monthParts(month);
  const previousParts = monthParts(trend.previousMonth);
  const averageLabel =
    trend.averageSpan === 12 ? "12-month average" : "6-month average";

  return (
    <section
      aria-label={`${categoryName} month over month`}
      className="rounded-2xl border border-[rgba(22,19,16,0.1)] bg-[#FFFBF4] px-3 py-3 sm:px-5 sm:py-4"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-[15px] font-semibold tracking-tight text-[#161310]">
          {categoryName}
        </h2>
        <p className="text-[12px] text-[#7A7266]">
          {hideOneOffs
            ? "Typical spending, one-off life events hidden"
            : "All spending, including one-off life events"}
        </p>
      </div>

      <div
        role="group"
        aria-label="Last 6 months"
        className="grid grid-cols-6 items-end gap-1 sm:gap-2"
      >
        {trend.months.map((entry) => {
          const monthLabel = monthParts(entry.month);
          const height =
            peak > 0 ? Math.max(entry.amount > 0 ? 8 : 2, (entry.amount / peak) * 100) : 2;
          const caption = entry.partial ? "partial" : "";
          return (
            <button
              key={entry.month}
              type="button"
              aria-pressed={entry.selected}
              aria-label={`${monthLabel.name} ${monthLabel.year}${
                entry.partial ? ", partial month" : ""
              }, ${formatMoney(entry.amount)}`}
              onClick={() => onSelectMonth(entry.month)}
              className={cn(
                "flex min-w-0 flex-col items-center gap-1 rounded-lg px-0.5 py-1 text-center touch-manipulation",
                entry.selected
                  ? "bg-[rgba(214,62,15,0.08)]"
                  : "hover:bg-[rgba(22,19,16,0.04)]"
              )}
            >
              <span className="w-full text-[10px] leading-none font-semibold tabular-nums text-[#4C453C] sm:text-[11px]">
                <span className="sm:hidden">{compactMoney(entry.amount)}</span>
                <span className="hidden sm:inline">{formatMoney(entry.amount)}</span>
              </span>
              <span className="flex h-16 w-full items-end justify-center sm:h-20">
                <span
                  className={cn(
                    "w-[70%] max-w-8 rounded-t-[5px] sm:max-w-10",
                    entry.selected ? "opacity-100" : "opacity-45"
                  )}
                  style={{
                    height: `${height}%`,
                    background: color,
                    outline: entry.selected ? "2px solid #161310" : undefined,
                    outlineOffset: entry.selected ? "1px" : undefined,
                  }}
                />
              </span>
              <span
                className={cn(
                  "w-full text-[10px] leading-tight font-medium sm:text-[11px]",
                  entry.selected ? "text-[#161310]" : "text-[#7A7266]"
                )}
              >
                <span className="block sm:hidden">{monthLabel.short}</span>
                <span className="hidden sm:block">
                  {entry.partial
                    ? `${monthLabel.short} · partial`
                    : monthLabel.short}
                </span>
                <span className="block min-h-[1em] text-[9px] font-semibold tracking-wide uppercase sm:hidden">
                  {caption}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 border-t border-[rgba(22,19,16,0.1)] pt-3">
        <p className="text-[12px] text-[#7A7266]">
          {trend.partial && trend.throughDay
            ? `${parts.name} through ${parts.short} ${trend.throughDay}`
            : `${parts.name} ${parts.year}`}
        </p>
        <p className="mt-1 text-[22px] leading-none font-semibold tracking-tight tabular-nums text-[#161310] sm:text-[26px]">
          {formatMoney(trend.current)}
        </p>
        <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <p className="text-[12.5px] text-[#4C453C]">
            vs {previousParts.name}{" "}
            <DeltaText delta={trend.deltaVsPrevious} className="text-[12.5px]" />
            {trend.previous != null ? (
              <span className="text-[#7A7266]">
                {" "}
                · {formatMoney(trend.previous)}
              </span>
            ) : (
              <span className="text-[#7A7266]"> · no charges that month</span>
            )}
          </p>
          <p className="text-[12.5px] text-[#4C453C]">
            vs {averageLabel}{" "}
            <DeltaText delta={trend.deltaVsAverage} className="text-[12.5px]" />
            {trend.average != null ? (
              <span className="text-[#7A7266]">
                {" "}
                · {formatMoney(trend.average)}
              </span>
            ) : (
              <span className="text-[#7A7266]"> · not enough history</span>
            )}
          </p>
        </div>
      </div>
    </section>
  );
}
