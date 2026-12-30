"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function EmbedCode({ branch, code }: { branch: string; code: string }) {
  const [result, setResult] = useState<string | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setResult("Copied.");
    } catch {
      setResult("Couldn't copy. Select the code and copy it yourself.");
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{branch}</p>
        <div className="flex items-center gap-2">
          <span role="status" className="text-xs text-muted-foreground">{result}</span>
          <Button size="sm" variant="outline" onClick={() => void copy()} aria-label={`Copy the code for ${branch}`}>
            Copy code
          </Button>
        </div>
      </div>
      <pre className="select-all rounded-md bg-muted px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap">{code}</pre>
    </>
  );
}
