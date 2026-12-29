import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTenant } from "@/lib/tenant-data";
import { RegisterForm } from "./register-form";
import { AuthPage } from "@/components/auth-page";

export const metadata = { title: "Create an account" };

export default async function RegisterPage() {
  const tenant = await getCurrentTenant();
  if (!tenant) redirect("/");

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) redirect("/dashboard");

  return (
    <AuthPage>
      <RegisterForm garageName={tenant.organization.name} locations={tenant.locations} />
    </AuthPage>
  );
}
