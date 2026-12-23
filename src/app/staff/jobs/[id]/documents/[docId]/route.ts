import { NextResponse, type NextRequest } from "next/server";
import { getStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { JOB_DOCUMENT_BUCKET } from "@/lib/job-documents";

export const dynamic = "force-dynamic";

const LINK_TTL_SECONDS = 60;

// Opens a job PDF. A plain link rather than a server action, so it opens in a
// new tab without tripping pop-up blockers, and access is checked on each
// click instead of when the page was rendered.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await params;
  const ctx = await getStaffContext();
  if (!ctx) return NextResponse.redirect(new URL("/staff/login", request.url));

  const notFound = () => new NextResponse("Document not found.", { status: 404 });
  if (!(await isFeatureEnabled("job_documents")) || !hasPermission(ctx, "bookings")) return notFound();

  const admin = createAdminClient();
  const { data } = await admin
    .from("job_documents")
    .select("job_id, location_id, storage_path, status")
    .eq("id", docId)
    .maybeSingle();
  const doc = data as { job_id: string; location_id: string; storage_path: string; status: string } | null;
  if (!doc || doc.job_id !== id || doc.location_id !== ctx.location.id || doc.status !== "ready") return notFound();

  const { data: signed, error } = await admin.storage
    .from(JOB_DOCUMENT_BUCKET)
    .createSignedUrl(doc.storage_path, LINK_TTL_SECONDS);
  if (error || !signed) return notFound();

  const response = NextResponse.redirect(signed.signedUrl);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
