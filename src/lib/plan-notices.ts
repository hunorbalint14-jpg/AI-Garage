import type Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { sendEmail, tenantBookingUrl } from "@/lib/email";
import { garageLabel, garageLocationBlock } from "@/lib/garage-identity";
import { effectiveFeePercent, type OrgBilling } from "@/lib/tenant-plans";
import { EARLY_REMINDER, MONTHLY_REMINDER_EVERY, RENEWAL_REMINDER } from "@/lib/plan-terms";

// The notices UK law asks for on a consumer subscription made from 1 January
// 2027 (Digital Markets, Competition and Consumers Act 2024: reminders s.259,
// end of contract s.261, renewal cooling-off s.266). Every service plan gets
// them, whenever it started.

type Admin = ReturnType<typeof createAdminClient>;

const DAY_MS = 86_400_000;
const PAGE = 500;

const gbp = (pence: number) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);
const longDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });

export type NoticeSub = {
  interval: string | null;
  created_at: string;
  current_period_end: string | null;
  last_reminder_at: string | null;
};

/** Whether a renewal reminder is due now and hasn't been sent for this renewal. */
export function reminderDue(sub: NoticeSub, now: Date): boolean {
  if (!sub.current_period_end) return false;
  const end = new Date(sub.current_period_end);
  const daysLeft = (end.getTime() - now.getTime()) / DAY_MS;
  if (daysLeft <= 0) return false;
  if (sub.interval !== "year") {
    const start = new Date(sub.created_at);
    const months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
    if (months % MONTHLY_REMINDER_EVERY !== 0) return false;
  }
  const from =
    daysLeft <= RENEWAL_REMINDER.from ? RENEWAL_REMINDER.from : sub.interval === "year" ? EARLY_REMINDER.from : 0;
  if (daysLeft > from) return false;
  return !sub.last_reminder_at || new Date(sub.last_reminder_at).getTime() < end.getTime() - from * DAY_MS;
}

type NoticeContext = {
  email: string;
  hello: string;
  planName: string;
  where: string;
  locationBlock: string;
  phone: string | null;
  organizationId: string;
  locationId: string;
  plansUrl: string;
};

async function noticeContext(
  admin: Admin,
  ids: { customerId: string | null; planId: string | null; locationId: string },
): Promise<NoticeContext | null> {
  const [customer, plan, location] = await Promise.all([
    ids.customerId
      ? admin.from("customers").select("full_name, email").eq("id", ids.customerId).maybeSingle()
      : { data: null, error: null },
    ids.planId
      ? admin.from("service_plans").select("name").eq("id", ids.planId).maybeSingle()
      : { data: null, error: null },
    admin
      .from("locations")
      .select("name, address, organization:organizations!organization_id(id, name, slug, phone)")
      .eq("id", ids.locationId)
      .maybeSingle(),
  ]);
  const failed = customer.error ?? plan.error ?? location.error;
  if (failed) throw new Error(failed.message);
  const cust = customer.data as { full_name: string | null; email: string | null } | null;
  const loc = location.data as unknown as {
    name: string;
    address: string | null;
    organization: { id: string; name: string; slug: string; phone: string | null };
  } | null;
  if (!cust?.email || !loc) return null;
  const identity = { orgName: loc.organization.name, locationName: loc.name, address: loc.address };
  return {
    email: cust.email,
    hello: cust.full_name ? `Hi ${cust.full_name.split(" ")[0]},` : "Hi,",
    planName: (plan.data as { name: string } | null)?.name ?? "service",
    where: garageLabel(identity),
    locationBlock: garageLocationBlock(identity),
    phone: loc.organization.phone,
    organizationId: loc.organization.id,
    locationId: ids.locationId,
    plansUrl: tenantBookingUrl(loc.organization.slug, "/dashboard/plans"),
  };
}

const send = (ctx: NoticeContext, subject: string, paragraphs: string[], label: string) =>
  sendEmail({
    to: ctx.email,
    organizationId: ctx.organizationId,
    locationId: ctx.locationId,
    subject,
    text: [ctx.hello, ...paragraphs, ctx.locationBlock].join("\n\n"),
    cta: { url: ctx.plansUrl, label },
  });

