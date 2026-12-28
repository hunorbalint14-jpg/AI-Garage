import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmailBatch } from "@/lib/email";
import { createStaffNotification, type CreateStaffNotificationInput } from "@/lib/staff-notifications";

/**
 * Tell the garage: one email to each person, sent together, and the bell.
 * `to` is who gets the email: the organisation's managers, or the branch's
 * staff plus `userId`. The bell always reaches the whole branch. Never throws.
 * Call it inside after(), so nobody waits for it and the server stays awake.
 */
export async function notifyGarage({
  to,
  subject,
  text,
  ...notice
}: { to: "managers" | "branch"; subject: string; text: string } & Omit<CreateStaffNotificationInput, "title">): Promise<void> {
  const email = async () => {
    const admin = createAdminClient();
    const { data, error } =
      to === "managers"
        ? await admin.from("org_users").select("user_id").eq("organization_id", notice.organizationId ?? "")
        : await admin.from("location_users").select("user_id").eq("location_id", notice.locationId);
    if (error) throw new Error(error.message);
    const ids = new Set(((data ?? []) as { user_id: string }[]).map((u) => u.user_id));
    if (to === "branch" && notice.userId) ids.add(notice.userId);
    const users = await Promise.all([...ids].map((id) => admin.auth.admin.getUserById(id)));
    const emails = new Set(users.flatMap((u) => u.data.user?.email ?? []));
    const sent = await sendEmailBatch([...emails].map((address) => ({ to: address, subject, text })));
    const failed = sent.filter((r) => !r.success);
    if (failed.length) throw new Error(`${failed.length} of ${sent.length} not sent: ${failed[0].error}`);
  };
  await Promise.all([
    createStaffNotification({ ...notice, title: subject.replace(/^[^A-Za-z]+/, "") }),
    email().catch((err) => console.error("[notify-garage] email failed", { subject, err })),
  ]);
}
