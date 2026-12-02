import { redis } from "@/lib/redis";
import { logAudit } from "@/lib/audit";
import type { StaffContext } from "@/lib/staff-context";

// Platform operators (platform_admins rows / PLATFORM_ADMIN_EMAILS) act as
// owner in every garage's staff portal — see getStaffContext. That access is
// intentional (support, debugging), but it must never be silent:
//   1. the operator sees a persistent banner while inside a garage they don't
//      belong to (PlatformAccessBanner, rendered by the staff layout), and
//   2. the garage's own audit log gets one platform.tenant_access row per
//      operator session, so the owner can see when an operator was in.
// The pattern follows Salesforce "login as" banners and Google Access
// Transparency logs; owner consent / time-boxed grants are a possible
// follow-up, not part of this.

// One row per (operator, org, auth session). Sessions are hard-capped at 12h,
// so the dedup marker never needs to outlive that.
const DEDUP_TTL_SEC = 12 * 60 * 60;

export function platformAccessDedupKey(userId: string, orgId: string, sessionId: string): string {
  return `platformaccess:${userId}:${orgId}:${sessionId}`;
}

// Per-isolate fallback when Redis isn't configured (local dev) — without it the
// event would be written on every staff navigation.
const localSeen = new Map<string, number>();

async function claimFirstSighting(key: string): Promise<boolean> {
  if (redis) {
    try {
      const res = await redis.set(key, 1, { nx: true, ex: DEDUP_TTL_SEC });
      return res === "OK";
    } catch (err) {
      console.error("[platform-access] dedup failed", err);
      // Fall through to the local map: over-logging beats losing the record.
    }
  }
  const now = Date.now();
  const expires = localSeen.get(key);
  if (expires && expires > now) return false;
  localSeen.set(key, now + DEDUP_TTL_SEC * 1000);
  return true;
}

// Record that a platform operator is inside this garage. No-op for ordinary
// members. Never throws — the staff layout must render regardless.
export async function recordPlatformTenantAccess(ctx: StaffContext): Promise<void> {
  if (!ctx.platformAccess) return;
  try {
    const { data } = await ctx.supabase.auth.getClaims();
    const sessionId = (data?.claims?.session_id as string | undefined) ?? "unknown";
    const key = platformAccessDedupKey(ctx.user.id, ctx.organization.id, sessionId);
    if (!(await claimFirstSighting(key))) return;
    await logAudit({
      organizationId: ctx.organization.id,
      actorUserId: ctx.user.id,
      actorEmail: ctx.user.email ?? null,
      action: "platform.tenant_access",
      entityType: "location",
      entityId: ctx.activeLocation.id,
      metadata: { portal: "staff", location: ctx.activeLocation.name, role_granted: "owner" },
    });
  } catch (err) {
    console.error("[platform-access] record failed", err);
  }
}

// Operator dashboard origin (admin.<root>), so the banner can send the
// operator back to where they came from. Local dev roots (localtest.me) use
// http and keep their port.
export function platformAdminHomeUrl(
  rootDomain: string | undefined = process.env.NEXT_PUBLIC_ROOT_DOMAIN,
): string {
  const root = rootDomain?.trim() || "ai-garage.co.uk";
  const isLocal = /localtest\.me|localhost|\.local(:|$)/.test(root);
  return `${isLocal ? "http" : "https"}://admin.${root}/admin`;
}
