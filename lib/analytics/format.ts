export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export function formatMoney(n: number): string {
  const abs = Math.abs(n);
  const body = abs.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return (n < 0 ? "−$" : "$") + body;
}

/** Compact delta dollars, matching the ledger mock: +$46, −$1,764. */
export function formatDeltaDollars(n: number): string {
  const abs = Math.abs(Math.round(n));
  const body = abs.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return (n < 0 ? "−$" : "+$") + body;
}
