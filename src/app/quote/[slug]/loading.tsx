import { PageLoader } from "@/components/ui/spinner";

// Public token-gated quote page — standalone, so the cold load fills the screen.
export default function Loading() {
  return <PageLoader />;
}
