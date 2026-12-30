"use client";

import { useState, useTransition } from "react";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";
import { emailStatement } from "../payment-actions";

export function EmailStatementButton({
  customerId,
  email,
  period,
  fromIso,
  toIso,
}: {
  customerId: string;
  email: string;
  period: string;
  fromIso: string;
  toIso: string;
}) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function send() {
    const ok = await confirm({
      title: "Email this statement?",
      description: `The statement for ${period} goes to ${email} now.`,
      confirmLabel: "Send statement",
    });
    if (!ok) return;
    setResult(null);
    startTransition(async () => {
      const res = await trySave(() => emailStatement(customerId, { fromIso, toIso }));
      setResult("error" in res ? { ok: false, text: res.error } : { ok: true, text: `Sent to ${email}.` });
    });
  }

  return (
    <>
      <Button size="sm" onClick={send} loading={pending}>
        <Mail className="h-3.5 w-3.5" /> Email
      </Button>
      {result && (
        <p role={result.ok ? "status" : "alert"} className={`text-sm ${result.ok ? "text-ws-green" : "text-ws-red"}`}>
          {result.text}
        </p>
      )}
    </>
  );
}
