"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

/** The customer's link, shown once after a quote is sent. */
export function CustomerLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">
        Customer&apos;s link. It isn&apos;t shown again, so copy it now if you want to send it yourself.
      </span>
      <div className="flex items-center gap-2 rounded-md border bg-muted/20 p-2">
        <input aria-label="Customer link" readOnly value={url} className="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none" />
        <Button type="button" size="sm" variant="outline" onClick={copy}>
          <Copy className="mr-1 h-3 w-3" /> {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
