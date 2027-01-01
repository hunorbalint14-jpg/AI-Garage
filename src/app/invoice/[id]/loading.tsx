import { PageLoader } from "@/components/ui/spinner";

// Public invoice view — standalone, so the cold load fills the screen.
export default function Loading() {
  return <PageLoader />;
}
