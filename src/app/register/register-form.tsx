"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { registerCustomer } from "./actions";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-constants";
import { onBrandColor } from "@/lib/brand-color";

export function RegisterForm({
  garageName,
  primaryColor = "#6265f1",
  locations,
}: {
  garageName: string;
  primaryColor?: string;
  // Every branch in the org. When there's more than one, the customer chooses a
  // home branch (-> customers.preferred_location_id); a single branch is
  // auto-selected and the picker is hidden.
  locations: { id: string; name: string }[];
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // The account can't be used until the email is confirmed, so success shows a
  // "check your inbox" screen rather than signing straight in.
  const [sentTo, setSentTo] = useState<string | null>(null);

  function handleSubmit(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const result = await registerCustomer(formData);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setSentTo(result.email);
    });
  }

  if (sentTo) {
    return (
      <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-white/[0.03] p-8 backdrop-blur-md shadow-2xl">
        <h1 className="text-2xl font-bold tracking-tight">Check your inbox</h1>
        <p className="mt-3 text-sm text-gray-300">
          We&apos;ve sent a confirmation link to <span className="font-medium text-white">{sentTo}</span>.
          Click it to confirm your email and sign in to {garageName}.
        </p>
        <p className="mt-3 text-sm text-gray-400">
          No email, or the link expired? Choose &ldquo;Email link&rdquo; on the sign-in page to get a new one.
        </p>
        <Link
          href="/login"
          className="mt-6 inline-block text-sm font-medium text-white underline underline-offset-4"
        >
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-white/[0.03] p-8 backdrop-blur-md shadow-2xl">
      <h1 className="text-2xl font-bold tracking-tight">Create your account</h1>
      <p className="mt-1.5 text-sm text-gray-400">
        Register with {garageName} to view your vehicles and MOT history.
      </p>

      <form action={handleSubmit} className="mt-6 flex flex-col gap-4">
        <Field id="fullName" label="Full name" name="fullName" autoComplete="name" required />
        <Field
          id="email"
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Field id="phone" label="Phone (optional)" name="phone" type="tel" autoComplete="tel" placeholder="07123 456789" />
        {locations.length > 1 && (
          <div>
            <label htmlFor="locationId" className="mb-1.5 block text-xs font-medium text-gray-300">
              Preferred branch
            </label>
            <select
              id="locationId"
              name="locationId"
              defaultValue={locations[0].id}
              className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white focus:border-white/30 focus:outline-none"
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id} className="bg-[#0b1220] text-white">
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <Field
            id="password"
            label="Password"
            name="password"
            type="password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <p className="mt-1 text-xs text-gray-400">At least {MIN_PASSWORD_LENGTH} characters.</p>
        </div>

        {error && <p className="text-sm text-red-400">{error}</p>}

        <button
          type="submit"
          disabled={pending}
          className="inline-flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-60 shadow-lg"
          style={{ backgroundColor: primaryColor, color: onBrandColor(primaryColor), boxShadow: `0 8px 16px -8px ${primaryColor}60` }}
        >
          {pending && <AigSpinner />}
          {pending ? "Creating account…" : "Create account"}
        </button>

        <p className="text-center text-xs text-gray-400">
          Already have an account?{" "}
          <Link href="/login" className="text-white underline">
            Sign in
          </Link>
        </p>
      </form>
    </div>
  );
}

function Field({
  id,
  label,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { id: string; label: string }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-gray-300">
        {label}
      </label>
      <input
        id={id}
        {...props}
        className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-gray-400 focus:border-white/30 focus:outline-none"
      />
    </div>
  );
}
