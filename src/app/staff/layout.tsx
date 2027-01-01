import { Suspense } from "react";
import { Space_Grotesk, JetBrains_Mono } from "next/font/google";
import { getStaffContextAllowingMfaPending } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { StaffShell } from "@/components/staff/staff-shell";
import { ColorSchemeSync } from "@/components/staff/color-scheme-sync";
import { NotificationsBell } from "@/components/staff/notifications-bell";
import {
  StreamedNotificationsBell,
  NotificationsBellFallback,
} from "@/components/staff/notifications-bell-slot";
import {
  listRecentNotifications,
  unreadNotificationCount,
  countUnreadTicketNotifications,
  latestUnreadTicketReply,
  TICKET_NOTIFICATION_KINDS,
} from "@/lib/staff-notifications";
import { countLiveOrgTickets } from "@/lib/support-tickets";
import { onBrandColor } from "@/lib/brand-color";
import { AI_GARAGE_TAB } from "@/lib/browser-tab";
import { SupportLauncher } from "@/components/staff/support/support-launcher";
import { SupportLauncherSlot } from "@/components/staff/support/support-launcher-slot";
import { headers as nextHeaders } from "next/headers";
import { redirect } from "next/navigation";
import { isDpaAccepted } from "@/lib/dpa";
import { isOwnerMfaEnforced, mfaAppliesToRole, hasVerifiedMfa, isMfaNudgeDismissed } from "@/lib/mfa";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { MfaNudge } from "@/components/staff/mfa-nudge";
import { TenantBillingNudge, type BillingNudgeReason } from "@/components/staff/tenant-billing-nudge";
import { DemoDataBanner } from "@/components/staff/demo-data-banner";
import { PreliveBanner } from "@/components/staff/prelive-banner";
import { PlatformAccessBanner } from "@/components/staff/platform-access-banner";
import { recordPlatformTenantAccess, platformAdminHomeUrl } from "@/lib/platform-access";
import { isPrelive } from "@/lib/prelive";
import { hasDemoData } from "@/lib/demo-sandbox";
import { tenantBillingState, tierFor, type OrgBilling } from "@/lib/tenant-plans";

type BillingNudge = { reason: BillingNudgeReason; date: string | null; planName: string };

const fmtNudgeDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

function computeBillingNudge(billing: OrgBilling | null, eligible: boolean): BillingNudge | null {
  if (!eligible || !billing) return null;
  const s = tenantBillingState(billing);
  const planName = tierFor(billing).name;
  switch (s.state) {
    case "trial_ending":
      return { reason: "trial_ending", date: fmtNudgeDate(s.until), planName };
    case "trial_ended":
      return { reason: "trial_ended", date: fmtNudgeDate(s.since), planName };
    case "grace":
      return { reason: "grace", date: fmtNudgeDate(s.until), planName };
    case "lapsed":
      return { reason: "lapsed", date: null, planName };
    default:
      return null;
  }
}

// Workshop design fonts (UX review §1b) — scoped to /staff via the wrapper's
// CSS variables, same pattern as /admin. globals.css uses `@theme inline`, so
// font-sans → var(--font-sans) and font-mono → var(--font-geist-mono);
// override exactly those within the staff subtree. `contents` keeps the
// wrapper out of layout. Known limitation (shared with /admin): portalled
// overlays render outside this subtree and keep the root fonts.
const wsSans = Space_Grotesk({ subsets: ["latin"], variable: "--font-staff-sans" });
const wsMono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-staff-mono" });
const wsFontScope = {
  "--font-sans": "var(--font-staff-sans)",
  "--font-geist-mono": "var(--font-staff-mono)",
} as React.CSSProperties;

// Staff use AI Garage, so their tabs keep our icon; the garage's customers see the garage's.
export const metadata = AI_GARAGE_TAB;

