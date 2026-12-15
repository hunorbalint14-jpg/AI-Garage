import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

// When a garage sign-up's welcome email hard-bounces, the owner can never
// receive the confirm link, so they can never sign in. signUpGarage already
// refuses addresses that are malformed, have no mail server, or are suppressed,
// and undoes the sign-up if Resend rejects the send. A mailbox that doesn't
// exist only shows up later, as a bounce, so the Resend webhook calls this to
// remove that sign-up and free its subdomain.
//
// The SQL function abandoned_signup_for_email only matches an owner who never
// confirmed and never signed in, who is the sole member of a single org created
// in the last 7 days. Anything else is a real garage and is left alone.
// Deleting the org cascades to its branch, membership and seeded data.
//
// Returns the slugs removed. Never throws: a webhook must still answer 200.
export async function discardBouncedSignups(admin: Admin, emails: string[]): Promise<string[]> {
  const removed: string[] = [];
  for (const email of emails) {
    try {
      const { data, error } = await admin.rpc("abandoned_signup_for_email", { p_email: email });
      if (error) {
        console.error("[signup-cleanup] lookup failed", error.message);
        continue;
      }
      const rows = (data ?? []) as { user_id: string; organization_id: string; slug: string }[];
      for (const row of rows) {
        const { error: orgErr } = await admin.from("organizations").delete().eq("id", row.organization_id);
        if (orgErr) {
          console.error("[signup-cleanup] org delete failed", { slug: row.slug, error: orgErr.message });
          continue;
        }
        const { error: userErr } = await admin.auth.admin.deleteUser(row.user_id);
        if (userErr) console.error("[signup-cleanup] user delete failed", { slug: row.slug, error: userErr.message });
        removed.push(row.slug);
      }
    } catch (err) {
      console.error("[signup-cleanup] threw", err instanceof Error ? err.message : String(err));
    }
  }
  return removed;
}
