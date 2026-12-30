import { createAdminClient } from "@/lib/supabase/admin";
import { resolveUnsubscribeToken } from "@/lib/unsubscribe";
import { unsubscribeAction } from "./actions";

export const metadata = { title: "Unsubscribe" };

// Marketing opt-out landing page (#596 PR 5). Reached from the link in a
// marketing email or text. Token-gated like the other public links; an
// unknown token gets a neutral page rather than confirming it exists.

export const dynamic = "force-dynamic";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="dark min-h-screen bg-[#0b0d11] text-white flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-8">{children}</div>
    </div>
  );
}

const DONE_TEXT: Record<string, string> = {
  email: "You won't get marketing emails from us any more.",
  sms: "You won't get marketing texts from us any more.",
  all: "You won't get marketing emails or texts from us any more.",
};

export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ u?: string; done?: string }>;
}) {
  const { u: token, done } = await searchParams;
  const ctx = await resolveUnsubscribeToken(createAdminClient(), token ?? null);

  if (!ctx) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-white">This link has expired</h1>
        <p className="mt-2 text-sm text-gray-300">
          To change which messages you receive, contact the garage directly or update your preferences in your
          account.
        </p>
      </Shell>
    );
  }

  if (done && DONE_TEXT[done]) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-white">You&apos;re unsubscribed</h1>
        <p className="mt-2 text-sm text-gray-300">{DONE_TEXT[done]}</p>
        <p className="mt-4 text-xs text-gray-400">
          You&apos;ll still hear from {ctx.orgName} about bookings and work on your vehicle — confirmations,
          reminders you asked for, and invoices aren&apos;t marketing.
        </p>
      </Shell>
    );
  }

  const nothingLeft = !ctx.emailConsent && !ctx.smsConsent;

  return (
    <Shell>
      <h1 className="text-xl font-semibold text-white">Stop marketing messages</h1>
      <p className="mt-2 text-sm text-gray-300">
        Choose what you&apos;d like to stop receiving from {ctx.orgName}: offers, and suggestions such as tyre care or repairs we advised.
      </p>

      {nothingLeft ? (
        <p className="mt-6 rounded-lg bg-white/[0.03] px-4 py-3 text-sm text-gray-300">
          You&apos;re already unsubscribed from marketing emails and texts.
        </p>
      ) : (
        <form action={unsubscribeAction} className="mt-6 flex flex-col gap-2">
          <input type="hidden" name="u" value={token} />
          {ctx.emailConsent && ctx.smsConsent && (
            <button
              type="submit"
              name="channel"
              value="all"
              className="rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-black hover:bg-white/90"
            >
              Unsubscribe from everything
            </button>
          )}
          {ctx.emailConsent && (
            <button
              type="submit"
              name="channel"
              value="email"
              className="rounded-lg border border-white/15 px-4 py-2.5 text-sm font-medium text-gray-300 hover:bg-white/10"
            >
              Stop marketing emails
            </button>
          )}
          {ctx.smsConsent && (
            <button
              type="submit"
              name="channel"
              value="sms"
              className="rounded-lg border border-white/15 px-4 py-2.5 text-sm font-medium text-gray-300 hover:bg-white/10"
            >
              Stop marketing texts
            </button>
          )}
        </form>
      )}

      <p className="mt-6 text-xs text-gray-400">
        Messages about your bookings, jobs and invoices aren&apos;t affected.
      </p>
    </Shell>
  );
}
