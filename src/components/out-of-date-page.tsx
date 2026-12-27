"use client";

import { useEffect } from "react";
import { useConfirm } from "@/components/confirm-provider";

// A page left open across a deploy calls server actions the new build doesn't
// have. Next marks that response with this header and the action throws. Forms
// differ in how they handle a throw (many just spin), so watch the response
// itself and ask for a refresh from one place.
const ACTION_NOT_FOUND_HEADER = "x-nextjs-action-not-found";

export function OutOfDatePage({ reload = () => window.location.reload() }: { reload?: () => void }) {
  const confirm = useConfirm();

  useEffect(() => {
    const original = window.fetch;
    let asking = false;

    async function ask() {
      if (asking) return;
      asking = true;
      const refresh = await confirm({
        title: "This page is out of date",
        description:
          "It has been updated since you opened it, so your last click didn't go through. Refresh to continue. Anything you've typed will be lost, so choose Not now if you want to copy it first.",
        confirmLabel: "Refresh",
        cancelLabel: "Not now",
      });
      asking = false;
      if (refresh) reload();
    }

    const watched: typeof fetch = async (...args) => {
      const res = await original(...args);
      if (res.headers.get(ACTION_NOT_FOUND_HEADER) === "1") void ask();
      return res;
    };
    window.fetch = watched;
    return () => {
      // Leave it alone if something else wrapped fetch after us.
      if (window.fetch === watched) window.fetch = original;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirm]);

  return null;
}
