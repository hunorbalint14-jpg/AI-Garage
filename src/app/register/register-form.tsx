"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { AuthError, AuthField, AuthSubmit } from "@/components/auth-fields";
import { authCardCls, authInputCls, authLinkCls } from "@/components/auth-styles";
import { registerCustomer } from "./actions";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-constants";
import { trySave } from "@/lib/try-save";

export function RegisterForm({
  garageName,
  locations,
}: {
  garageName: string;
  // Every branch in the org. When there's more than one, the customer chooses a
  // home branch (-> customers.preferred_location_id); a single branch is
  // auto-selected and the picker is hidden.
  locations: { id: string; name: string }[];
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // The account can't be used until the email is confirmed, so success shows a
  // "check your inbox" screen rather than signing straight in.
  const [sentTo, setSentTo] = useState<string | null>(null);

  // onSubmit, not <form action>: React empties the form after an action, even one that failed.
  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => registerCustomer(formData));
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setSentTo(result.email);
    });
  }

  if (sentTo) {
    return (
      <div role="status" className={`${authCardCls} max-w-sm`}>
        <h1 className="text-2xl font-bold tracking-tight">Check your inbox</h1>
        <p className="mt-3 text-sm text-gray-300">
          We&apos;ve sent a confirmation link to <span className="font-medium text-white">{sentTo}</span>.
          Click it to confirm your email and sign in to {garageName}.
        </p>
        <p className="mt-3 text-sm text-gray-300">
          No email, or the link expired? Choose &ldquo;Email link&rdquo; on the sign-in page to get a new one.
        </p>
        <Link
          href="/login"
          className={`${authLinkCls} mt-6 text-sm font-medium text-white`}
        >
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className={`${authCardCls} max-w-sm`}>
      <h1 className="text-2xl font-bold tracking-tight">Create your account</h1>
      <p className="mt-1.5 text-sm text-gray-300">
        Register with {garageName} to view your vehicles and MOT history.
      </p>

      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
        <AuthField id="fullName" label="Full name" name="fullName" autoComplete="name" required />
        <AuthField
          id="email"
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
        />
        <AuthField id="phone" label="Phone (optional)" name="phone" type="tel" autoComplete="tel" placeholder="07123 456789" />
        {locations.length > 1 && (
          <div>
            <label htmlFor="locationId" className="mb-1.5 block text-sm font-medium text-gray-200">
              Preferred branch
            </label>
            <select
              id="locationId"
              name="locationId"
              defaultValue={locations[0].id}
              className={authInputCls}
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id} className="bg-[#0b1220] text-white">
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <AuthField
          id="password"
          label="Password"
          name="password"
          type="password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
        />

        <AuthError>{error}</AuthError>

        <AuthSubmit pending={pending}>{pending ? "Creating account…" : "Create account"}</AuthSubmit>

        <p className="text-center text-xs leading-relaxed text-gray-300">
          See how your details are used in our{" "}
          <a href="/privacy" target="_blank" rel="noopener noreferrer" className={authLinkCls}>
            privacy policy
          </a>
          .
        </p>
        <p className="text-center text-sm text-gray-300">
          Already have an account?{" "}
          <Link href="/login" className={`${authLinkCls} text-white`}>
            Sign in
          </Link>
        </p>
      </form>
    </div>
  );
}
