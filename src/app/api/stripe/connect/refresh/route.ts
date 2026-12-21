import { NextResponse, type NextRequest } from "next/server";
import { withSetupReturn } from "@/lib/setup-copilot-return";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripe, connectOnboardingUrls } from "@/lib/stripe";
import { reportStripeConnectFailure } from "@/lib/stripe-connect-alert";
import { requireOrgAdminForRoute } from "@/lib/org-admin-route";

// Stripe sends the garage here if the onboarding session expires. Generate
// a fresh Account Link and forward them back into the flow.
//
// Owners and admins only, matching the stripe_connect permission the in-app
// "Connect Stripe" action requires (AI Scan #41), and only once any owed
// passkey step-up is done: a fresh link opens the payout account's hosted
// onboarding, where business and bank details can change (AI Scan #68).
async function handle(request: NextRequest) {
  const ctx = await requireOrgAdminForRoute();
  if (!ctx) {
    return NextResponse.redirect(new URL("/staff/settings", request.url));
  }

  const admin = createAdminClient();
  const { data: org } = await admin
    .from("organizations")
    .select("stripe_account_id")
    .eq("id", ctx.organization.id)
    .maybeSingle();

  if (!org?.stripe_account_id) {
    return NextResponse.redirect(new URL("/staff/settings", request.url));
  }

  try {
    const link = await stripe.accountLinks.create({
      account: org.stripe_account_id as string,
      ...connectOnboardingUrls(ctx.organization.slug),
      type: "account_onboarding",
    });
    return NextResponse.redirect(link.url);
  } catch (err) {
    console.error("[stripe/connect/refresh] link create failed", err);
    await reportStripeConnectFailure({
      step: "onboarding link",
      organizationSlug: ctx.organization.slug,
      error: err,
    });
    return NextResponse.redirect(new URL("/staff/settings?stripe=link-failed", request.url));
  }
}

// Started from the setup chat? Land back in it instead of Settings.
export const GET = withSetupReturn("stripe", handle);
