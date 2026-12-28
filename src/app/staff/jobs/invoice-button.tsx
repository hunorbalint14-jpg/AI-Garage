"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { createInvoiceFromJob } from "../invoices/actions";

// One-click Invoice on unbilled job cards (UX review F8): runs the existing
// create-invoice-from-job action and lands on the draft invoice.
export function InvoiceButton({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(false);

  function run() {
    setError(false);
    startTransition(async () => {
      const result = await createInvoiceFromJob(jobId);
      if ("error" in result) setError(true);
      else router.push(`/staff/invoices/${result.invoiceId}`);
    });
  }

  return (
    <Button
      type="button"
      size="xs"
      variant={error ? "destructive" : "outline"}
      className="relative z-10"
      onClick={run}
      disabled={pending}
    >
      {pending ? "Creating…" : error ? "Failed, try again" : "Invoice"}
    </Button>
  );
}
