import { listShares } from "@/lib/doc-shares";
import { ShareManager } from "./share-manager";

export const metadata = { title: "Document links" };

// Platform-admin page for minting + revoking signed share links to internal
// docs (technical reference, user manual). Access is gated by the /admin
// layout: reserved admin host + PLATFORM_ADMIN_EMAILS allowlist. The server
// actions re-check the allowlist themselves.
export default async function AdminDocSharesPage() {
  const shares = await listShares();

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-3xl text-[12.5px] text-[#9aa1ad]">
        Make a link that lets someone outside open an AI Garage document (the technical
        reference or the user manual) without signing in. Copy the link when it appears: it is
        shown once and can&apos;t be looked up later.
      </p>

      <ShareManager shares={shares} />
    </div>
  );
}
