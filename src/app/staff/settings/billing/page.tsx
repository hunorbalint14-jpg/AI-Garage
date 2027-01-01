import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { PageHeader } from "@/components/staff/page-header";
import {
  TIERS,
  aiUses,
  tierFor,
  recordTenantSubscription,
  tenantBillingState,
  effectiveFeePercent,
  type TierKey,
  type OrgBilling,
} from "@/lib/tenant-plans";
import { aiResetDate, aiUsageThisMonth, type AiUsageThisMonth } from "@/lib/ai-allowance";
import { textsThisMonth } from "@/lib/text-allowance";
import { AI_TOPUPS, recordAiTopup, type TopupKind } from "@/lib/ai-topups";
import { UpgradeButtons, ManageBillingButton, TopupButton } from "./billing-client";
import { UpgradeSuccessModal } from "./upgrade-success-modal";

export const metadata = { title: "Billing" };

const LIVE_STATUSES = ["active", "trialing", "past_due"];

// Stripe's subscription statuses, in words.
const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  trialing: "Free trial",
  past_due: "Payment failed",
  unpaid: "Payment failed",
  canceled: "Cancelled",
  incomplete: "Payment not finished",
  incomplete_expired: "Payment not finished",
  paused: "Paused",
};

const FEATURE_LABELS: Record<string, string> = {
  accounting: "Accounting sync (Xero, QuickBooks or Sage)",
  campaigns: "Marketing campaigns",
  automations: "Automatic reminders, invoice chasing & review requests",
};

const fmtPrice = (pence: number) =>
  pence === 0 ? "Free" : new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);