const howToCancel = (ctx: NoticeContext) =>
  `sign in at ${ctx.plansUrl} and choose Cancel plan${ctx.phone ? `, or call the garage on ${ctx.phone}` : ""}`;

const REFUND =
  "You get back what you have paid, less the normal price of any included services you have used. It goes to the card you paid with.";

// Contents: Schedule 23, Part 3 of the Act.
async function sendRenewalReminder(ctx: NoticeContext, sub: Stripe.Subscription) {
  const item = sub.items.data[0];
  const yearly = item.price.recurring?.interval === "year";
  const per = yearly ? "year" : "month";
  const renewal = item.current_period_end * 1000;
  const price = item.price.unit_amount ?? 0;
  const next = new Date(renewal);
  if (yearly) next.setUTCFullYear(next.getUTCFullYear() + 1);
  else {
    // Stripe keeps the day of the month, or the last day of a shorter month.
    const day = new Date(sub.billing_cycle_anchor * 1000).getUTCDate();
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + 2, 0);
    next.setUTCDate(Math.min(day, next.getUTCDate()));
  }
  const latest = sub.latest_invoice as Stripe.Invoice | null;
  const previous = latest?.total ?? price;
  return send(
    ctx,
    `Your ${ctx.planName} plan renews on ${longDate(renewal)}`,
    [
      `Your ${ctx.planName} plan at ${ctx.where} renews on ${longDate(renewal)}. You will be charged ${gbp(price)} that day unless you cancel first.`,
      [
        `Renewal date: ${longDate(renewal)}`,
        `Payment: ${gbp(price)}`,
        `Your last payment: ${gbp(previous)}${price > previous ? ` (this one is ${gbp(price - previous)} more)` : ""}`,
        `After that: ${gbp(price)} every ${per} until you cancel, next on ${longDate(next.getTime())}`,
        `The least you will pay if you don't cancel before the renewal: ${gbp(price)}`,
      ].join("\n"),
      `To stop the plan and avoid this payment, ${howToCancel(ctx)}. Do this by the end of ${longDate(renewal - DAY_MS)}.`,
      "If you want to keep the plan, you don't need to do anything.",
    ],
    "See or cancel your plan",
  );
}

const idsOf = (sub: Stripe.Subscription) => ({
  customerId: sub.metadata.customer_id || null,
  planId: sub.metadata.service_plan_id || null,
  locationId: sub.metadata.location_id,
});

/**
 * Email the customer about what just changed on their plan: it is ending, or a
 * yearly plan renewed. `oldPeriodEnd` is ours from before the change was saved.
 * Never throws, so a failed email can't undo the change.
 */
export async function sendPlanChangeNotice(
  admin: Admin,
  sub: Stripe.Subscription,
  oldPeriodEnd: string | null,
  previous: Partial<Stripe.Subscription> | undefined,
): Promise<void> {
  try {
    const item = sub.items.data[0];
    const periodEnd = item.current_period_end * 1000;
    const endedAt = (sub.ended_at ?? 0) * 1000;
    const ended = sub.status === "canceled";
    // A plan set to end on a date was already announced; tell them again only if it stopped sooner.
    const ending = ended
      ? !(sub.cancel_at_period_end && endedAt >= periodEnd)
      : sub.cancel_at_period_end && previous?.cancel_at_period_end === false;
    const renewed =
      !ended &&
      item.price.recurring?.interval === "year" &&
      !!oldPeriodEnd &&
      periodEnd > new Date(oldPeriodEnd).getTime();
    if (!ending && !renewed) return;

    const ctx = await noticeContext(admin, idsOf(sub));
    if (!ctx) {
      console.error("[plan-notices] no customer email", { sub: sub.id });
      return;
    }
    let sent;
    if (ending) {
      const date = longDate(ended ? endedAt : periodEnd);
      sent = await send(
        ctx,
        ended ? `Your ${ctx.planName} plan has ended` : `Your ${ctx.planName} plan will end on ${date}`,
        [
          `This confirms that your ${ctx.planName} plan at ${ctx.where} is cancelled. It ${ended ? "ended" : "will end"} on ${date}, and you won't be charged for it again.`,
          "If you are owed a refund, it goes to the card you paid with.",
        ],
        "See your plans",
      );
    } else {
      const start = item.current_period_start * 1000;
      sent = await send(
        ctx,
        `Your ${ctx.planName} plan has renewed: you have 14 days to change your mind`,
        [
          `Your ${ctx.planName} plan at ${ctx.where} is continuing for another year.`,
          `You have a right to cancel it from ${longDate(start)} to the end of ${longDate(start + 14 * DAY_MS)}.`,
          `To cancel, ${howToCancel(ctx)}.`,
          `If you cancel, the plan stops straight away. ${REFUND}`,
        ],
        "See or cancel your plan",
      );
    }
    if (!sent.success) console.error("[plan-notices] sendEmail failed", { sub: sub.id, error: sent.error });
  } catch (err) {
    console.error("[plan-notices] sendPlanChangeNotice threw", err);
  }
}

