"use client";

import { useState, useTransition } from "react";
import { AuthError, AuthField, AuthSubmit } from "@/components/auth-fields";
import { authCardCls, authLinkCls } from "@/components/auth-styles";
import { trySave } from "@/lib/try-save";
import { requestPasswordReset } from "./actions";

export function ForgotPasswordForm({ signInPath }: { signInPath: string }) {
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => requestPasswordReset(email));
      if ("error" in result) setError(result.error);
      else setSent(true);
    });
  }

  if (sent) {
    return (
      <div role="status" className={`${authCardCls} max-w-sm text-center`}>
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-green-500/20 text-green-400">
          <svg aria-hidden className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        </div>
        <h1 className="text-xl font-bold">Check your email</h1>
        <p className="mt-2 text-sm text-gray-300">
          If <span className="text-white font-medium">{email}</span> has an account, a reset link is on its way.
          It can take a minute, so check your spam folder too.
        </p>
        <p className="mt-4 text-sm text-gray-300">
          Didn&apos;t receive it?{" "}
          <button type="button" className={authLinkCls} onClick={() => setSent(false)}>
            Try again
          </button>
        </p>
      </div>
    );
  }

  return (
    <div className={`${authCardCls} max-w-sm`}>
      <h1 className="text-2xl font-bold tracking-tight">Reset your password</h1>
      <p className="mt-1.5 text-sm text-gray-300">
        Enter your email and we&apos;ll send you a reset link.
      </p>

      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
        <AuthField
          id="email"
          label="Email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
        />
        <AuthError>{error}</AuthError>
        <AuthSubmit pending={pending}>Send reset link</AuthSubmit>
        <p className="text-center text-sm text-gray-300">
          <a href={signInPath} className={authLinkCls}>
            Back to sign in
          </a>
        </p>
      </form>
    </div>
  );
}
