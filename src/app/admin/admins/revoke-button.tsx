"use client";

import { useState, useTransition } from "react";
import { useConfirm } from "@/components/confirm-provider";
import { revokePlatformAdmin } from "./actions";

export function RevokeButton({ userId, email }: { userId: string; email: string }) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function revoke() {
    const ok = await confirm({
      title: `Remove ${email} as an admin?`,
      description: "They lose these admin pages and owner access to every garage straight away. You can invite them again.",
      confirmLabel: "Remove admin",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const res = await revokePlatformAdmin(userId);
      if ("error" in res) setError(res.error);
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={revoke}
        disabled={pending}
        className="rounded border border-[#5a2424] bg-[#3a1a1a] px-2 py-1 text-xs text-[#ff7b7b] hover:bg-[#481f1f] disabled:opacity-50"
      >
        {pending ? "Removing…" : "Remove"}
      </button>
      {error && <p role="alert" className="mt-1 text-xs text-[#ff7b7b]">{error}</p>}
    </>
  );
}
