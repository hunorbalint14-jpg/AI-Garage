"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { AuthError, AuthField, AuthSubmit } from "@/components/auth-fields";
import { authCardCls, authInputCls, authLinkCls } from "@/components/auth-styles";
import { signUpGarage } from "./actions";
import { HEARD_FROM } from "@/lib/heard-from";
import { slugifyName } from "@/lib/slug";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-constants";
import { trySave } from "@/lib/try-save";

const ROOT_HOSTNAME = (process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localtest.me:3000").split(":")[0];

export function SignupForm() {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [slug, setSlug] = useState("");
  // Follows the business name until they type an address of their own.
  const [ownSlug, setOwnSlug] = useState(false);
  const [sent, setSent] = useState<{ email: string; loginUrl: string } | null>(null);

  // onSubmit, not <form action>: React empties the form after an action, even one that failed.
  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => signUpGarage(formData));
      if ("error" in result) {
        setError(result.error);
      } else {
        setSent({ email: result.email, loginUrl: result.loginUrl });
      }
    });
  }

  if (sent) {
    return (
      <div role="status" className={`${authCardCls} max-w-md`}>
        <h1 className="text-2xl font-bold tracking-tight">Check your inbox</h1>
        <p className="mt-3 text-sm text-gray-300">
          Your garage is set up. We&apos;ve sent a confirmation link to{" "}
          <span className="font-medium text-white">{sent.email}</span>. Click it to confirm your email
          and sign in.
        </p>
        <p className="mt-3 text-sm text-gray-300">
          The link expires in 1 hour. If it expires, sign in with your password and we&apos;ll send a
          new one.
        </p>
        <a
          href={sent.loginUrl}
          className={`${authLinkCls} mt-6 text-sm font-medium text-white`}
        >
          Go to sign in
        </a>
      </div>
    );
  }

  return (
    <div className={`${authCardCls} max-w-md`}>
      <h1 className="text-2xl font-bold tracking-tight">Get started free</h1>
      <p className="mt-1.5 text-sm text-gray-300">
        Create your garage&apos;s account. You&apos;ll get your own web address.
      </p>

      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
        <AuthField
          id="businessName"
          label="Business name"
          name="businessName"
          required
          autoComplete="organization"
          onChange={(e) => !ownSlug && setSlug(slugifyName(e.target.value))}
        />
        <AuthField
          id="slug"
          label="Your web address"
          name="slug"
          required
          value={slug}
          onChange={(e) => {
            setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
            setOwnSlug(e.target.value !== "");
          }}
          placeholder="smith-motors"
          autoComplete="off"
          hint={
            <>
              Your customers go to {slug || "your-garage"}.{ROOT_HOSTNAME}
            </>
          }
        />
        <AuthField id="ownerName" label="Your name" name="ownerName" required autoComplete="name" />
        <AuthField id="email" label="Email" name="email" type="email" required autoComplete="email" />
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
        <div>
          <label htmlFor="heardFrom" className="mb-1.5 block text-sm font-medium text-gray-200">
            How did you hear about us? (optional)
          </label>
          <select id="heardFrom" name="heardFrom" defaultValue="" className={authInputCls}>
            {[["", "Choose one"], ...Object.entries(HEARD_FROM)].map(([value, label]) => (
              <option key={value} value={value} className="bg-[#0b1220] text-white">
                {label}
              </option>
            ))}
          </select>
        </div>

        <AuthError>{error}</AuthError>

        <AuthSubmit pending={pending}>{pending ? "Creating your garage…" : "Create garage"}</AuthSubmit>

        <p className="text-center text-xs leading-relaxed text-gray-300">
          Read our{" "}
          <a href="/privacy" target="_blank" rel="noopener noreferrer" className={authLinkCls}>
            privacy policy
          </a>{" "}
          and{" "}
          <a href="/legal/dpa" target="_blank" rel="noopener noreferrer" className={authLinkCls}>
            data processing agreement
          </a>
          .
        </p>
        <p className="text-center text-sm text-gray-300">
          Already have an account?{" "}
          <Link href="/staff/login" className={`${authLinkCls} text-white`}>
            Sign in
          </Link>
        </p>
      </form>
    </div>
  );
}