type SweepRow = NoticeSub & {
  id: string;
  status: string;
  stripe_subscription_id: string;
  fee_percent: number | null;
  location: { organization: { stripe_account_id: string | null } & OrgBilling };
};

export type PlanSweepResult = { checked: number; reminded: number; feesChanged: number; errors: string[] };

/** Daily: send due renewal reminders, and move each plan to the garage's current platform fee. */
export async function runServicePlanSweep(admin: Admin, now = new Date()): Promise<PlanSweepResult> {
  const results: PlanSweepResult = { checked: 0, reminded: 0, feesChanged: 0, errors: [] };
  for (let page = 0; ; page++) {
    const { data, error } = await admin
      .from("plan_subscriptions")
      .select(
        "id, status, interval, created_at, current_period_end, last_reminder_at, stripe_subscription_id, fee_percent, location:locations!location_id(organization:organizations!organization_id(stripe_account_id, tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end))",
      )
      .in("status", ["active", "trialing", "past_due", "unpaid"])
      .eq("cancel_at_period_end", false)
      .not("stripe_subscription_id", "is", null)
      .order("id")
      .range(page * PAGE, (page + 1) * PAGE - 1);
    if (error) {
      results.errors.push(`query: ${error.message}`);
      return results;
    }
    const rows = data as unknown as SweepRow[];
    for (const row of rows) {
      results.checked++;
      try {
        await sweepOne(admin, row, now, results);
      } catch (err) {
        results.errors.push(`${row.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (rows.length < PAGE) return results;
  }
}

async function sweepOne(admin: Admin, row: SweepRow, now: Date, results: PlanSweepResult) {
  const org = row.location.organization;
  if (!org.stripe_account_id) return;
  const account = { stripeAccount: org.stripe_account_id };
  const lastReminder = row.last_reminder_at;

  if ((row.status === "active" || row.status === "trialing") && reminderDue(row, now)) {
    // Stripe decides what is charged, so the email quotes Stripe.
    const sub = await stripe.subscriptions.retrieve(row.stripe_subscription_id, { expand: ["latest_invoice"] }, account);
    const ctx = sub.status === "canceled" || sub.cancel_at_period_end ? null : await noticeContext(admin, idsOf(sub));
    if (ctx) {
      // Claim first, so an overlapping run can't send it twice.
      const claim = admin.from("plan_subscriptions").update({ last_reminder_at: now.toISOString() }).eq("id", row.id);
      const { data: claimed, error } = await (
        lastReminder ? claim.eq("last_reminder_at", lastReminder) : claim.is("last_reminder_at", null)
      ).select("id");
      if (error) throw new Error(error.message);
      if (claimed?.length) {
        const sent = await sendRenewalReminder(ctx, sub);
        if (sent.success) results.reminded++;
        else {
          // Release it, so tomorrow's run tries again.
          await admin.from("plan_subscriptions").update({ last_reminder_at: lastReminder }).eq("id", row.id);
          results.errors.push(`${row.id}: reminder ${sent.error}`);
        }
      }
    }
  }

  const fee = effectiveFeePercent(org, now);
  if (row.fee_percent === null || Number(row.fee_percent) !== fee) {
    await stripe.subscriptions.update(row.stripe_subscription_id, { application_fee_percent: fee || "" }, account);
    const { error } = await admin.from("plan_subscriptions").update({ fee_percent: fee }).eq("id", row.id);
    if (error) throw new Error(error.message);
    results.feesChanged++;
  }
}
