import { StaffLoginForm } from "./login-form";
import { getCurrentTenant } from "@/lib/tenant-data";
import { loginLinkError } from "@/lib/login-link-error";
import { AuthPage } from "@/components/auth-page";

export const metadata = { title: "Staff sign in" };

type Props = {
  searchParams: Promise<{ email?: string; error?: string | string[] }>;
};

export default async function StaffLoginPage({ searchParams }: Props) {
  const params = await searchParams;
  const tenant = await getCurrentTenant();

  return (
    <AuthPage>
      <StaffLoginForm
        onGarageSite={!!tenant}
        initialEmail={params.email ?? ""}
        initialError={loginLinkError(params.error, "Sign in with your password to carry on.")}
      />
    </AuthPage>
  );
}
