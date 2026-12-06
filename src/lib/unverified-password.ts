import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

// AI Scan alerts #60 / #65: a password set on an account before its email was
// confirmed was chosen by whoever registered the address, not necessarily by
// the inbox owner. Migration 20261205160000 flags those passwords
// (app_metadata.password_unverified). Every sign-in that redeems an emailed
// link settles the flag:
//
//   - keep: the confirmation link we email straight after registering. Its
//     recipient is the person who just chose the password (or, if someone
//     registered their address, a person who clicked "confirm" on a
//     registration they didn't make).
//   - otherwise (magic-link sign-in, staff / platform-admin invite, recovery):
//     the password is replaced with a random one. The inbox owner is signed
//     in and can set their own password later; a pre-registered password
//     stops working.
//
// Not a "use server" module.

export const UNVERIFIED_PASSWORD_FLAG = "password_unverified";

type UserLike = { id: string; app_metadata?: Record<string, unknown> | null } | null | undefined;

export function hasUnverifiedPassword(user: UserLike): boolean {
  return user?.app_metadata?.[UNVERIFIED_PASSWORD_FLAG] === true;
}

/**
 * Settle a flagged password after an emailed-link sign-in. Returns false when
 * it could not be settled: the caller must then not keep the session, or a
 * pre-registered password would stay valid.
 */
export async function settleUnverifiedPassword(user: UserLike, opts: { keep: boolean }): Promise<boolean> {
  if (!user || !hasUnverifiedPassword(user)) return true;
  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(user.id, {
    ...(opts.keep ? {} : { password: randomBytes(32).toString("base64url") }),
    app_metadata: { [UNVERIFIED_PASSWORD_FLAG]: null },
  });
  if (error) {
    console.error("[auth] could not settle an unverified password", { userId: user.id, message: error.message });
    return false;
  }
  return true;
}
