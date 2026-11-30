"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SpendDelta } from "@/lib/analytics/compare";
import { monthParts } from "@/lib/analytics/months";

export function NoteBanner({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-start gap-3 rounded-[14px] border border-[rgba(184,134,42,0.28)] bg-[#F7E6D2] px-4 py-3 text-[13.5px] leading-snug text-[#5C3B12]">
      <span className="ledger-display mt-px shrink-0 italic text-[#A82E0A]">Note</span>
      <div>{children}</div>
    </div>
  );
}

export function HideOneOffToggle({
  checked,
  onChange,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  id: string;
}) {
  return (
    <label
      htmlFor={id}
      className="inline-flex cursor-pointer select-none items-center gap-2 rounded-full border border-[rgba(22,19,16,0.1)] bg-[#FFFBF4] py-1.5 pr-3 pl-2 text-[12.5px] font-medium text-[#4C453C]"
    >
      <input
        id={id}
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span
        aria-hidden
        className="relative h-[18px] w-[30px] shrink-0 rounded-full border border-[rgba(22,19,16,0.16)] bg-[#E8E0D2] peer-checked:border-[#A82E0A] peer-checked:bg-[#D63E0F] peer-focus-visible:ring-2 peer-focus-visible:ring-[#D63E0F]/40 after:absolute after:top-px after:left-px after:size-3.5 after:rounded-full after:bg-white after:shadow-sm after:transition-transform peer-checked:after:translate-x-3"
      />
      Hide one-off life events
    </label>
  );
}

export function MonthStepper({
  months,
  value,
  onChange,
}: {
  months: string[];
  value: string;
  onChange: (month: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const dialogId = useId();
  const index = months.indexOf(value);
  const parts = monthParts(value);
  const years = new Map<string, string[]>();
  for (const month of [...months].sort((a, b) => b.localeCompare(a))) {
    const year = month.slice(0, 4);
    const list = years.get(year) ?? [];
    list.push(month);
    years.set(year, list);
  }

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <div className="inline-flex items-center gap-0.5 rounded-full border border-[rgba(22,19,16,0.1)] bg-[#E8E0D2] p-[3px]">
        <button
          type="button"
          aria-label="Previous month"
          disabled={index <= 0}
          onClick={() => {
            const next = months[index - 1];
            if (next) onChange(next);
          }}
          className="flex size-8 items-center justify-center rounded-full text-[#4C453C] hover:bg-[#FFFBF4] disabled:opacity-30"
        >
          <ChevronLeft className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={dialogId}
          onClick={() => setOpen((current) => !current)}
          className="rounded-full bg-[#FFFBF4] px-3 py-1.5 text-[13px] font-semibold text-[#161310] shadow-[0_1px_2px_rgba(22,19,16,0.04)]"
        >
          {parts.name} {parts.year}
        </button>
        <button
          type="button"
          aria-label="Next month"
          disabled={index < 0 || index >= months.length - 1}
          onClick={() => {
            const next = months[index + 1];
            if (next) onChange(next);
          }}
          className="flex size-8 items-center justify-center rounded-full text-[#4C453C] hover:bg-[#FFFBF4] disabled:opacity-30"
        >
          <ChevronRight className="size-4" aria-hidden />
        </button>
      </div>
      {open ? (
        <div
          id={dialogId}
          role="dialog"
          aria-label="Choose a month"
          className="absolute left-0 z-30 mt-2 max-h-[min(24rem,70vh)] w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-[rgba(22,19,16,0.1)] bg-[#FFFBF4] p-3 shadow-[0_12px_40px_rgba(22,19,16,0.12)] sm:left-auto sm:right-0"
        >
          {[...years.entries()].map(([year, yearMonths]) => (
            <div key={year} className="mb-3 last:mb-0">
              <p className="mb-1.5 px-1 text-[11px] font-semibold tracking-[0.12em] text-[#7A7266] uppercase">
                {year}
              </p>
              <div className="grid grid-cols-4 gap-1">
                {[...yearMonths].sort().map((month) => {
                  const selected = month === value;
                  return (
                    <button
                      key={month}
                      type="button"
                      aria-current={selected ? "date" : undefined}
                      onClick={() => {
                        onChange(month);
                        setOpen(false);
                      }}
                      className={cn(
                        "rounded-lg px-1 py-1.5 text-[13px] font-medium text-[#4C453C] hover:bg-[#F3EEE4]",
                        selected && "bg-[#161310] text-[#FFFBF4] hover:bg-[#161310]"
                      )}
                    >
                      {monthParts(month).short}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function Segmented({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: Array<{ id: string; label: string }>;
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full border border-[rgba(22,19,16,0.1)] bg-[#E8E0D2] p-[3px]"
    >
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(option.id)}
            className={cn(
              "shrink-0 rounded-full px-3 py-1.5 text-[13px] font-semibold text-[#4C453C]",
              selected && "bg-[#FFFBF4] text-[#161310] shadow-[0_1px_2px_rgba(22,19,16,0.04)]"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Panel({
  title,
  hint,
  children,
  className,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-2xl border border-[rgba(22,19,16,0.1)] bg-[#FFFBF4] px-4 pt-4 pb-3 sm:px-5",
        className
      )}
    >
      <h2 className="text-[15px] font-semibold tracking-tight text-[#161310]">{title}</h2>
      {hint ? <p className="mt-1 mb-3 text-[12.5px] leading-snug text-[#7A7266]">{hint}</p> : null}
      {children}
    </section>
  );
}

export function DeltaText({ delta, className }: { delta: SpendDelta; className?: string }) {
  const tone =
    delta.tone === "down"
      ? "text-[#1C6B42]"
      : delta.tone === "up"
        ? "text-[#B42318]"
        : "text-[#7A7266]";
  return (
    <span className={cn("font-semibold tabular-nums", tone, className)}>{delta.label}</span>
  );
}

export function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1.5 text-[11px] font-semibold tracking-[0.14em] text-[#A82E0A] uppercase">
      {children}
    </p>
  );
}

export function PageTitle({
  emphasis,
  rest,
}: {
  emphasis: string;
  rest?: string;
}) {
  return (
    <h1 className="ledger-display text-[30px] leading-none font-medium tracking-tight text-[#161310] md:text-[40px]">
      <em className="italic">{emphasis}</em>
      {rest}
    </h1>
  );
}
