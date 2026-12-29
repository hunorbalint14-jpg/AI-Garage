"use client";

import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function AuditSearch({ initialActor }: { initialActor: string }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [actor, setActor] = useState(initialActor);
  const [pending, startTransition] = useTransition();

  function search(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const params = new URLSearchParams(sp.toString());
    if (actor.trim()) params.set("actor", actor.trim());
    else params.delete("actor");
    params.delete("cursor");
    startTransition(() => router.push(`/staff/audit-log?${params.toString()}`));
  }

  return (
    <form onSubmit={search} role="search" className="flex max-w-md items-center gap-2">
      <Input
        type="search"
        value={actor}
        onChange={(e) => setActor(e.target.value)}
        aria-label="Email of the person"
        placeholder="Email of the person"
      />
      <Button type="submit" variant="outline" loading={pending}>
        Search
      </Button>
    </form>
  );
}
