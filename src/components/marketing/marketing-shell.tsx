import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { AnimatedBackground } from "@/components/animated-background";
import { CONTACT_EMAIL } from "@/lib/platform-seo";

const SECTIONS = [
  { href: "/#features", label: "Features" },
  { href: "/#ai", label: "AI" },
  { href: "/#branches", label: "Multi-branch" },
  { href: "/pricing", label: "Pricing" },
];

const FOOTER_LINKS = [
  { href: "/pricing", label: "Pricing" },
  { href: "/free-garage-management-software", label: "Free plan" },
  { href: "/mot-reminder-software", label: "MOT reminders" },
  { href: "/multi-branch-garage-software", label: "Several branches" },
  { href: "/#about", label: "About" },
  { href: `mailto:${CONTACT_EMAIL}`, label: "Contact" },
  { href: "/privacy", label: "Privacy" },
  { href: "/legal/dpa", label: "Data processing agreement" },
  { href: "/status", label: "Service status" },
  { href: "/staff/login", label: "Staff sign in" },
];

/** What every AI Garage marketing page sits in: background, header and footer. */
export function MarketingShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#0b0d11] text-white overflow-x-hidden">
      <AnimatedBackground />

      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:font-medium focus:text-black"
      >
        Skip to the main content
      </a>

      <header className="relative z-10 mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-3 px-4 py-4 sm:gap-x-4 sm:px-6">
        <Link href="/" className="inline-flex min-h-11 items-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo/aigarage-logo-horizontal-on-dark.svg" alt="AI Garage home page" className="h-7 w-auto sm:h-8" />
        </Link>
        <nav aria-label="Main" className="order-last flex w-full justify-between text-sm text-gray-300 md:order-none md:w-auto md:gap-6">
          {SECTIONS.map(({ href, label }) => (
            <Link key={href} href={href} className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-white transition-colors">
              {label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-1 sm:gap-3">
          <Link
            href="/staff/login"
            className="inline-flex min-h-11 items-center whitespace-nowrap px-2 text-sm text-gray-300 hover:text-white transition-colors sm:px-3"
          >
            Sign in
          </Link>
          <Link
            href="/signup"
            className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-green-500 px-3 text-sm font-medium text-black hover:bg-green-400 transition-colors sm:px-4"
          >
            Get started<span className="hidden sm:inline">&nbsp;free</span>
          </Link>
        </div>
      </header>

      <main id="main">{children}</main>

      <footer className="relative z-10 border-t border-white/5 px-4 sm:px-6 py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 text-sm text-gray-400">
          <p>© {new Date().getFullYear()} AI Garage · Built for UK garages</p>
          <nav aria-label="Footer" className="flex flex-wrap justify-center gap-x-6">
            {FOOTER_LINKS.map(({ href, label }) => (
              <Link key={href} href={href} className="inline-flex min-h-11 items-center hover:text-white transition-colors">
                {label}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}

export function ClosingCta({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="relative z-10 px-4 sm:px-6 py-24">
      <div className="mx-auto max-w-3xl rounded-3xl border border-green-500/20 bg-gradient-to-br from-green-900/40 to-emerald-900/20 px-6 py-14 text-center backdrop-blur-sm sm:px-8 sm:py-16">
        <h2 className="text-3xl font-bold sm:text-4xl">{title}</h2>
        <p className="mx-auto mt-4 max-w-md text-gray-300">{children}</p>
        <Link href="/signup" className="mt-8 inline-flex items-center gap-2 rounded-xl bg-green-500 px-10 py-4 text-base font-semibold text-black hover:bg-green-400 transition-colors shadow-lg shadow-green-900/50">
          Get started free <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}