function StaffFonts({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${wsSans.variable} ${wsMono.variable} staff contents font-sans`} style={wsFontScope}>
      {children}
    </div>
  );
}

export default async function StaffLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The layout runs its own MFA gate below (redirect to /staff/mfa), so it
  // loads the context without requireStaffContext's MFA refusal.
  const ctx = await getStaffContextAllowingMfaPending();
  if (!ctx) return <StaffFonts>{children}</StaffFonts>;

  const fullName = ctx.user.fullName ?? ctx.user.email ?? "Staff";
  const role = ctx.orgRole ?? ctx.locationRole ?? "staff";
  const admin = createAdminClient();

  const reqHeaders = await nextHeaders();
  const pathname = reqHeaders.get("x-pathname") ?? "";

  // Post-login branch chooser + owner AI-setup survey render full-screen (no nav
  // shell, no gates) — they sit between sign-in and the portal; gates re-apply
  // once the user moves on.
  if (pathname.startsWith("/staff/select-branch") || pathname.startsWith("/staff/onboarding")) {
    return <StaffFonts>{children}</StaffFonts>;
  }

  const onAcceptancePage =
    pathname.startsWith("/staff/dpa-acceptance") || pathname.startsWith("/staff/login");
  const onMfaPage = pathname.startsWith("/staff/mfa") || pathname.startsWith("/staff/login");
  const mfaApplies = mfaAppliesToRole(ctx.orgRole) && !onMfaPage;
  const [streaming, tyreCareEnabled] = await Promise.all([
    isFeatureEnabled("streaming_dashboard"),
    isFeatureEnabled("tyre_care"),
  ]);
  const hiddenNavKeys = tyreCareEnabled ? [] : ["tyre-care"];

  // The MFA step-up flag gates a redirect below, so it must resolve before we
  // render — it can't be deferred behind Suspense. Notifications are
  // display-only: when streaming, defer them behind a Suspense boundary so the
  // nav chrome paints before the two notification queries resolve; otherwise
  // fetch everything up front in parallel (the original behaviour).
  // Ticket-kind notifications belong to the support widget (badge + peek
  // toast); the bell excludes them so replies aren't double-badged.
  const launcherStaticProps = {
    brandColor: ctx.branding.primaryColor ?? "#6265f1",
    onBrand: onBrandColor(ctx.branding.primaryColor ?? "#6265f1"),
    firstName: fullName.split(/\s+/)[0] || "there",
    userEmail: ctx.user.email ?? null,
    role: ctx.orgRole ?? ctx.locationRole ?? "staff",
    branchName: ctx.location.name,
    buildSha: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
  };
  let bell: React.ReactNode;
  let launcher: React.ReactNode;
  let mfaVerified: boolean;
  if (streaming) {
    mfaVerified = mfaApplies ? await hasVerifiedMfa(ctx.user.id, ctx.sessionId) : true;
    bell = (
      <Suspense fallback={<NotificationsBellFallback />}>
        <StreamedNotificationsBell
          locationId={ctx.location.id}
          excludeKinds={TICKET_NOTIFICATION_KINDS}
        />
      </Suspense>
    );
    launcher = (
      <SupportLauncherSlot
        userId={ctx.user.id}
        organizationId={ctx.organization.id}
        staticProps={launcherStaticProps}
      />
    );
  } else {
    const [unreadCount, recentNotifications, verified, unreadReplyCount, latestUnread, openTicketCount] =
      await Promise.all([
        unreadNotificationCount(ctx.location.id, { excludeKinds: TICKET_NOTIFICATION_KINDS }),
        listRecentNotifications(ctx.location.id, 8, { excludeKinds: TICKET_NOTIFICATION_KINDS }),
        mfaApplies ? hasVerifiedMfa(ctx.user.id, ctx.sessionId) : Promise.resolve(true),
        countUnreadTicketNotifications(ctx.user.id),
        latestUnreadTicketReply(ctx.user.id),
        countLiveOrgTickets(ctx.organization.id),
      ]);
    mfaVerified = verified;
    bell = <NotificationsBell unreadCount={unreadCount} recent={recentNotifications} />;
    launcher = (
      <SupportLauncher
        {...launcherStaticProps}
        openTicketCount={openTicketCount}
        unreadReplyCount={unreadReplyCount}
        latestUnread={latestUnread}
      />
    );
  }
  // Branches the user can switch between come straight off the staff context.
  const locationsData = ctx.accessibleLocations;

  // Platform operator inside a garage they don't belong to: one audit row per
  // session into the garage's own log (dedup'd; no-op for members).
  await recordPlatformTenantAccess(ctx);

  // Owner/admin MFA gate. When owner MFA is enforced, owners/admins who
  // haven't cleared a passkey step-up this session go to /staff/mfa. It runs
  // before the DPA and onboarding gates: those pages need a verified session
  // (requireStaffContext), so sending an unverified user there first would
  // bounce between them and /staff/mfa. With enforcement off it shows a nudge
  // banner instead — but only for those without a credential yet (else it
  // returns on every reload even with nothing left to set up), and not while a
  // recent dismissal cookie is parked (checked first — it skips the credential
  // query).
  let showMfaNudge = false;
  if (mfaApplies && !mfaVerified) {
    if (await isOwnerMfaEnforced()) redirect("/staff/mfa");
    if (!(await isMfaNudgeDismissed(ctx.user.id))) {
      const { count } = await admin
        .from("webauthn_credentials")
        .select("id", { count: "exact", head: true })
        .eq("user_id", ctx.user.id);
      showMfaNudge = (count ?? 0) === 0;
    }
  }

  // DPA acceptance gate — skip on the acceptance page itself + login. Platform
  // operators skip it too: the DPA is the garage's agreement to accept, and an
  // operator clicking through would accept it on the garage's behalf.
  if (!onAcceptancePage && !onMfaPage && !ctx.platformAccess && !isDpaAccepted(ctx.branding.dpaVersion)) {
    redirect("/staff/dpa-acceptance");
  }

  // Owner AI-setup gate — a new owner completes the onboarding survey (which
  // generates their per-org AI brief) before reaching the dashboard. Owners
  // only; checked after DPA so legal acceptance comes first. Not for platform
  // operators (owner by proxy) — the brief is the garage's to write.
  // The setup chat's import hand-off opens the customer import mid-setup, so
  // that page stays reachable (it links back to the chat).
  const onSetupHandoffPage = pathname.startsWith("/staff/customers/import");
  const checkAiSetup =
    ctx.orgRole === "owner" && !ctx.platformAccess && !onAcceptancePage && !onMfaPage && !onSetupHandoffPage;
  const [orgRes, demoActive] = await Promise.all([
    checkAiSetup
      ? admin.from("organizations").select("ai_onboarded_at").eq("id", ctx.organization.id).maybeSingle()
      : null,
    // Demo sandbox strip (#506): everyone sees it while demo rows exist; only
    // owner/admin can wipe. One indexed head-count per render.
    hasDemoData(admin, ctx.organization.id),
  ]);
  if (checkAiSetup && !(orgRes?.data as { ai_onboarded_at: string | null } | null)?.ai_onboarded_at) {
    redirect("/staff/onboarding");
  }

  // Owner billing nudge: payment past-due, or a paid-tier trial ending within 7 days.
  const billingNudge = computeBillingNudge(
    ctx.tenantBilling,
    ctx.orgRole === "owner" && !pathname.startsWith("/staff/settings/billing"),
  );

  const brandColor = ctx.branding.primaryColor ?? "#6265f1";
  const orgLogoUrl = ctx.branding.logoUrl;

  const orgInitials = ctx.organization.name
    .split(/\s+/)
    .map((w: string) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  const userInitials = fullName
    .split(/\s+/)
    .map((w: string) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  return (
    <StaffFonts>
      <ColorSchemeSync dark={true} />
      <a
        href="#main"
        className="fixed left-3 top-3 z-[70] rounded-lg border border-ws-border-2 bg-ws-card px-4 py-2 text-sm font-semibold text-ws-text not-focus:sr-only print:hidden"
      >
        Skip to page
      </a>
      {/* Shared fixed top-right cluster: support launcher + notifications
          bell. data-support-widget keeps the whole cluster out of the
          widget's screenshot capture. */}
      <div
        className="fixed top-2 right-3 z-40 flex items-center gap-2 sm:top-3 sm:right-4 print:hidden"
        data-support-widget
      >
        {launcher}
        {bell}
      </div>
      <StaffShell
        brandColor={brandColor}
        orgRole={ctx.orgRole}
        locationPermissions={ctx.locationPermissions}
        orgName={ctx.organization.name}
        orgInitials={orgInitials}
        orgLogoUrl={orgLogoUrl}
        userName={fullName}
        userEmail={ctx.user.email ?? null}
        userInitials={userInitials}
        locations={locationsData}
        currentLocationId={ctx.activeLocation.id}
        role={role}
        hiddenNavKeys={hiddenNavKeys}
        garageSince={ctx.organization.created_at}
      >
        <div className="contents print:hidden">
          {ctx.platformAccess && (
            <PlatformAccessBanner orgName={ctx.organization.name} adminUrl={platformAdminHomeUrl()} />
          )}
          {showMfaNudge && <MfaNudge userId={ctx.user.id} />}
          {billingNudge && <TenantBillingNudge reason={billingNudge.reason} date={billingNudge.date} planName={billingNudge.planName} />}
          {isPrelive(ctx.activeLocation) && <PreliveBanner locationName={ctx.activeLocation.name} />}
          {demoActive && <DemoDataBanner canWipe={ctx.orgRole === "owner" || ctx.orgRole === "admin"} />}
        </div>
        {children}
      </StaffShell>
    </StaffFonts>
  );
}
