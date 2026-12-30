"use client";

import { useState, useTransition } from "react";
import { AuthError, AuthField, AuthSubmit } from "@/components/auth-fields";
import { authButtonCls, authCardCls, authLinkCls } from "@/components/auth-styles";
import { updatePassword } from "./actions";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-constants";
import { trySave } from "@/lib/try-save";

export function ResetPasswordForm({ token }: { token: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<{ text: string; needsNewLink?: boolean } | null>(null);
  // Where the account signs in, once the password is changed.
  const [portal, setPortal] = useState<string | null>(null);

  // onSubmit, not <form action>: React empties the form after an action, even one that failed.
  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    setError(null);
    formData.set("token", token);
    startTransition(async () => {
      const result = await trySave(() => updatePassword(formData));
      if ("error" in result) {
        setError({ text: result.error, needsNewLink: "needsNewLink" in result });
      } else {
        setPortal(result.portal);
      }
    });
  }

  if (portal) {
    return (
      <div role="status" className={`${authCardCls} max-w-sm text-center`}>
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-green-500/20 text-green-400">
          <svg aria-hidden className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        </div>
        <h1 className="text-xl font-bold">Password updated</h1>
        <p className="mt-2 text-sm text-gray-300">Use your new password next time you sign in.</p>
        <a href={portal} className={`${authButtonCls} mt-6`}>
          Continue
        </a>
      </div>
    );
  }

  return (
    <div className={`${authCardCls} max-w-sm`}>
      <h1 className="text-2xl font-bold tracking-tight">Choose a new password</h1>
      <p className="mt-1.5 text-sm text-gray-300">Must be at least {MIN_PASSWORD_LENGTH} characters.</p>

      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
        <AuthField
          id="password"
          label="New password"
          name="password"
          type="password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          autoComplete="new-password"
        />
        <AuthField
          id="confirm"
          label="Confirm password"
          name="confirm"
          type="password"
          required
          autoComplete="new-password"
        />
        {error && (
          <AuthError>
            {error.text}
            {error.needsNewLink && (
              <>
                {" "}
                <a href="/forgot-password" className={authLinkCls}>
                  Get a new link
                </a>
              </>
            )}
          </AuthError>
        )}
        <AuthSubmit pending={pending}>Update password</AuthSubmit>
      </form>
    </div>
  );
}
