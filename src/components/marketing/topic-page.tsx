import Link from "next/link";
import { Check } from "lucide-react";
import { ClosingCta } from "./marketing-shell";

const linkCls = "text-green-300 underline underline-offset-4 hover:text-green-200";

export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className={linkCls}>{children}</Link>;
}

export function PageIntro({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="relative z-10 mx-auto max-w-3xl px-4 pt-12 text-center sm:px-6 sm:pt-16">
      <h1 className="text-balance text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">{title}</h1>
      <p className="mx-auto mt-5 max-w-2xl text-lg text-gray-300">{children}</p>
    </section>
  );
}

export function Questions({ items }: { items: { q: string; a: React.ReactNode }[] }) {
  return (
    <section className="relative z-10 mx-auto max-w-3xl px-4 pt-20 sm:px-6">
      <h2 className="text-3xl font-bold">Common questions</h2>
      <div className="mt-8 divide-y divide-white/10">
        {items.map(({ q, a }) => (
          <div key={q} className="py-6">
            <h3 className="font-semibold">{q}</h3>
            <p className="mt-2 leading-relaxed text-gray-300">{a}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

export type TopicSection = { title: string; text?: React.ReactNode; points?: string[] };

/** One page about one thing garages search for. */
export function TopicPage({
  title,
  intro,
  sections,
  questions,
  closing,
}: {
  title: string;
  intro: string;
  sections: TopicSection[];
  questions: { q: string; a: React.ReactNode }[];
  closing: { title: string; text: string };
}) {
  return (
    <>
      <PageIntro title={title}>{intro}</PageIntro>
      <div className="relative z-10 mt-8 flex flex-wrap justify-center gap-4 px-4">
        <Link href="/signup" className="rounded-xl bg-green-500 px-8 py-3.5 font-semibold text-black transition-colors hover:bg-green-400">
          Get started free
        </Link>
        <Link href="/pricing" className="rounded-xl border border-white/10 bg-white/5 px-8 py-3.5 font-semibold transition-colors hover:bg-white/10">
          See the prices
        </Link>
      </div>
      <div className="relative z-10 mx-auto max-w-3xl space-y-14 px-4 pt-20 sm:px-6">
        {sections.map(({ title: heading, text, points }) => (
          <section key={heading}>
            <h2 className="text-2xl font-bold sm:text-3xl">{heading}</h2>
            {text && <p className="mt-4 leading-relaxed text-gray-300">{text}</p>}
            {points && (
              <ul className="mt-5 space-y-3">
                {points.map((p) => (
                  <li key={p} className="flex gap-3 leading-relaxed text-gray-200">
                    <Check aria-hidden className="mt-1 h-4 w-4 shrink-0 text-green-400" />
                    {p}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
      <Questions items={questions} />
      <ClosingCta title={closing.title}>{closing.text}</ClosingCta>
    </>
  );
}
