import { ResetPasswordForm } from "./reset-password-form";
import { AuthPage } from "@/components/auth-page";
import { authButtonCls, authCardCls } from "@/components/auth-styles";

export const metadata = { title: "Choose a new password" };

type Props = {
  searchParams: Promise<{ t?: string }>;
};

export default async function ResetPasswordPage({ searchParams }: Props) {
  const { t } = await searchParams;

  return (
    <AuthPage>
      {t ? (
        <ResetPasswordForm token={t} />
      ) : (
        <div className={`${authCardCls} max-w-sm text-center`}>
          <h1 className="text-xl font-bold">Link invalid</h1>
          <p className="mt-2 text-sm text-gray-300">This reset link is missing or has expired.</p>
          <a href="/forgot-password" className={`${authButtonCls} mt-6`}>
            Request a new reset link
          </a>
        </div>
      )}
    </AuthPage>
  );
}
