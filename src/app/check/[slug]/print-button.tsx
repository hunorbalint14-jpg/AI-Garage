"use client";

import { Button } from "@/components/ui/button";

export function PrintButton() {
  return (
    <div className="dark print:hidden">
      <Button variant="outline" size="sm" className="text-white" onClick={() => window.print()}>
        Print or save as PDF
      </Button>
    </div>
  );
}
