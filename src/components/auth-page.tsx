import Link from "next/link";
import { AnimatedBackground } from "@/components/animated-background";
import { getCurrentTenant } from "@/lib/tenant-data";
import { onBrandColor } from "@/lib/brand-color";

const AI_GARAGE_GREEN = "#22c55e";

/**
 * The frame of every sign-in, sign-up and password page: the garage's logo and
 * colour on its own address, AI Garage's elsewhere. The fields and buttons in
 * auth-fields.tsx take their colour from the variables set here.
 */
export async function AuthPage({ topRight, children }: { topRight?: React.ReactNode; children: React.ReactNode }) {
  const org = (await getCurrentTenant())?.organization;
  const brand = org?.primary_color ?? AI_GARAGE_GREEN;

  return (
    <div
      className="dark relative flex min-h-dvh flex-col overflow-x-hidden bg-[#050c1a] text-white"
      style={{ "--brand": brand, "--on-brand": onBrandColor(brand) } as React.CSSProperties}
    >
      <AnimatedBackground brandColor={org?.primary_color} />

      <nav className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-6 py-5">
        <Link href="/" className="flex min-w-0 items-center gap-3">
          {!org ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/brand/logo/aigarage-logo-horizontal-on-dark.svg" alt="AI Garage" className="h-8 w-auto shrink-0" />
          ) : (
            <>
              {org.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={org.logo_url} alt="" className="h-8 w-auto object-contain" />
              ) : (
                <span
                  aria-hidden
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-(--brand) text-sm font-bold text-(--on-brand)"
                >
                  {org.name.split(/\s+/).map((w) => w[0]).join("").toUpperCase().slice(0, 2)}
                </span>
              )}
              <span className="truncate text-base font-semibold">{org.name}</span>
            </>
          )}
        </Link>
        {topRight}
      </nav>

      <main className="relative z-10 flex flex-1 items-center justify-center px-6 pb-12">{children}</main>
    </div>
  );
}
