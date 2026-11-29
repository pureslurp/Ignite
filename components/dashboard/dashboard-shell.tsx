"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  List,
  Upload,
  PieChart,
  Wallet,
  Settings,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/providers/auth-provider";

const nav = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/transactions", label: "Transactions", icon: List },
  { href: "/reports", label: "Reports", icon: PieChart },
  { href: "/budgets", label: "Budgets", icon: Wallet },
  { href: "/import", label: "Import", icon: Upload },
  { href: "/settings", label: "Settings", icon: Settings },
];

function NavLinks({
  onNavigate,
  compact = false,
}: {
  onNavigate?: () => void;
  compact?: boolean;
}) {
  const pathname = usePathname();
  return (
    <nav className={cn("flex gap-0.5", compact ? "flex-row" : "flex-col")}>
      {nav.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            className={cn(
              "flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-sm font-medium text-[#4C453C] transition-colors",
              compact && "shrink-0 px-2 py-1.5 text-[12px]",
              active
                ? "bg-[#FFFBF4] text-[#161310] shadow-[0_1px_2px_rgba(22,19,16,0.04)]"
                : "hover:bg-[rgba(255,251,244,0.6)] hover:text-[#161310]"
            )}
          >
            <Icon
              className={cn("size-4 shrink-0", active ? "text-[#D63E0F]" : "opacity-80")}
            />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const { signOut, user } = useAuth();

  return (
    <div className="ledger-app flex min-h-screen flex-col md:flex-row">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-[rgba(22,19,16,0.1)] bg-[#E9E2D4] px-3 py-2.5 md:hidden">
        <Link href="/dashboard" className="flex shrink-0 items-center gap-2">
          <Image
            src="/brand/ignite-logo.png"
            alt=""
            width={28}
            height={28}
            className="rounded-[8px]"
          />
          <span className="ledger-display text-[20px] leading-none font-semibold tracking-tight">
            Ignite
          </span>
        </Link>
        <Button
          variant="ghost"
          size="sm"
          className="text-[#4C453C] hover:bg-transparent hover:text-[#161310]"
          onClick={() => signOut()}
        >
          Sign out
        </Button>
      </header>

      <aside className="sticky top-0 hidden h-screen w-[232px] shrink-0 flex-col border-r border-[rgba(22,19,16,0.1)] bg-[#E9E2D4] px-4 pt-5 pb-4 md:flex">
        <Link href="/dashboard" className="mb-5 flex items-center gap-2.5 px-2">
          <Image
            src="/brand/ignite-logo.png"
            alt=""
            width={34}
            height={34}
            className="rounded-[9px]"
          />
          <span>
            <span className="ledger-display block text-[22px] leading-none font-semibold tracking-tight">
              Ignite
            </span>
            <span className="mt-1 block text-[10px] font-medium tracking-[0.12em] text-[#7A7266] uppercase">
              Spending
            </span>
          </span>
        </Link>
        <div className="flex-1 overflow-y-auto">
          <NavLinks />
        </div>
        <div className="mt-4 border-t border-[rgba(22,19,16,0.1)] px-2 pt-3 text-[11px] leading-snug text-[#7A7266]">
          <p className="truncate text-[#4C453C]">{user?.email}</p>
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 w-full justify-start px-0 text-[#4C453C] hover:bg-transparent hover:text-[#161310]"
            onClick={() => signOut()}
          >
            Sign out
          </Button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 px-4 py-4 pb-24 md:px-10 md:py-7 md:pb-7">{children}</main>
      <nav
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t border-[rgba(22,19,16,0.1)] bg-[#E9E2D4] px-1 pt-1 pb-[max(0.4rem,env(safe-area-inset-bottom))] md:hidden"
      >
        <BottomTabs />
      </nav>
    </div>
  );
}

function BottomTabs() {
  const pathname = usePathname();
  return (
    <>
      {nav.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-w-0 flex-col items-center gap-1 rounded-lg px-0.5 py-1.5 text-[10px] leading-[1.15] font-medium text-[#4C453C]",
              active && "bg-[#FFFBF4] text-[#161310]"
            )}
          >
            <Icon
              className={cn("size-4 shrink-0", active ? "text-[#D63E0F]" : "opacity-80")}
              aria-hidden
            />
            <span className="w-full text-center">{label}</span>
          </Link>
        );
      })}
    </>
  );
}
