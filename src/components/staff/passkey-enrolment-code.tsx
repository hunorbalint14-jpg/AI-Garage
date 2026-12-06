"use client";

import { useState, useTransition } from "react";
import { AigSpinner } from "@/components/ui/aig-spinner";

// While owner MFA is enforced, a first passkey needs a code emailed to the
// account (AI Scan alert 72). Shown when /api/auth/passkey/register/begin
// answers { enrolmentCodeRequired: true }. Sending is a button, not automatic,
// so a re-render can't send a second email.
export function PasskeyEnrolmentCode({ onVerified }: { onVerified: () => void }) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function post(url: string, body?: unknown): Promise<Record<string, unknown> | null> {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      setError((data.error as string) ?? "Something went wrong. Please try again.");
      return null;
    }
    return data;
  }

  function send() {
    setError(null);
    startTransition(async () => {
      const data = await post("/api/auth/passkey/enrolment-code/send");
      if (!data) return;
      if (data.required === false) {
        onVerified();
        return;
      }
      setCode("");
      setSentTo((data.sentTo as string) ?? "your email address");
    });
  }

  function verify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const data = await post("/api/auth/passkey/enrolment-code/verify", { code });
      if (data) onVerified();
    });
  }

  return (
    <div className="flex w-full flex-col gap-3 rounded-xl border p-4 text-left">
      <div>
        <p className="text-sm font-semibold">Confirm your email first</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {sentTo ? (
            <>
              We sent a 6-digit code to <span className="font-medium text-foreground">{sentTo}</span>. It expires in 10
              minutes.
            </>
          ) : (
            "Your first passkey needs a code from your email as well as your password, so nobody else can add one with a stolen password."
          )}
        </p>
      </div>

      {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-500">{error}</p>}

      {sentTo ? (
        <form onSubmit={verify} className="flex flex-col gap-2">
          <label htmlFor="passkey-enrolment-code" className="text-xs font-medium text-muted-foreground">
            Code
          </label>
          <input
            id="passkey-enrolment-code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setError(null);
            }}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            className="w-full rounded-lg border bg-background px-3 py-2 font-mono text-lg tracking-[0.3em]"
            placeholder="000000"
            autoFocus
          />
          <button
            type="submit"
            disabled={pending || code.replace(/\s+/g, "").length !== 6}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-opacity disabled:opacity-50"
          >
            {pending && <AigSpinner />}
            Confirm code
          </button>
          <button
            type="button"
            onClick={send}
            disabled={pending}
            className="text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
          >
            Send a new code
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={send}
          disabled={pending}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-opacity disabled:opacity-50"
        >
          {pending && <AigSpinner />}
          Email me a code
        </button>
      )}
    </div>
  );
}
