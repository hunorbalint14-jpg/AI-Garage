import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/staff/page-header";
import { DevTools } from "./dev-tools";

export const metadata = { title: "Dev tools" };

export type DevCustomer = {
  id: string;
  fullName: string | null;
  email: string | null;
  hasAuth: boolean;
  // The linked login has confirmed its email (impersonation requires it).
  loginConfirmed: boolean;
};

export type DevStaff = {
  userId: string;
  email: string;
  fullName: string | null;
  role: string;
  // False until they confirm their email (accept their invite); impersonating
  // an unconfirmed account is refused, so the UI shows that instead.
  confirmed: boolean;
};

export default async function DevPage() {
  const ctx = await requireStaffContext();

  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Dev tools" description="Restricted to owners and admins." />
      </div>
    );
  }

  const admin = createAdminClient();
  const in60 = new Date();
  in60.setDate(in60.getDate() + 60);

  const [customersRes, orgUsersRes] = await Promise.all([
    admin
      .from("customers")
      .select("id, full_name, email, user_id")
      .eq("organization_id", ctx.organization.id)
      .order("full_name", { ascending: true })
      .limit(200),
    admin
      .from("org_users")
      .select("user_id, role")
      .eq("organization_id", ctx.organization.id),
  ]);

  // Only location_users for the CURRENT location — staff at other locations
  // can't be impersonated from here because cookies are subdomain-scoped.
  const locationUsersRes = await admin
    .from("location_users")
    .select("user_id, role")
    .eq("location_id", ctx.location.id);

  const orgUsers = (orgUsersRes.data ?? []) as { user_id: string; role: string }[];
  const locationUsers = (locationUsersRes.data ?? []) as { user_id: string; role: string }[];

  const allStaffIds = [
    ...new Set([...orgUsers.map((u) => u.user_id), ...locationUsers.map((u) => u.user_id)]),
  ];

  const { data: { users: authUsers } } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const userMap = new Map(authUsers.map((u) => [u.id, u]));

  const staff: DevStaff[] = allStaffIds
    .map((id) => {
      const authUser = userMap.get(id);
      if (!authUser?.email) return null;
      const orgUser = orgUsers.find((u) => u.user_id === id);
      const locUser = locationUsers.find((u) => u.user_id === id);
      return {
        userId: id,
        email: authUser.email,
        fullName: (authUser.user_metadata?.full_name as string | null) ?? null,
        role: orgUser?.role ?? locUser?.role ?? "staff",
        confirmed: !!authUser.email_confirmed_at,
      };
    })
    .filter(Boolean) as DevStaff[];

  const customers: DevCustomer[] = ((customersRes.data ?? []) as {
    id: string;
    full_name: string | null;
    email: string | null;
    user_id: string | null;
  }[]).map((c) => ({
    id: c.id,
    fullName: c.full_name,
    email: c.email,
    hasAuth: !!c.user_id,
    loginConfirmed: !!(c.user_id && userMap.get(c.user_id)?.email_confirmed_at),
  }));

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <PageHeader
        title="Dev tools"
        description="Test the app as any customer or staff member. Owner-only. Links expire in 1 hour."
      />
      <DevTools customers={customers} staff={staff} />
    </div>
  );
}
