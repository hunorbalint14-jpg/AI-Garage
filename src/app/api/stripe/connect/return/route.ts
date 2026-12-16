import { NextResponse, type NextRequest } from "next/server";
import { withSetupReturn } from "@/lib/setup-copilot-return";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { logAudit } from "@/lib/audit";
import { requireOrgAdminForRoute } from "@/lib/org-admin-route";

// Stripe redirects here once the garage finishes (or pauses) Express
// onboarding. We pull the live account status and persist the flags before
// sending the user back to the settings page.
async function handle(request: NextRequest) {
  // Same gate as the refresh route: owner/admin of this tenant, step-up done
  // (AI Scan #41, #68).
  const ctx = await requireOrgAdminForRoute();
  if (!ctx) {
    return NextResponse.redirect(new URL("/staff/settings", request.url));
  }
  const orgId = ctx.organization.id;
  const admin = createAdminClient();

  const { data: org } = await admin
    .from("organizations")
    .select("stripe_account_id")
    .eq("id", orgId)
    .maybeSingle();

  if (org?.stripe_account_id) {
    try {
      const account = await stripe.accounts.retrieve(org.stripe_account_id as string);
      await admin
        .from("organizations")
        .update({
          stripe_charges_enabled: !!account.charges_enabled,
          stripe_payouts_enabled: !!account.payouts_enabled,
          stripe_details_submitted: !!account.details_submitted,
        })
        .eq("id", orgId);
      await logAudit({
        organizationId: orgId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email ?? null,
        action: "stripe.connect_complete",
        entityType: "stripe_account",
        entityId: account.id,
        metadata: {
          charges_enabled: !!account.charges_enabled,
          payouts_enabled: !!account.payouts_enabled,
          details_submitted: !!account.details_submitted,
        },
      });
    } catch (err) {
      console.error("[stripe/connect/return] account fetch failed", err);
    }
  }

  return NextResponse.redirect(new URL("/staff/settings?stripe=return", request.url));
}

// Started from the setup chat? Land back in it instead of Settings.
export const GET = withSetupReturn("stripe", handle);
