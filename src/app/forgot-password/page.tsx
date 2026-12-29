import { headers } from "next/headers";
import { ForgotPasswordForm } from "./forgot-password-form";
import { AuthPage } from "@/components/auth-page";
import { getCurrentTenant } from "@/lib/tenant-data";

export const metadata = { title: "Reset your password" };

type Props = {
  searchParams: Promise<{ from?: string }>;
};

export default async function ForgotPasswordPage({ searchParams }: Props) {
  const [{ from }, h, tenant] = await Promise.all([searchParams, headers(), getCurrentTenant()]);
  // Only a garage's own address has customers.
  const signInPath =
    h.get("x-platform-host") === "1" ? "/admin/login" : !tenant || from === "staff" ? "/staff/login" : "/login";

  return (
    <AuthPage>
      <ForgotPasswordForm signInPath={signInPath} />
    </AuthPage>
  );
}
