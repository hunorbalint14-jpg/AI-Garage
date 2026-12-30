"use client";

import { useState } from "react";
import { AuthError, AuthField, AuthSubmit } from "@/components/auth-fields";
import { authCardCls, authLinkCls } from "@/components/auth-styles";
import { trySave } from "@/lib/try-save";
import { signInCustomer, sendCustomerMagicLink } from "./actions";

type Mode = "magic-link" | "password";

export function CustomerLoginForm({
  garageName,
  initialError = null,
}: {
  /** Unset on the AI Garage admin address, which has no customers. */
  garageName?: string;
  initialError?: string | null;
}) {
  const [mode, setMode] = useState<Mode>("magic-link");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(initialError);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setMessage(null);

    if (mode === "magic-link") {
      const result = await trySave(() => sendCustomerMagicLink(email));
      if ("error" in result) setError(result.error);
      else setMessage(`If ${email} has an account, a sign-in link is on its way. Check your spam folder too.`);
    } else {
      const result = await trySave(() => signInCustomer(email, password));
      if ("error" in result) setError(result.error);
      else window.location.href = "/dashboard";
    }
    setPending(false);
  }

  return (
    <div className={`${authCardCls} max-w-sm`}>
      <h1 className="text-2xl font-bold tracking-tight">Sign in to {garageName ?? "AI Garage"}</h1>
      <p className="mt-1.5 text-sm text-gray-300">Use a one-time email link or your password.</p>

      <div role="group" aria-label="How to sign in" className="mt-6 flex rounded-lg border border-white/20 p-0.5 text-sm">
        {(["magic-link", "password"] as Mode[]).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => {
              setMode(m);
              setError(null);
              setMessage(null);
            }}
            className={`min-h-10 flex-1 rounded-md text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
              mode === m ? "bg-(--brand) font-semibold text-(--on-brand)" : "text-gray-300 hover:text-white"
            }`}
          >
            {m === "magic-link" ? "Email link" : "Password"}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
        <AuthField
          id="email"
          label="Email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
        />

        {mode === "password" && (
          <>
            <AuthField
              id="password"
              label="Password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
            <p className="-mt-2 text-right text-sm text-gray-300">
              <a href="/forgot-password" className={authLinkCls}>
                Forgot password?
              </a>
            </p>
          </>
        )}

        <AuthError>{error}</AuthError>
        {message && (
          <p role="status" className="text-sm text-green-300">
            {message}
          </p>
        )}

        <AuthSubmit pending={pending}>{mode === "magic-link" ? "Email me a link" : "Sign in"}</AuthSubmit>

        {garageName && (
          <p className="text-center text-sm text-gray-300">
            New customer?{" "}
            <a href="/register" className={`${authLinkCls} text-white`}>
              Create an account
            </a>
          </p>
        )}
      </form>
    </div>
  );
}
