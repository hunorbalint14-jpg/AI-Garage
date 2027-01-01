import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/** The loading sign on garages' customer pages: plain, because AI Garage's mark (AigSpinner) stays off them. */
export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle aria-hidden className={cn("size-[1.15em] shrink-0 animate-spin", className)} />;
}

/** The same sign on a dark page of its own, for a `loading.tsx`. */
export function PageLoader() {
  return (
    <div className="aig-loader" role="status" aria-label="Loading">
      <Spinner className="size-12 text-white/70" />
    </div>
  );
}
