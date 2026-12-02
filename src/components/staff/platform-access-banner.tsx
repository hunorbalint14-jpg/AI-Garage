import { ShieldAlert } from "lucide-react";

// Persistent strip while a platform operator is inside a garage they are not
// a member of (getStaffContext → platformAccess). Not dismissible: the only
// way to clear it is to leave the garage. Purple so it never reads as one of
// the garage's own banners (blue prelive, amber demo/billing).
export function PlatformAccessBanner({
  orgName,
  adminUrl,
}: {
  orgName: string;
  adminUrl: string;
}) {
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-start gap-3 rounded-lg border border-ws-purple-border bg-ws-purple-bg px-4 py-3"
    >
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-ws-purple" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ws-purple">Platform admin access</p>
        <p className="mt-0.5 text-sm text-ws-text-2">
          You&apos;re in {orgName} as a platform operator with owner rights. You aren&apos;t a
          member of this garage. Your visit shows in its audit log, and anything you change
          happens to their live data.
        </p>
      </div>
      <a
        href={adminUrl}
        className="shrink-0 text-sm font-medium text-ws-purple underline underline-offset-2"
      >
        Back to admin
      </a>
    </div>
  );
}
