"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ChevronLeft } from "lucide-react";
import { CustomerMenu } from "./delete-buttons";

// Back / Edit / More rail above the record. `Esc` returns to the list — via
// router.back() when the record was opened from it, so the list comes back with
// its search, segment and page intact rather than reset.
export function RecordTopBar({ customerId, canDelete }: { customerId: string; canDelete: boolean }) {
  const router = useRouter();

  const back = () => {
    if (window.history.length > 1) router.back();
    else router.push("/staff/customers");
  };

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      // A half-written message would be lost.
      if ([...document.querySelectorAll<HTMLTextAreaElement>("main textarea")].some((t) => t.value.trim())) return;
      if (window.history.length > 1) router.back();
      else router.push("/staff/customers");
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [router]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={back}
        className="mr-auto inline-flex items-center gap-1.5 text-sm pointer-coarse:min-h-11 text-ws-text-2 transition-colors hover:text-ws-text"
      >
        <ChevronLeft className="h-[15px] w-[15px]" />
        Customers
        <span className="ml-1 pointer-coarse:hidden rounded-[4px] border border-ws-border px-1.5 py-px text-xs text-ws-text-3">
          Esc
        </span>
      </button>
      <Link
        href={`/staff/customers/${customerId}/edit`}
        className="inline-flex h-[30px] items-center rounded-[8px] pointer-coarse:h-11 border border-ws-border bg-ws-card px-3 text-sm font-medium text-ws-text transition-colors hover:bg-ws-hover"
      >
        Edit
      </Link>
      {canDelete && <CustomerMenu customerId={customerId} />}
    </div>
  );
}
