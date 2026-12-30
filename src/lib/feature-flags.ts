import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { cacheGet, cacheSet, cacheDel } from "@/lib/redis";

// Platform-wide feature flags. The registry below is the source of truth for
// which flags exist (label/description drive the admin UI); the feature_flags
// table only stores the on/off override + audit trail. Reads fail OPEN to the
// code default when Redis, the DB, or the row is unavailable — a flag lookup
// must never break a request.
//
// Toggled at admin.<root>/admin/feature-flags. Add a flag by adding a registry
// entry here and reading it with isFeatureEnabled() at the consumer.

export type FeatureFlagDef = {
  label: string;
  description: string;
  default: boolean;
};

export const FEATURE_FLAGS = {
  streaming_dashboard: {
    label: "Faster staff menus",
    description:
      "Show the staff menus without waiting for the notifications bell and support button to load. The dashboard itself always loads this way.",
    default: false,
  },
  support_assist_sonnet: {
    label: "Better support answers (Sonnet)",
    description:
      "Answer support questions with Claude Sonnet instead of Haiku. The answers are better, and each one costs about three times as much.",
    default: false,
  },
  evhc: {
    label: "Vehicle health checks",
    description:
      "Vehicle health checks: the health check on a job card, the screens a technician fills in, and the report for the customer. Off = health checks are hidden everywhere.",
    default: false,
  },
  deferred_followups: {
    label: "Follow-up messages about deferred work",
    description:
      "Messages sent 14 and 30 days after a customer puts work off. Off = none are sent; the Deferred work page still works. Each branch must also switch this on under Automations.",
    default: false,
  },
  tyre_care: {
    label: "Tyre-care recommendations",
    description:
      "The Tyre care page, with daily suggestions for swapping tyres round and wheel alignment, and the wheel balancing prompt on a job card. Off = all of it is hidden. Customers get nothing until staff approve it. Each branch must also switch this on under Automations.",
    default: false,
  },
  activation_emails: {
    label: "First-week activation emails",
    description:
      "Emails to the owner 1, 3 and 7 days after a garage signs up. They stop at the first real booking or invoice. Off = none are sent.",
    default: false,
  },
  owner_mfa_enforced: {
    label: "Require a passkey from owners, admins and accountants",
    description:
      "On = owners, admins and accountants must also use their passkey each time they sign in, and can see no data until they have. A first passkey then needs a code emailed to the account. Off = they only see a reminder. Check that owners have a passkey before you switch it on.",
    default: false,
  },
  job_documents: {
    label: "Job documents",
    description:
      "PDFs on the job card: staff upload, open and delete reports, authorisations and old invoices. Applies to every garage. Off = the card is hidden and uploads are refused; files already stored are still removed when a job or customer is deleted or erased.",
    default: false,
  },
  job_document_summaries: {
    label: "Job document summaries",
    description:
      "A Summarise button on each job card PDF, for staff only. Needs Job documents on as well. Applies to every garage; each summary costs a few pence and is kept for the whole team. Off = no PDF is sent to the AI and stored summaries are hidden.",
    default: false,
  },
  setup_copilot: {
    label: "Setup copilot",
    description:
      "First-login setup as a chat (Phase 1): the copilot asks plain questions and turns answers into settings changes. Hours, bays, MOT arrangement and the AI profile save straight away with Undo while the branch is prelive; VAT and business structure always wait for the owner's Apply. Also lets the owner ask the support assistant to change settings, and guides them through setting up a branch added later; once any branch is live, every change waits for Apply. Off = the same page shows only the AI questions, as a form.",
    default: false,
  },
} as const satisfies Record<string, FeatureFlagDef>;

export type FeatureFlagKey = keyof typeof FEATURE_FLAGS;

// Short TTL: a toggle should take effect across the estate within ~30s without
// the admin having to wait, while still sparing the DB a read per request. The
// admin action also evicts the key eagerly via invalidateFeatureFlag().
const FLAG_CACHE_TTL_SEC = 30;
const flagKey = (key: FeatureFlagKey) => `flag:${key}`;

// Is the flag on? Redis-cached service-role read; falls open to the registry
// default on any miss/error so a flag lookup can never break a request. Wrapped
// in React cache() so the layout and page reading the same flag in one request
// share a single lookup (one DB hit on a Redis miss, e.g. local dev).
export const isFeatureEnabled = cache(async (key: FeatureFlagKey): Promise<boolean> => {
  const fallback = FEATURE_FLAGS[key].default;

  const cached = await cacheGet<boolean>(flagKey(key));
  if (cached !== null) return cached;

  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("feature_flags")
      .select("enabled")
      .eq("key", key)
      .maybeSingle();
    if (error) return fallback;
    const enabled = (data?.enabled as boolean | undefined) ?? fallback;
    await cacheSet(flagKey(key), enabled, FLAG_CACHE_TTL_SEC);
    return enabled;
  } catch {
    return fallback;
  }
});

// Drop a flag's cached value so the next read reflects a just-saved toggle.
export async function invalidateFeatureFlag(key: FeatureFlagKey): Promise<void> {
  await cacheDel(flagKey(key));
}

export type FeatureFlagState = {
  key: FeatureFlagKey;
  label: string;
  description: string;
  enabled: boolean;
  default: boolean;
};

// Every registered flag with its current persisted state, for the admin UI.
// Reads straight from the DB (not the cache) so the operator always sees truth.
// Unknown keys lingering in the table are ignored — the registry is canonical.
export async function listFeatureFlags(): Promise<FeatureFlagState[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.from("feature_flags").select("key, enabled");
  // Showing every flag as off would invite someone to switch it.
  if (error) throw new Error(`Feature flags could not be read: ${error.message}`);
  const overrides = new Map<string, boolean>(
    ((data ?? []) as { key: string; enabled: boolean }[]).map((r) => [r.key, r.enabled]),
  );

  return (Object.keys(FEATURE_FLAGS) as FeatureFlagKey[]).map((key) => {
    const def = FEATURE_FLAGS[key];
    return {
      key,
      label: def.label,
      description: def.description,
      default: def.default,
      enabled: overrides.get(key) ?? def.default,
    };
  });
}
