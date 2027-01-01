import { PageLoader } from "@/components/ui/spinner";

// Customer portal home (and its sub-routes) — no persistent layout shell, so the
// full-screen loader is the right fit, matching /book and /plan.
export default function Loading() {
  return <PageLoader />;
}
