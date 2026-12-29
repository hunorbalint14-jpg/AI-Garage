import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentTenant } from "@/lib/tenant-data";

export const metadata: Metadata = {
  title: "Page not found",
};

const other =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-white/30 px-5 font-semibold text-white transition-colors hover:bg-white/10";

// Branded 404, for notFound() throws without a closer not-found.tsx and for any
// URL that matches no route at all. Plain <a> links to the portals: this can
// render for signed-out visitors, so both go through their auth gates.
export default async function NotFound() {
  // Only a garage's own address has customer accounts.
  const tenant = await getCurrentTenant();
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#0b0d11] px-6 text-white">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-8 text-center backdrop-blur-sm">
        <p className="text-5xl font-bold text-green-500">404</p>
        <h1 className="mt-4 text-2xl font-bold">Page not found</h1>
        <p className="mt-3 text-sm text-gray-300">
          The link may be out of date, or what it pointed to has been removed.
        </p>
        <div className="mt-6 grid gap-3 text-sm">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-green-500 px-5 font-semibold text-black transition-colors hover:bg-green-400"
          >
            Go to the home page
          </Link>
          {tenant && (
            <a href="/dashboard" className={other}>
              Your customer account
            </a>
          )}
          <a href="/staff" className={other}>
            Staff portal
          </a>
        </div>
      </div>
    </main>
  );
}
