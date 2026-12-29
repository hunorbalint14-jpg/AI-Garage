"use client";

import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/staff/form-dialog";

// Shown after returning from Stripe (checkout or the billing portal). The page
// has already reconciled the live tier from Stripe before rendering, so
// `planName` is the up-to-date plan. Dismiss clears the ?upgraded flag.
export function UpgradeSuccessModal({ planName }: { planName: string }) {
  const router = useRouter();
  const done = () => router.replace("/staff/settings/billing");
  return (
    <FormDialog title={`You're on ${planName}`} onClose={done} className="max-w-sm">
      <p className="flex items-center gap-2 text-sm text-ws-text-2">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-ws-green" aria-hidden />
        Your plan has been updated.
      </p>
      <Button className="mt-5 w-full" onClick={done}>
        Done
      </Button>
    </FormDialog>
  );
}
