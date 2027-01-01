import Link from "next/link";
import { Check } from "lucide-react";
import { TEXTS_NOTE } from "@/lib/platform-seo";
import { aiUses, TIERS, type FeatureKey, type TierConfig } from "@/lib/tenant-plans";

// Read from TIERS, so the public prices can't drift from the billing page.

// What each paid tier adds, in tier order. A tier lists only the features it
// newly unlocks over the tier below.
export const TIER_FEATURE_COPY: Record<FeatureKey, string> = {
  automations: "Automated reminders, invoice chasing & review requests",
  campaigns: "Marketing campaigns",
  accounting: "Xero, QuickBooks & Sage sync",
  receptionist: "AI receptionist",
};

const TIER_BLURB: Record<string, string> = {
  starter: "Everything you need to run one site.",
  pro: "Put the follow-up on autopilot.",
  growth: "For groups running several sites.",
};

function tierLines(tier: TierConfig, below: TierConfig | null): string[] {
  const lines: string[] = [];
  if (below) lines.push(`Everything in ${below.name}, plus:`);
  else lines.push("Bookings, job board & health checks", "Quotes, invoices & card payments", "Customer portal & DVLA/DVSA data");
  for (const key of Object.keys(TIER_FEATURE_COPY) as FeatureKey[]) {
    if (tier.features[key] && !(below?.features[key] ?? false)) lines.push(TIER_FEATURE_COPY[key]);
  }
  return lines;
}

export const gbp = (pence: number) =>
  new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    minimumFractionDigits: pence % 100 === 0 ? 0 : 2,
  }).format(pence / 100);

/** The three plans and the small print that goes with them. */
export function PricingCards() {
  const tiers = [TIERS.starter, TIERS.pro, TIERS.growth];
  return (
    <>
      <div className="grid gap-5 lg:grid-cols-3">
        {tiers.map((t, i) => {
          const featured = t.key === "pro";
          return (
            <div
              key={t.key}
              className={`flex flex-col rounded-3xl border p-7 backdrop-blur-sm ${
                featured ? "border-green-500/40 bg-green-900/20" : "border-white/5 bg-white/[0.03]"
              }`}
            >
              <h3 className="text-lg font-semibold">{t.name}</h3>
              <p className="mt-1 text-sm text-gray-400">{TIER_BLURB[t.key]}</p>
              <p className="mt-6 flex items-baseline gap-1.5">
                <span className="text-4xl font-extrabold">{t.monthlyPence === 0 ? "Free" : gbp(t.monthlyPence)}</span>
                {t.monthlyPence > 0 && <span className="text-sm text-gray-400">/month</span>}
              </p>
              <p className="mt-1 h-5 text-xs text-gray-400">
                {t.annualPence > 0 ? `or ${gbp(t.annualPence)}/year — two months free` : "Free for as long as you like"}
              </p>
              <dl className="mt-6 space-y-2 border-y border-white/5 py-4 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-gray-400">Branches</dt>
                  <dd className="text-right font-medium">
                    {t.maxLocations === 1 ? "1" : `Up to ${t.maxLocations}`}
                    {t.perExtraLocationPence ? ` · then ${gbp(t.perExtraLocationPence)}/mo each` : ""}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-gray-400">Platform fee on payments</dt>
                  <dd className="font-medium">{t.feePercent === 0 ? "None" : `${t.feePercent}%`}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-gray-400">AI help</dt>
                  <dd className="text-right font-medium">About {aiUses(t.aiMonthlyPence)} uses a month</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-gray-400">Texts to customers</dt>
                  <dd className="text-right font-medium">{t.textsMonthly} a month</dd>
                </div>
                {t.receptionistConversations > 0 && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-gray-400">AI receptionist</dt>
                    <dd className="text-right font-medium">{t.receptionistConversations} conversations a month</dd>
                  </div>
                )}
              </dl>
              <ul className="mt-5 flex-1 space-y-2.5 text-sm">
                {tierLines(t, i > 0 ? tiers[i - 1] : null).map((line, j) => (
                  <li key={line} className={`flex gap-2.5 ${i > 0 && j === 0 ? "text-gray-400" : "text-gray-200"}`}>
                    {!(i > 0 && j === 0) && <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-400" />}
                    {line}
                  </li>
                ))}
              </ul>
              <Link
                href="/signup"
                className={`mt-7 rounded-xl px-6 py-3 text-center text-sm font-semibold transition-colors ${
                  featured ? "bg-green-500 text-black hover:bg-green-400" : "border border-white/10 bg-white/5 hover:bg-white/10"
                }`}
              >
                {t.monthlyPence === 0 ? "Get started free" : "Start free, upgrade in-app"}
              </Link>
            </div>
          );
        })}
      </div>
      <p className="mt-6 text-center text-xs text-gray-400">
        Card payments go straight to your own Stripe account. The platform fee applies to customer payments taken through AI Garage, alongside Stripe&apos;s own processing fees. {TEXTS_NOTE}
      </p>
    </>
  );
}
