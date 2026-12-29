import Link from "next/link";

/** Headings, spacing and lists for legal text. It takes the page's own colours, so it also reads on a staff card and on paper. */
export const legalTextCls =
  "space-y-8 leading-relaxed text-foreground/80 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-foreground [&_li]:pl-1 [&_section]:space-y-3 [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5";

/** A public legal page: dark on screen, black on white on paper. */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <div className="dark min-h-screen bg-[#0b0d11] text-foreground print:bg-white">
      <div className="mx-auto max-w-2xl px-6 py-8 sm:py-12">
        <header className="flex items-center justify-between print:hidden">
          <Link href="/">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo/aigarage-logo-horizontal-on-dark.svg" alt="AI Garage" className="h-8 w-auto" />
          </Link>
          <Link href="/" className="py-2 text-sm text-gray-300 hover:text-white">
            Home page
          </Link>
        </header>
        <main className="mt-10">
          <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{updated}</p>
          <div className={`mt-8 ${legalTextCls}`}>{children}</div>
        </main>
      </div>
    </div>
  );
}
