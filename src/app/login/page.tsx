import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { CustomerLoginForm } from "./login-form";
import { getCurrentTenant } from "@/lib/tenant-data";
import { loginLinkError } from "@/lib/login-link-error";
import { AuthPage } from "@/components/auth-page";

export const metadata = { title: "Sign in" };

type Props = {
  searchParams: Promise<{ error?: string | string[] }>;
};

export default async function CustomerLoginPage({ searchParams }: Props) {
  const { error } = await searchParams;
  const tenant = await getCurrentTenant();
  // Customers belong to a garage's own address, so only staff can sign in on the main site.
  if (!tenant && (await headers()).get("x-platform-host") !== "1") {
    redirect(typeof error === "string" ? `/staff/login?error=${encodeURIComponent(error)}` : "/staff/login");
  }

  return (
    <AuthPage>
      <CustomerLoginForm
        garageName={tenant?.organization.name}
        initialError={loginLinkError(error, "Ask for a new link and open the newest email.")}
      />
    </AuthPage>
  );
}
