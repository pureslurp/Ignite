"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  LabelList,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useCategories, useTransactions } from "@/hooks/use-live-data";
import { chargeFromTransaction, normalizeMerchant } from "@/lib/analytics/charges";
import { displayCategoryColor } from "@/lib/analytics/colors";
import { transactionHref } from "@/lib/analytics/drill";
import { formatMoney, roundMoney } from "@/lib/analytics/format";
import {
  isYearMonth,
  localToday,
  monthParts,
  monthsInRange,
  partialCutoff,
  shiftMonth,
} from "@/lib/analytics/months";
import { detectRecurring, type RecurringStatus } from "@/lib/analytics/recurring";
import { UNCATEGORIZED_ID } from "@/lib/constants";
import {
  Eyebrow,
  HideOneOffToggle,
  NoteBanner,
  PageTitle,
  Panel,
  Segmented,
} from "@/components/ledger/chrome";

const HIDE_KEY = "ignite-hide-one-offs";
const OTHER = "other";
const OTHER_COLOR = "#C4B8A4";

type Preset = "3" | "6" | "12" | "custom";

export function ReportsView() {
  const transactions = useTransactions();
  const categories = useCategories();
  const today = localToday();
  const endDefault = today.slice(0, 7);
  const [preset, setPreset] = useState<Preset>("3");
  const [customFrom, setCustomFrom] = useState(shiftMonth(endDefault, -2));
  const [customTo, setCustomTo] = useState(endDefault);
  const [hideOneOffs, setHideOneOffs] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (localStorage.getItem(HIDE_KEY) === "1") setHideOneOffs(true);
  }, []);

  function toggleHide(next: boolean) {
    setHideOneOffs(next);
    localStorage.setItem(HIDE_KEY, next ? "1" : "0");
  }

  const range = useMemo(() => {
    if (preset === "custom") {
      const from = isYearMonth(customFrom) ? customFrom : endDefault;
      const to = isYearMonth(customTo) ? customTo : endDefault;
      return from <= to ? { from, to } : { from: to, to: from };
    }
    const count = Number(preset);
    return { from: shiftMonth(endDefault, 1 - count), to: endDefault };
  }, [preset, customFrom, customTo, endDefault]);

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

  const model = useMemo(() => {
    if (!charges) return null;
    const months = monthsInRange(range.from, range.to);
    const totals = new Map<string, { name: string; total: number }>();
    for (const charge of charges) {
      const month = charge.date.slice(0, 7);
      if (month < range.from || month > range.to || charge.amount === 0) continue;
      if (hideOneOffs && charge.oneOff) continue;
      const current = totals.get(charge.categoryId) ?? {
        name: charge.categoryName,
        total: 0,
      };
      current.total = roundMoney(current.total + charge.amount);
      totals.set(charge.categoryId, current);
    }
    const ranked = [...totals.entries()].sort(
      (a, b) => b[1].total - a[1].total || a[1].name.localeCompare(b[1].name)
    );
    const focus = ranked.slice(0, 7).map(([id]) => id);
    const focusSet = new Set(focus);
    const rows = months.map((month) => {
      const throughDay = partialCutoff(month, today);
      const partial = throughDay != null;
      const row: Record<string, string | number> = {
        month,
        label: `${monthParts(month).short}${partial ? " · partial" : ""}`,
        total: 0,
        [OTHER]: 0,
      };
      for (const id of focus) row[id] = 0;
      for (const charge of charges) {
        if (!charge.date.startsWith(month) || charge.amount === 0) continue;
        if (throughDay != null && Number(charge.date.slice(8, 10)) > throughDay) continue;
        if (hideOneOffs && charge.oneOff) continue;
        row.total = roundMoney(Number(row.total) + charge.amount);
        const key = focusSet.has(charge.categoryId) ? charge.categoryId : OTHER;
        row[key] = roundMoney(Number(row[key] ?? 0) + charge.amount);
      }
      return row;
    });
    const oneOff = charges.reduce((sum, charge) => {
      const month = charge.date.slice(0, 7);
      if (month < range.from || month > range.to || !charge.oneOff) return sum;
      return roundMoney(sum + charge.amount);
    }, 0);
    return { months, ranked, focus, rows, oneOff };
  }, [charges, range, hideOneOffs, today]);

  const merchants = useMemo(() => {
    if (!charges) return [];
    const map = new Map<
      string,
      {
        merchant: string;
        categoryId: string;
        categoryName: string;
        total: number;
        count: number;
        byMonth: Record<string, number>;
      }
    >();
    for (const charge of charges) {
      const month = charge.date.slice(0, 7);
      if (month < range.from || month > range.to || charge.amount === 0) continue;
      if (hideOneOffs && charge.oneOff) continue;
      if (selectedId && charge.categoryId !== selectedId) continue;
      const key = normalizeMerchant(charge.merchant) || "unknown";
      const current = map.get(key) ?? {
        merchant: charge.merchant,
        categoryId: charge.categoryId,
        categoryName: charge.categoryName,
        total: 0,
        count: 0,
        byMonth: {},
      };
      current.total = roundMoney(current.total + charge.amount);
      current.count += 1;
      current.byMonth[month] = roundMoney((current.byMonth[month] ?? 0) + charge.amount);
      map.set(key, current);
    }
    return [...map.values()].sort((a, b) => b.total - a.total).slice(0, 8);
  }, [charges, range, hideOneOffs, selectedId]);

  const recurring = useMemo(() => {
    if (!charges) return [];
    return detectRecurring(charges, range, {
      partialEnd: partialCutoff(range.to, today) != null,
    });
  }, [charges, range, today]);

  if (!charges || !model) {
    return <p className="text-sm text-[#7A7266]">Loading your ledger…</p>;
  }

  const monthCount = model.months.length;
  const title =
    preset === "custom"
      ? { emphasis: "Custom range", rest: "" }
      : monthCount === 3
        ? { emphasis: "Three months", rest: " in view" }
        : monthCount === 6
          ? { emphasis: "Six months", rest: " in view" }
          : monthCount === 12
            ? { emphasis: "Twelve months", rest: " in view" }
            : { emphasis: `${monthCount} months`, rest: " in view" };
  const span = `${monthParts(range.from).short} ${monthParts(range.from).year} – ${monthParts(range.to).short} ${monthParts(range.to).year}`;
  const selected = model.ranked.find(([id]) => id === selectedId);
  const endPartial = partialCutoff(range.to, today) != null;
  const banners: string[] = [];
  if (endPartial) {
    banners.push(
      `${monthParts(range.to).name} is still open, so the last bar is a partial month and a missing subscription may simply not have posted yet.`
    );
  }
  if (hideOneOffs && model.oneOff > 0) {
    banners.push(
      `Hiding one-off life events keeps ${formatMoney(model.oneOff)} from flattening every other category.`
    );
  } else if (!hideOneOffs && model.oneOff > 0) {
    banners.push(
      `This range includes ${formatMoney(model.oneOff)} in one-off life events. Hide them to see a typical month.`
    );
  }

  const series = [
    ...model.focus.map((id) => ({
      id,
      name: model.ranked.find(([key]) => key === id)?.[1].name ?? id,
      color: colorFor.get(id) ?? "#8A7E72",
    })),
    { id: OTHER, name: "Everything else", color: OTHER_COLOR },
  ];

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <Eyebrow>Reports</Eyebrow>
          <PageTitle emphasis={title.emphasis} rest={title.rest} />
          <p className="mt-2 text-[13px] text-[#7A7266]">{span}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Segmented
            ariaLabel="Date range"
            value={preset}
            onChange={(id) => {
              setPreset(id as Preset);
              setSelectedId(null);
            }}
            options={[
              { id: "3", label: "3 months" },
              { id: "6", label: "6 months" },
              { id: "12", label: "12 months" },
              { id: "custom", label: "Custom" },
            ]}
          />
          <HideOneOffToggle
            id="reports-hide-one-offs"
            checked={hideOneOffs}
            onChange={toggleHide}
          />
        </div>
      </div>

      {preset === "custom" ? (
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <label className="text-[12px] font-semibold text-[#7A7266]">
            From
            <input
              type="month"
              value={customFrom}
              onChange={(event) => setCustomFrom(event.target.value)}
              className="mt-1 block rounded-[10px] border border-[rgba(22,19,16,0.16)] bg-[#FFFBF4] px-2.5 py-1.5 text-[13px] text-[#161310]"
            />
          </label>
          <label className="text-[12px] font-semibold text-[#7A7266]">
            To
            <input
              type="month"
              value={customTo}
              onChange={(event) => setCustomTo(event.target.value)}
              className="mt-1 block rounded-[10px] border border-[rgba(22,19,16,0.16)] bg-[#FFFBF4] px-2.5 py-1.5 text-[13px] text-[#161310]"
            />
          </label>
        </div>
      ) : null}

      {banners.map((banner) => (
        <NoteBanner key={banner}>{banner}</NoteBanner>
      ))}

      <Panel
        title="Spending over time"
        hint={
          hideOneOffs
            ? "Typical spending, life events removed. Click a category below to see its merchants."
            : "All spending, including one-off life events. Click a category below to see its merchants."
        }
        className="pb-4"
      >
        <div className="h-[280px] w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={model.rows} margin={{ top: 28, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="rgba(22,19,16,0.08)" />
              <XAxis
                dataKey="label"
                tick={{ fill: "#161310", fontSize: 12, fontWeight: 650 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(value) =>
                  Number(value) >= 1000 ? `${Math.round(Number(value) / 1000)}k` : String(value)
                }
                tick={{ fill: "#7A7266", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                width={36}
              />
              <Tooltip
                cursor={{ fill: "rgba(214,62,15,0.05)" }}
                content={<ChartTooltip series={series} />}
              />
              {series.map((item) => (
                <Bar
                  key={item.id}
                  dataKey={item.id}
                  name={item.name}
                  stackId="spend"
                  fill={item.color}
                  radius={item.id === OTHER ? [3, 3, 0, 0] : undefined}
                  maxBarSize={128}
                  isAnimationActive={false}
                />
              ))}
              <Line
                dataKey="total"
                stroke="none"
                dot={false}
                activeDot={false}
                legendType="none"
                isAnimationActive={false}
              >
                <LabelList
                  dataKey="total"
                  position="top"
                  formatter={(value) => formatAxisTotal(value)}
                  style={{ fill: "#161310", fontSize: 12, fontWeight: 700 }}
                />
              </Line>
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-3.5 gap-y-2">
          {series.map((item) => (
            <span key={item.id} className="inline-flex items-center gap-1.5 text-[12px] text-[#4C453C]">
              <span className="size-2 rounded-full" style={{ background: item.color }} />
              {item.name}
            </span>
          ))}
        </div>
      </Panel>

      <div className="mt-4">
        <Panel
          title="By category"
          hint={
            selected
              ? `Selected: ${selected[1].name}. Click the row again to clear it.`
              : "Click a row to see its merchants."
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-[13.5px]">
              <thead>
                <tr>
                  <th className="pb-2 text-left text-[11.5px] font-semibold tracking-wide text-[#7A7266] uppercase">
                    Category
                  </th>
                  {model.months.map((month) => (
                    <th
                      key={month}
                      className="pb-2 text-right text-[11.5px] font-semibold tracking-wide text-[#7A7266] uppercase"
                    >
                      {monthParts(month).short}
                    </th>
                  ))}
                  <th className="pb-2 text-right text-[11.5px] font-semibold tracking-wide text-[#7A7266] uppercase">
                    Total
                  </th>
                  <th className="pb-2 text-right text-[11.5px] font-semibold tracking-wide text-[#7A7266] uppercase">
                    Trend
                  </th>
                </tr>
              </thead>
              <tbody>
                {model.ranked.map(([id, info]) => {
                  const perMonth = model.months.map((month) =>
                    monthAmount(charges, month, id, hideOneOffs, today)
                  );
                  const color = colorFor.get(id) ?? "#8A7E72";
                  const active = selectedId === id;
                  return (
                    <tr
                      key={id}
                      onClick={() => setSelectedId((current) => (current === id ? null : id))}
                      className={active ? "bg-[rgba(214,62,15,0.07)]" : "cursor-pointer hover:bg-[rgba(214,62,15,0.04)]"}
                    >
                      <td className="border-t border-[rgba(22,19,16,0.1)] py-2.5 pr-3">
                        <span className="inline-flex items-center gap-2 font-medium">
                          <span className="size-2 rounded-full" style={{ background: color }} />
                          {info.name}
                        </span>
                      </td>
                      {perMonth.map((value, index) => (
                        <td
                          key={model.months[index]}
                          className="border-t border-[rgba(22,19,16,0.1)] py-2.5 text-right tabular-nums"
                        >
                          {value ? formatMoney(value) : "—"}
                        </td>
                      ))}
                      <td className="border-t border-[rgba(22,19,16,0.1)] py-2.5 text-right font-semibold tabular-nums">
                        {formatMoney(info.total)}
                      </td>
                      <td className="border-t border-[rgba(22,19,16,0.1)] py-2.5">
                        <Sparkline values={perMonth} color={color} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {model.ranked.length === 0 ? (
            <p className="py-4 text-sm text-[#7A7266]">No spending in this range.</p>
          ) : null}
        </Panel>
      </div>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Panel
          title={selected ? `${selected[1].name} · merchants` : "Top merchants"}
          hint={
            selected
              ? "Charges in this category for the range. Open one to see the transactions."
              : "Largest merchants across every category."
          }
        >
          {merchants.length === 0 ? (
            <p className="py-2 text-sm text-[#7A7266]">No merchants in this slice.</p>
          ) : (
            merchants.map((merchant) => (
              <Link
                key={merchant.merchant}
                href={transactionHref({
                  from: range.from,
                  to: range.to,
                  category: selectedId ?? merchant.categoryId,
                  merchant: merchant.merchant,
                })}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-[rgba(22,19,16,0.1)] py-2 first:border-t-0"
              >
                <span>
                  <span className="block text-[13.5px] font-semibold">{merchant.merchant}</span>
                  <span className="block text-[12px] text-[#7A7266]">
                    {merchant.categoryName} · {merchant.count} charge
                    {merchant.count === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="text-[14px] font-semibold tabular-nums">
                  {formatMoney(merchant.total)}
                </span>
              </Link>
            ))
          )}
        </Panel>

        <Panel
          title="Recurring & subscriptions"
          hint="Same merchant, similar amount, about once a month. A busy shop or a one-off is left off this list."
        >
          {recurring.length === 0 ? (
            <p className="py-2 text-sm text-[#7A7266]">
              Nothing repeated monthly in this range yet.
            </p>
          ) : (
            recurring.map((item) => (
              <Link
                key={item.merchant}
                href={transactionHref({
                  from: range.from,
                  to: range.to,
                  merchant: item.merchant,
                })}
                className="grid grid-cols-1 gap-1 border-t border-[rgba(22,19,16,0.1)] py-2.5 first:border-t-0 sm:grid-cols-[1.2fr_0.7fr_1fr]"
              >
                <span>
                  <span className="block text-[13.5px] font-semibold">{item.merchant}</span>
                  <span className="block text-[12px] text-[#7A7266]">
                    {item.categoryName} · {item.cadence}
                  </span>
                </span>
                <span>
                  <span className="block text-[13.5px] tabular-nums">
                    {item.amount == null ? "Variable" : formatMoney(item.amount)}
                  </span>
                  <span className="block text-[12px] text-[#7A7266]">{item.amountNote}</span>
                </span>
                <span className={`text-[12px] font-semibold ${statusClass(item.status)}`}>
                  {item.statusLabel}
                </span>
              </Link>
            ))
          )}
        </Panel>
      </div>
    </div>
  );
}

function monthAmount(
  charges: ReturnType<typeof chargeFromTransaction>[],
  month: string,
  categoryId: string,
  hideOneOffs: boolean,
  today: string
): number {
  const throughDay = partialCutoff(month, today);
  let total = 0;
  for (const charge of charges) {
    if (charge.categoryId !== categoryId || !charge.date.startsWith(month)) continue;
    if (charge.amount === 0) continue;
    if (throughDay != null && Number(charge.date.slice(8, 10)) > throughDay) continue;
    if (hideOneOffs && charge.oneOff) continue;
    total += charge.amount;
  }
  return roundMoney(total);
}

function Sparkline({ values, color }: { values: number[]; color: string }) {
  const width = 72;
  const height = 22;
  const max = Math.max(...values, 1);
  const step = width / (values.length - 1 || 1);
  const points = values
    .map((value, index) => {
      const x = index * step;
      const y = height - (value / max) * height * 0.86 - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg className="ml-auto block" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function statusClass(status: RecurringStatus): string {
  if (status === "on_track") return "text-[#1C6B42]";
  if (status === "new" || status === "amount_changed") return "text-[#A82E0A]";
  if (status === "missing") return "text-[#8A5A10]";
  return "text-[#7A7266]";
}

function formatAxisTotal(value: unknown): string {
  const amount = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(amount) || amount === 0) return "";
  return formatMoney(amount);
}

function ChartTooltip({
  active,
  payload,
  label,
  series,
}: {
  active?: boolean;
  payload?: Array<{ dataKey?: unknown; value?: unknown; name?: string; color?: string }>;
  label?: string;
  series: Array<{ id: string; name: string; color: string }>;
}) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((entry) => entry.dataKey !== "total" && Number(entry.value) > 0);
  return (
    <div className="rounded-xl border border-[rgba(22,19,16,0.12)] bg-[#FFFBF4] px-3 py-2 text-[12px] shadow-sm">
      <p className="mb-1 font-semibold">{label}</p>
      {rows.map((entry) => {
        const known = series.find((item) => item.id === entry.dataKey);
        return (
          <p key={String(entry.dataKey)} className="flex justify-between gap-4 tabular-nums">
            <span>{known?.name ?? entry.name}</span>
            <span>{formatMoney(Number(entry.value))}</span>
          </p>
        );
      })}
    </div>
  );
}
