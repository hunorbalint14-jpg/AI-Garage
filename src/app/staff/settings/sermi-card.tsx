"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { saveSermiStatus } from "./sermi-actions";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { trySave } from "@/lib/try-save";
import { SaveResult, SettingsCard } from "./settings-card";

export type SermiView = {
  status: "not_applied" | "applied" | "accredited" | "lapsed";
  reference: string;
  expiresAt: string;
  notes: string;
};

const STATUS_META: Record<SermiView["status"], { label: string; chip: string }> = {
  not_applied: { label: "Not applied", chip: "bg-ws-hover text-ws-text-2" },
  applied: { label: "Application in progress", chip: "bg-ws-blue-bg text-ws-blue" },
  accredited: { label: "Accredited", chip: "bg-ws-green-bg text-ws-green" },
  lapsed: { label: "Lapsed", chip: "bg-ws-red-bg text-ws-red" },
};

export function SermiCard({ sermi, canManage }: { sermi: SermiView; canManage: boolean }) {
  const [status, setStatus] = useState<SermiView["status"]>(sermi.status);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await trySave(() => saveSermiStatus(formData));
      if ("error" in result) setError(result.error);
      else {
        setSaved(true);
        
      }
    });
  }

  return (
    <SettingsCard
      title="SERMI accreditation"
      onEdit={() => setSaved(false)}
      badge={
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_META[status].chip}`}>
          {STATUS_META[status].label}
        </span>
      }
    >
      <p className="text-sm text-muted-foreground">
        Since April 2026 you need this to get security information from car makers, such as key and immobiliser coding.
        Apply through the UK&apos;s SERMI assessment body.
      </p>

      <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Status
          <NativeSelect
            name="status"
            className="text-foreground"
            value={status}
            onChange={(e) => setStatus(e.target.value as SermiView["status"])}
            disabled={!canManage || pending}
          >
            {Object.entries(STATUS_META).map(([value, meta]) => (
              <option key={value} value={value}>{meta.label}</option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Reference / certificate no.
          <Input name="reference" defaultValue={sermi.reference} className="text-foreground" disabled={!canManage || pending} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Expires
          <Input type="date" name="expiresAt" defaultValue={sermi.expiresAt} className="text-foreground" disabled={!canManage || pending} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Notes
          <Input name="notes" defaultValue={sermi.notes} className="text-foreground" disabled={!canManage || pending} />
        </label>
        {canManage && (
          <div className="sm:col-span-2">
            <Button type="submit" size="sm" variant="outline" loading={pending}>
              Save SERMI status
            </Button>
          </div>
        )}
      </form>
      <SaveResult info={saved ? "Saved." : null} error={error} />
    </SettingsCard>
  );
}
