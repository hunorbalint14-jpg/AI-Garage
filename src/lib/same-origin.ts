// Whether a state-changing request came from a page on this same host.
// Browsers always send Origin on a cross-site POST, and a cross-site page can't
// set it or the Host, so a missing or foreign Origin means "not from us".
// Route handlers need this themselves; server actions get it from Next.
//
// Not a "use server" module.
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
