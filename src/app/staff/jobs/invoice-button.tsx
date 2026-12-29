"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { trySave } from "@/lib/try-save";
import { createInvoiceFromJob } from "../invoices/actions";

// One-click Invoice on unbilled job cards (UX review F8): runs the existing
// create-invoice-from-job action and lands on the draft invoice.
export function InvoiceButton({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run() {
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => createInvoiceFromJob(jobId));
      if ("error" in result) setError(result.error);
      else router.push(`/staff/invoices/${result.invoiceId}`);
    });
  }

  return (
    <>
    <Button
      type="button"
      size="xs"
      variant="outline"
      className="relative z-10 pointer-coarse:h-11 pointer-coarse:px-4"
      onClick={run}
      disabled={pending}
    >
      {pending ? "Creating…" : "Invoice"}
    </Button>
    {error && <p role="alert" className="basis-full text-xs text-ws-red">{error}</p>}
    </>
  );
}
