import { BlockSkeleton, TableSkeleton } from "@/components/staff/skeletons";

// The page's order: heading, schedule, priority actions and revenue, figures,
// cars due. Keep it in step with page.tsx, or the page jumps when it loads.
export default function Loading() {
  return (
    <div>
      <div className="mb-6">
        <BlockSkeleton className="h-8 max-w-72" />
        <BlockSkeleton className="mt-1.5 h-5 max-w-96" />
      </div>
      <BlockSkeleton className="mb-5 h-108 md:h-80" />
      <div className="mb-5 grid grid-cols-1 gap-4 md:grid-cols-2">
        <BlockSkeleton className="h-84 md:h-96" />
        <BlockSkeleton className="h-84 md:h-96" />
      </div>
      <div className="mb-5 grid grid-cols-1 gap-px min-[400px]:grid-cols-2 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <BlockSkeleton key={i} className="h-30" />
        ))}
      </div>
      <TableSkeleton rows={6} cols={6} />
    </div>
  );
}
