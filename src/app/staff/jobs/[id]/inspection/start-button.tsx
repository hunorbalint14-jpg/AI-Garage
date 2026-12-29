"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { startInspection } from "./actions";
import { trySave } from "@/lib/try-save";

export function StartInspectionButton({ jobId, label }: { jobId: string; label: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-2">
      <Button
        onClick={() => {
          setError(null);
          startTransition(async () => {
            const result = await trySave(() => startInspection(jobId));
            if ("error" in result) setError(result.error);
            else router.refresh();
          });
        }}
        loading={pending}
      >
        {label}
      </Button>
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </div>
  );
}
