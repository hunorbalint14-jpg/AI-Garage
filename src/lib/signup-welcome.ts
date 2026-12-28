import { sendEmail, tenantBookingUrl, renderPlatformEmail, paragraphsToHtml } from "@/lib/email";
import {
  emailButton,
  emailSteps,
  emailBullets,
  emailSubheading,
  emailLink,
  ACCENT_DEFAULT,
  type EmailStep,
} from "@/lib/email-layout";
import { TIERS } from "@/lib/tenant-plans";
import { CONFIRM_LINK_TTL_TEXT } from "@/lib/email-confirmation";

// ── New-org welcome ─────────────────────────────────────────────────────────
// Sent right after a garage signs up (signUpGarage), for every new org — they
// all start on the free Starter tier, so this is the platform's first contact.
// Branded as AI Garage. Warm confirmation → primary "Sign in" → a 3-step
// getting-started → what the product does → the plans (prices derived from
// TIERS so this email can never disagree with the billing page) → help. The
// canonical onboarding email; paid-tier subscribers get a separate billing
// receipt, not a second getting-started.
//
// Never throws. Returns whether Resend accepted it: signUpGarage awaits this and
// undoes the whole sign-up when it fails, because an owner who never gets the
// confirm link can't sign in to the garage it just created.
export type WelcomeEmailResult = { ok: true } | { ok: false; error: string; suppressed?: boolean };

export async function sendOrgWelcomeEmail(input: {
  ownerName: string;
  email: string;
  orgName: string;
  /** The org's subdomain — every link is scoped to the garage's own site. */
  slug: string;
  /**
   * One-time confirm-your-email link (lib/email-confirmation). The owner can't
   * sign in until they click it, so it's the primary call to action.
   */
  confirmUrl: string;
}): Promise<WelcomeEmailResult> {
  try {
    const { ownerName, email, orgName, slug, confirmUrl } = input;
    const first = ownerName.trim().split(/\s+/)[0] || "there";

    const signInUrl = tenantBookingUrl(slug, `/staff/login?email=${encodeURIComponent(email)}`);
    const bookingUrl = tenantBookingUrl(slug, "/book");
    const billingUrl = tenantBookingUrl(slug, "/staff/settings/billing");

    const steps: EmailStep[] = [
      {
        title: "Finish your AI setup",
        detail: "Answer a few quick questions so AI Garage writes messages, quotes and diagnostics in your garage's voice.",
        cta: { url: tenantBookingUrl(slug, "/staff/onboarding"), label: "Open AI setup" },
      },
      {
        title: "Add your services & bays",
        detail: "List what you offer, your prices and your bays so bookings and invoices fill themselves in.",
        cta: { url: tenantBookingUrl(slug, "/staff/services"), label: "Add services" },
      },
      {
        title: "Share your booking link",
        detail: "Send customers your online booking page so they can book in day or night.",
        cta: { url: bookingUrl, label: "View your booking page" },
      },
    ];

    const valueBullets = [
      "Drafts customer messages, quotes and diagnostics with AI",
      "Shows whose MOT or service is due, ready for you to send a reminder",
      "Takes online bookings and card payments",
      "Tracks jobs, invoices and revenue in one place",
    ];

    const monthly = (pence: number) => (pence === 0 ? "free" : `£${pence / 100}/mo`);
    const tierBullets = [
      `Starter (your plan) — ${monthly(TIERS.starter.monthlyPence)} · 1 branch, core tools`,
      `Pro — ${monthly(TIERS.pro.monthlyPence)} · up to ${TIERS.pro.maxLocations} branches, plus accounting sync (Xero/QuickBooks), campaigns, automatic reminders & invoice chasing`,
      `Growth — ${monthly(TIERS.growth.monthlyPence)} · up to ${TIERS.growth.maxLocations} branches, plus the AI receptionist and no payment fee`,
    ];

    const intro = `Hi ${first},\n\n${orgName} is all set up on AI Garage — welcome aboard. Confirm your email to sign in and get going. The button below confirms it and opens your dashboard:`;
    const confirmNote = `The link expires in ${CONFIRM_LINK_TTL_TEXT}. If it has expired, sign in with your password and we'll send a new one. Didn't sign up? You can ignore this email.`;

    const seePlansLink = `<div style="margin-top:10px">${emailLink("See plans & pricing", billingUrl, ACCENT_DEFAULT)}</div>`;

    const bodyHtml =
      paragraphsToHtml(intro) +
      emailButton({ url: confirmUrl, label: "Confirm email & sign in" }, ACCENT_DEFAULT) +
      paragraphsToHtml(confirmNote) +
      emailSubheading("Get started") +
      emailSteps(steps, ACCENT_DEFAULT) +
      emailSubheading("What you can do") +
      emailBullets(valueBullets, ACCENT_DEFAULT) +
      emailSubheading("Your plan") +
      emailBullets(tierBullets, ACCENT_DEFAULT) +
      seePlansLink;

    const html = renderPlatformEmail({
      preheader: "Confirm your email to start using AI Garage.",
      badge: "Confirm your email",
      heading: "Welcome to AI Garage",
      bodyHtml,
      footerNote: "Questions getting set up? Just reply to this email.",
    });

    const text = [
      intro,
      `Confirm email & sign in: ${confirmUrl}`,
      confirmNote,
      `Already confirmed? Sign in: ${signInUrl}`,
      "Get started:",
      steps.map((s, i) => `${i + 1}. ${s.title} — ${s.detail}\n   ${s.cta!.url}`).join("\n\n"),
      `What you can do:\n${valueBullets.map((b) => `• ${b}`).join("\n")}`,
      `Your plan:\n${tierBullets.map((b) => `• ${b}`).join("\n")}\nSee plans & pricing: ${billingUrl}`,
      "Questions getting set up? Just reply to this email.",
    ].join("\n\n");

    const sent = await sendEmail({
      to: email,
      subject: `Welcome to AI Garage, ${orgName}`,
      text,
      html,
    });
    if (!sent.success) {
      console.error("[welcome] org: sendEmail failed", { slug, error: sent.error });
      return { ok: false, error: sent.error, suppressed: sent.suppressed };
    }
    return { ok: true };
  } catch (err) {
    console.error("[welcome] sendOrgWelcomeEmail threw", err);
    return { ok: false, error: err instanceof Error ? err.message : "Unknown email error" };
  }
}
