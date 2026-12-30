"use client";

import { useState, useTransition } from "react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { signOutWithAudit } from "@/app/sign-out-action";
import { trySave } from "@/lib/try-save";

export function SignOutButton({ dark = true }: { dark?: boolean }) {
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

  function handleSignOut() {
    setFailed(false);
    startTransition(async () => {
      if (await trySave(() => signOutWithAudit("staff"))) return setFailed(true);
      window.location.href = "/staff/login";
    });
  }

  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={handleSignOut}
        className={`inline-flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 pointer-coarse:py-3 text-xs font-medium transition-colors disabled:opacity-50 ${
          dark
            ? "border border-white/10 bg-white/5 text-gray-300 hover:bg-white/10 hover:text-white"
            : "border border-ws-border bg-ws-card text-ws-text-2 hover:bg-ws-hover hover:text-ws-text"
        }`}
      >
        {pending && <AigSpinner />}
        Sign out
      </button>
      {failed && (
        <p role="alert" className="mt-1.5 text-xs text-ws-red">
          The connection dropped, so you may still be signed in. Try again.
        </p>
      )}
    </>
  );
}
