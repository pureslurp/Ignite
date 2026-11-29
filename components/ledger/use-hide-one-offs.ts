"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/providers/auth-provider";

function storageKey(uid: string): string {
  return `ignite-hide-one-offs:${uid}`;
}

/** Missing preference means typical spending: one-offs start hidden. */
export function hideOneOffsFromStored(stored: string | null): boolean {
  if (stored == null) return true;
  return stored !== "0";
}

export function useHideOneOffs(): [boolean, (next: boolean) => void] {
  const { user } = useAuth();
  const uid = user?.uid ?? "local";
  const [hideOneOffs, setHideOneOffs] = useState(() => {
    if (typeof window === "undefined") return true;
    return hideOneOffsFromStored(localStorage.getItem(storageKey(uid)));
  });

  useEffect(() => {
    setHideOneOffs(
      hideOneOffsFromStored(localStorage.getItem(storageKey(uid)))
    );
  }, [uid]);

  function toggle(next: boolean) {
    setHideOneOffs(next);
    localStorage.setItem(storageKey(uid), next ? "1" : "0");
  }

  return [hideOneOffs, toggle];
}