const fmtDate = (d: string | null) =>
  d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "—";

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ upgraded?: string; topup?: string }>;
}) {
  const { upgraded, topup } = await searchParams;
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner") {
    return <PageHeader title="Billing" description="Only the account owner can open Billing. Ask them to change the plan or the card." />;
  }

  const admin = createAdminClient();
  const billingCols =
    "tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end";

  const { data } = await admin
    .from("organizations")
    .select(`${billingCols}, tenant_stripe_customer_id`)
    .eq("id", ctx.organization.id)
    .maybeSingle();
  const customerId = (data as { tenant_stripe_customer_id: string | null } | null)?.tenant_stripe_customer_id ?? null;
  let org = (data ?? {
    tenant_plan: "starter",
    tenant_subscription_status: null,
    tenant_current_period_end: null,
    tenant_trial_end: null,
  }) as OrgBilling;

  // Self-heal: reconcile the tier straight from Stripe so the page is correct
  // even if a platform-account webhook was missed/not yet configured.
  if (customerId) {
    try {
      const subs = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 10 });
      const tenantSubs = subs.data.filter((s) => s.metadata?.kind === "tenant_billing");
      const live =
        tenantSubs.find((s) => LIVE_STATUSES.includes(s.status)) ??
        tenantSubs.sort((a, b) => b.created - a.created)[0];
      if (live) {
        await recordTenantSubscription(admin, live);
        const { data: fresh } = await admin
          .from("organizations")
          .select(billingCols)
          .eq("id", ctx.organization.id)
          .maybeSingle();
        if (fresh) org = fresh as OrgBilling;
      }
    } catch (err) {
      console.error("[billing] stripe reconcile failed", err);
    }
  }

  const current = tierFor(org);
  const subscribed =
    !!org.tenant_subscription_status && LIVE_STATUSES.includes(org.tenant_subscription_status);
  const trialActive = !!org.tenant_trial_end && new Date(org.tenant_trial_end) > new Date();
  const order: TierKey[] = ["starter", "pro", "growth"];

  // Billing lifecycle (docs/billing-lapse-policy.md): spell out exactly what a
  // degraded state means — which fee applies, when features end, that core
  // work is never affected.
  const billingState = tenantBillingState(org);
  const effectiveFee = effectiveFeePercent(org);

  // Back from paying for a top-up: add it now rather than wait for the webhook.
  // recordAiTopup adds it once, whichever gets there first.
  let topupAdded = false;
  if (topup) {
    try {
      const session = await stripe.checkout.sessions.retrieve(topup);
      topupAdded =
        session.metadata?.organization_id === ctx.organization.id && (await recordAiTopup(admin, session));
    } catch (err) {
      console.error("[billing] AI top-up confirm failed", err);
    }
  }

  const [aiUsage, texts] = await Promise.all([
    aiUsageThisMonth(ctx.organization.id).catch((err) => {
      console.error("[billing] AI usage read failed", err);
      return null;
    }),
    textsThisMonth(ctx.organization.id).catch((err) => {
      console.error("[billing] text usage read failed", err);
      return null;
    }),
  ]);

  // Growth per-location overage (#461): show the metered breakdown.
  let overageLine: string | null = null;
  if (current.key === "growth" && current.perExtraLocationPence) {
    const { count: locationCount } = await admin
      .from("locations")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", ctx.organization.id);
    const extra = Math.max(0, (locationCount ?? 0) - current.maxLocations);
    overageLine =
      extra > 0
        ? `Branches: ${locationCount}. Your plan includes ${current.maxLocations}, and the other ${extra} cost £${Math.round(current.perExtraLocationPence / 100)} a month each`
        : `Branches: ${locationCount ?? 0} of the ${current.maxLocations} your plan includes. Each one after that costs £${Math.round(current.perExtraLocationPence / 100)} a month`;
  }
  const stateLine =
    billingState.state === "grace"
      ? `Your last payment failed. Your ${current.name} features continue until ${fmtDate(billingState.until)} — update your card in the billing portal to keep them.`
      : billingState.state === "trial_ended"
        ? `Your ${current.name} trial ended on ${fmtDate(billingState.since)}. The account is on Starter features until you pick a plan — nothing has been deleted.`
        : billingState.state === "lapsed"
          ? "Your subscription has lapsed. The account is on Starter features and the 2% platform fee. Jobs, invoices and payments are unaffected — pick a plan to restore your features."
          : null;

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <PageHeader
        title="Billing"
        description="Your AI Garage plan. Higher tiers unlock features and lower the platform fee on customer payments."
      />

      {upgraded && <UpgradeSuccessModal planName={current.name} />}

      <section className="rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-muted-foreground">Current plan</p>
            <p className="text-lg font-semibold">
              {current.name}
              {stateLine && (
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  ({billingState.state === "grace" ? "payment overdue" : "inactive"})
                </span>
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {effectiveFee === 0 ? "No platform fee" : `${effectiveFee}% platform fee`}
              {org.tenant_subscription_status ? ` · ${STATUS_LABELS[org.tenant_subscription_status] ?? org.tenant_subscription_status}` : ""}
              {trialActive ? ` · ${current.name} trial until ${fmtDate(org.tenant_trial_end)}` : ""}
              {org.tenant_current_period_end && subscribed
                ? ` · renews ${fmtDate(org.tenant_current_period_end)}`
                : ""}
            </p>
            {overageLine && <p className="mt-1 text-xs text-muted-foreground">{overageLine}</p>}
          </div>
          <ManageBillingButton />
        </div>
        {stateLine && (
          <p
            className={`mt-3 rounded-md border px-3 py-2 text-sm leading-snug ${
              billingState.state === "lapsed"
                ? "border-ws-red-border bg-ws-red-bg text-ws-red"
                : "border-ws-amber-border bg-ws-amber-bg text-ws-amber"
            }`}
          >
            {stateLine}
          </p>
        )}
      </section>

      {topup && (
        <p role="status" className="rounded-md border px-3 py-2 text-sm">
          {topupAdded
            ? "Thanks, your top-up is ready to use."
            : "We're waiting for Stripe to confirm your payment. Refresh this page in a minute."}
        </p>
      )}

      {aiUsage && <AiUsageSection usage={aiUsage} />}
      {texts && <TextUsageSection {...texts} />}

      <div className="grid gap-3 sm:grid-cols-3">
        {order.map((key) => {
          const t = TIERS[key];
          const isCurrent = key === current.key;
          const enabledFeatures = Object.entries(t.features).filter(([f, on]) => on && f !== "receptionist");
          return (
            <div key={key} className={`flex flex-col gap-3 rounded-lg border p-4 ${isCurrent ? "border-primary" : ""}`}>
              <div>
                <h2 className="font-semibold">{t.name}</h2>
                <p className="text-sm">
                  {fmtPrice(t.monthlyPence)}
                  {t.monthlyPence > 0 ? " a month" : ""}
                </p>
                {t.annualPence > 0 && (
                  <p className="text-xs text-muted-foreground">
                    or {fmtPrice(t.annualPence)} a year, two months free
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {t.feePercent === 0 ? "No platform fee" : `${t.feePercent}% platform fee`}
                </p>
              </div>

              <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                <li>
                  {t.maxLocations === Number.POSITIVE_INFINITY
                    ? "Unlimited branches"
                    : t.perExtraLocationPence
                      ? `Up to ${t.maxLocations} branches, then ${fmtPrice(t.perExtraLocationPence)} a month each`
                      : `${t.maxLocations} ${t.maxLocations === 1 ? "branch" : "branches"}`}
                </li>
                <li>About {aiUses(t.aiMonthlyPence)} AI uses a month</li>
                <li>{t.textsMonthly} texts a month</li>
                {t.receptionistConversations > 0 && (
                  <li>{t.receptionistConversations} AI receptionist conversations a month</li>
                )}
                {enabledFeatures.length > 0 ? (
                  enabledFeatures.map(([f]) => <li key={f}>{FEATURE_LABELS[f] ?? f}</li>)
                ) : (
                  <li>Core bookings, invoices &amp; reminders you send yourself</li>
                )}
              </ul>

              {isCurrent && (subscribed || !stateLine) ? (
                <span className="text-sm font-medium text-primary">Current plan</span>
              ) : isCurrent && key !== "starter" ? (
                // The stamped tier is inactive (trial ended / lapsed) with no
                // live subscription — without this the "current" card has no
                // button and a never-subscribed org has no portal either.
                <UpgradeButtons tier={key} name={t.name} main />
              ) : subscribed ? (
                // Already on a paid plan — upgrades/downgrades/cancel go through
                // the billing portal so we never create a second subscription.
                <span className="text-xs text-muted-foreground">
                  {key === "starter" ? "Cancel from the billing portal" : "Switch in the billing portal"}
                </span>
              ) : key === "starter" ? (
                <span className="text-xs text-muted-foreground">Manage from the billing portal</span>
              ) : (
                // Pro is the plan the public price page points to.
                <UpgradeButtons tier={key} name={t.name} main={current.key === "starter" && key === "pro"} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function UsageBar({ label, percent, detail }: { label: string; percent: number; detail: string }) {
  return (
    <>
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="text-muted-foreground">{detail}</span>
      </div>
      <div
        role="progressbar"
        aria-label={`${label} used this month`}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={`h-full rounded-full ${percent >= 80 ? "bg-amber-500" : "bg-primary"}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </>
  );
}

function TextUsageSection({ used, limit }: { used: number; limit: number }) {
  const percent = Math.min(100, Math.floor((used / limit) * 100));
  return (
    <section className="flex flex-col gap-4 rounded-lg border p-4">
      <div>
        <h2 className="font-semibold">Texts this month</h2>
        <p className="text-xs text-muted-foreground">
          SMS and WhatsApp messages to customers, shared by the whole garage. Starts again on {aiResetDate()}. A long
          text counts as two or more.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <UsageBar label="Texts" percent={percent} detail={`${used} of ${limit} texts`} />
        {percent >= 100 && (
          <p className="text-sm text-ws-amber">Used up. Texts are paused; emails still go out as normal.</p>
        )}
        {percent >= 80 && percent < 100 && <p className="text-sm text-ws-amber">Nearly used up.</p>}
      </div>
    </section>
  );
}

function AiUsageSection({ usage }: { usage: AiUsageThisMonth }) {
  const { tier, everydayPence, receptionistConversations, topup } = usage;
  const bars: { kind: TopupKind; label: string; used: number; limit: number; detail?: string; left: string }[] = [
    {
      kind: "ai",
      label: "AI tools",
      used: everydayPence,
      limit: tier.aiMonthlyPence,
      left: `about ${aiUses(topup.ai)} uses left`,
    },
  ];
  if (tier.receptionistConversations > 0) {
    const used = Math.min(receptionistConversations, tier.receptionistConversations);
    bars.push({
      kind: "receptionist",
      label: "AI receptionist",
      used,
      limit: tier.receptionistConversations,
      detail: `${used} of ${tier.receptionistConversations} conversations`,
      left: `${topup.receptionist} conversations left`,
    });
  }
  return (
    <section className="flex flex-col gap-4 rounded-lg border p-4">
      <div>
        <h2 className="font-semibold">AI this month</h2>
        <p className="text-xs text-muted-foreground">
          Shared by the whole garage. Starts again on {aiResetDate()}. Longer tasks, such as summarising a PDF, use more.
        </p>
      </div>
      {bars.map((b) => {
        const percent = Math.min(100, Math.floor((b.used / b.limit) * 100));
        return (
          <div key={b.label} className="flex flex-col gap-1.5">
            <UsageBar label={b.label} percent={percent} detail={b.detail ?? `${percent}% used`} />
            {percent >= 100 && (
              <p className="text-sm text-ws-amber">
                {topup[b.kind] > 0
                  ? "This month's allowance is used up, so your top-up is being used."
                  : b.kind === "receptionist"
                  ? "Used up. New customer messages now go straight to your team."
                  : "Used up. The AI tools are paused; everything else works as normal."}
              </p>
            )}
            {percent >= 80 && percent < 100 && topup[b.kind] <= 0 && (
              <p className="text-sm text-ws-amber">Nearly used up.</p>
            )}
            {topup[b.kind] > 0 && <p className="text-sm">Top-up: {b.left}</p>}
          </div>
        );
      })}
      <div className="flex flex-col gap-2 border-t pt-4">
        <h3 className="text-sm font-medium">Buy more AI</h3>
        <p className="text-xs text-muted-foreground">
          A one-off card payment. Your monthly allowance is used first, and what you buy doesn&apos;t expire.
        </p>
        <div className="flex flex-wrap gap-2">
          {bars.map((b) => (
            <TopupButton
              key={b.kind}
              kind={b.kind}
              label={`${AI_TOPUPS[b.kind].name} for ${fmtPrice(AI_TOPUPS[b.kind].pricePence)}`}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
