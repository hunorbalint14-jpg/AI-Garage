"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { signUpGarage } from "./actions";
import { slugifyName } from "@/lib/slug";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-constants";

const ROOT_HOSTNAME = (process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localtest.me:3000").split(":")[0];

const inputCls =
  "w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-gray-500 focus:border-white/30 focus:outline-none";

export function SignupForm() {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [slug, setSlug] = useState("");
  // Follows the business name until they type an address of their own.
  const [ownSlug, setOwnSlug] = useState(false);
  const [sent, setSent] = useState<{ email: string; loginUrl: string } | null>(null);

  function handleSubmit(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const result = await signUpGarage(formData);
      if ("error" in result) {
        setError(result.error);
      } else {
        setSent({ email: result.email, loginUrl: result.loginUrl });
      }
    });
  }

  if (sent) {
    return (
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/[0.03] p-8 backdrop-blur-md shadow-2xl">
        <h1 className="text-2xl font-bold tracking-tight">Check your inbox</h1>
        <p className="mt-3 text-sm text-gray-300">
          Your garage is set up. We&apos;ve sent a confirmation link to{" "}
          <span className="font-medium text-white">{sent.email}</span>. Click it to confirm your email
          and sign in.
        </p>
        <p className="mt-3 text-sm text-gray-400">
          The link expires in 1 hour. If it expires, sign in with your password and we&apos;ll send a
          new one.
        </p>
        <a
          href={sent.loginUrl}
          className="mt-6 inline-block text-sm font-medium text-white underline underline-offset-4"
        >
          Go to sign in
        </a>
      </div>
    );
  }

  return (
    <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/[0.03] p-8 backdrop-blur-md shadow-2xl">
      <h1 className="text-2xl font-bold tracking-tight">Get started free</h1>
      <p className="mt-1.5 text-sm text-gray-400">
        Create your garage&apos;s account. You&apos;ll get your own web address.
      </p>

      <form action={handleSubmit} className="mt-6 flex flex-col gap-4">
        <div>
          <label htmlFor="businessName" className="mb-1.5 block text-xs font-medium text-gray-300">
            Business name
          </label>
          <input
            id="businessName"
            name="businessName"
            required
            autoComplete="organization"
            onChange={(e) => !ownSlug && setSlug(slugifyName(e.target.value))}
            className={inputCls}
          />
        </div>

        <div>
          <label htmlFor="slug" className="mb-1.5 block text-xs font-medium text-gray-300">
            Your web address
          </label>
          <input
            id="slug"
            name="slug"
            required
            value={slug}
            onChange={(e) => {
              setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
              setOwnSlug(e.target.value !== "");
            }}
            placeholder="smith-motors"
            autoComplete="off"
            className={inputCls}
          />
          <p className="mt-1 text-xs text-gray-500">
            Your customers go to {slug || "your-garage"}.{ROOT_HOSTNAME}
          </p>
        </div>

        <div>
          <label htmlFor="ownerName" className="mb-1.5 block text-xs font-medium text-gray-300">
            Your name
          </label>
          <input id="ownerName" name="ownerName" required autoComplete="name" className={inputCls} />
        </div>

        <div>
          <label htmlFor="email" className="mb-1.5 block text-xs font-medium text-gray-300">
            Email
          </label>
          <input id="email" name="email" type="email" required autoComplete="email" className={inputCls} />
        </div>

        <div>
          <label htmlFor="password" className="mb-1.5 block text-xs font-medium text-gray-300">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            className={inputCls}
          />
          <p className="mt-1 text-xs text-gray-500">At least {MIN_PASSWORD_LENGTH} characters.</p>
        </div>

        {error && <p className="text-sm text-red-400">{error}</p>}

        <button
          type="submit"
          disabled={pending}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-500 disabled:opacity-60 shadow-lg shadow-indigo-900/50"
        >
          {pending && <AigSpinner />}
          {pending ? "Creating your garage…" : "Create garage"}
        </button>

        <p className="text-center text-xs text-gray-400">
          Already have an account?{" "}
          <Link href="/staff/login" className="text-indigo-400 underline hover:text-indigo-300">
            Staff sign in
          </Link>
        </p>
      </form>
    </div>
  );
}
