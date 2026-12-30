"use client";

import { useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { AuthError, AuthField, AuthSubmit } from "@/components/auth-fields";
import { authCardCls, authLinkCls } from "@/components/auth-styles";
import { trySave } from "@/lib/try-save";
import { signInStaff } from "./actions";

const PASSKEY_FAILED = "That passkey didn't work here. Sign in with your password instead.";

export function StaffLoginForm({
  initialEmail = "",
  onGarageSite,
  initialError = null,
}: {
  initialEmail?: string;
  /** False on the main site, which has no customer sign-in. */
  onGarageSite: boolean;
  initialError?: string | null;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  // Which auth path is in flight, so only that button shows its spinner.
  const [pendingAction, setPendingAction] = useState<null | "password" | "passkey">(null);
  const pending = pendingAction !== null;
  const [error, setError] = useState<string | null>(initialError);

  function passkeyFailed(status: number) {
    setError(status === 429 ? "Too many attempts. Wait a few minutes, then try again." : PASSKEY_FAILED);
    setPendingAction(null);
  }

  async function handlePasskey() {
    setError(null);
    setPendingAction("passkey");
    try {
      if (typeof window === "undefined" || !window.PublicKeyCredential) {
        setError("This browser doesn't support passkeys.");
        setPendingAction(null);
        return;
      }
      const beginRes = await fetch("/api/auth/passkey/login/begin", { method: "POST" });
      if (!beginRes.ok) return passkeyFailed(beginRes.status);
      const options = await beginRes.json();

      const assertion = await startAuthentication({ optionsJSON: options });

      const completeRes = await fetch("/api/auth/passkey/login/complete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assertion }),
      });
      if (!completeRes.ok) return passkeyFailed(completeRes.status);
      const result = await completeRes.json();
      window.location.href = result.redirect ?? "/staff";
    } catch (e) {
      // The browser gives the same error for "cancelled" and "timed out".
      setError(
        (e as Error).name === "NotAllowedError"
          ? "Passkey sign-in was cancelled or timed out. Try again, or use your password."
          : PASSKEY_FAILED,
      );
      setPendingAction(null);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPendingAction("password");
    setError(null);

    const result = await trySave(() => signInStaff(email, password));
    if ("error" in result) {
      setError(result.error);
      setPendingAction(null);
      return;
    }
    window.location.href = result.url;
  }

  return (
    <div className={`${authCardCls} max-w-sm`}>
      <h1 className="text-2xl font-bold tracking-tight">Staff sign in</h1>
      <p className="mt-1.5 text-sm text-gray-300">
        For garage owners and staff.{" "}
        {onGarageSite ? (
          <a href="/login" className={authLinkCls}>
            Customer sign in
          </a>
        ) : (
          "Customers sign in at their garage's own web address."
        )}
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
          <a href="/forgot-password?from=staff" className={authLinkCls}>
            Forgot password?
          </a>
        </p>

        <AuthError>{error}</AuthError>

        <AuthSubmit pending={pendingAction === "password"} disabled={pending}>
          Sign in
        </AuthSubmit>

        <div className="flex items-center gap-2 my-1">
          <div className="flex-1 h-px bg-white/10" />
          <span className="text-xs text-gray-400">or</span>
          <div className="flex-1 h-px bg-white/10" />
        </div>

        <button
          type="button"
          onClick={handlePasskey}
          disabled={pending}
          className="inline-flex items-center min-h-11 justify-center gap-2 rounded-lg border border-white/40 bg-white/5 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-60"
        >
          {pendingAction === "passkey" && <AigSpinner />}
          Sign in with passkey
        </button>

        {!onGarageSite && (
          <p className="text-center text-sm text-gray-300">
            New to AI Garage?{" "}
            <a href="/signup" className={`${authLinkCls} text-white`}>
              Create your garage
            </a>
          </p>
        )}
      </form>
    </div>
  );
}
