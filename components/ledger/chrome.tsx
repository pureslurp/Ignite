"use client";

import { cn } from "@/lib/utils";
import type { SpendDelta } from "@/lib/analytics/compare";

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
