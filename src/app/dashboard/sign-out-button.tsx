"use client";

import { useState, useTransition } from "react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { signOutWithAudit } from "@/app/sign-out-action";
import { trySave } from "@/lib/try-save";

export function CustomerSignOutButton() {
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

  function handleSignOut() {
    setFailed(false);
    startTransition(async () => {
      if (await trySave(() => signOutWithAudit("customer"))) return setFailed(true);
      window.location.href = "/login";
    });
  }

  return (
    <div className="text-right">
      <button
        type="button"
        disabled={pending}
        onClick={handleSignOut}
        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-gray-300 hover:bg-white/10 hover:text-white transition-colors disabled:opacity-50"
      >
        {pending && <AigSpinner />}
        Sign out
      </button>
      {failed && (
        <p role="alert" className="mt-1.5 max-w-48 text-xs text-red-400">
          The connection dropped, so you may still be signed in. Try again.
        </p>
      )}
    </div>
  );
}
