"use client";

import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { addSpecialHours, removeSpecialHours } from "./actions";
import { Button } from "@/components/ui/button";
import { QUARTER_HOUR_OPTIONS, minutesToLabel } from "@/lib/business-hours";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";
import { ICON_BUTTON, SaveResult, SettingsCard } from "./settings-card";

export type SpecialHoursRow = {
  id: string;
  date: string; // YYYY-MM-DD
  is_closed: boolean;
  open_minute: number | null;
  close_minute: number | null;
  note: string | null;
};

const DEFAULT_OPEN = 480;
const DEFAULT_CLOSE = 1080;

function longDate(d: string): string {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function SpecialHoursSection({
  initial,
  canEdit,
}: {
  initial: SpecialHoursRow[];
  canEdit: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const confirm = useConfirm();

  // Add-form state.
  const [date, setDate] = useState("");
  const [closed, setClosed] = useState(true);
  const [openMin, setOpenMin] = useState(DEFAULT_OPEN);
  const [closeMin, setCloseMin] = useState(DEFAULT_CLOSE);
  const [note, setNote] = useState("");

  const todayKey = new Date().toLocaleDateString("en-CA");

  function handleAdd(formData: FormData) {
    setError(null);
    setInfo(null);
    if (!date) {
      setError("Pick a date.");
      return;
    }
    if (!closed && openMin >= closeMin) {
      setError("Opening time must be before closing time.");
      return;
    }
    formData.set("date", date);
    formData.set("isClosed", closed ? "1" : "");
    formData.set("openMinute", String(openMin));
    formData.set("closeMinute", String(closeMin));
    formData.set("note", note);
    startTransition(async () => {
      const result = await trySave(() => addSpecialHours(formData));
      if ("error" in result) setError(result.error);
      else {
        setDate("");
        setClosed(true);
        setNote("");
        setInfo("Added.");
      }
    });
  }

  async function handleRemove(r: SpecialHoursRow) {
    const ok = await confirm({
      title: `Remove the special hours on ${longDate(r.date)}?`,
      description: "Customers will be able to book your usual hours that day.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    setInfo(null);
    const fd = new FormData();
    fd.set("id", r.id);
    startTransition(async () => {
      const result = await trySave(() => removeSpecialHours(fd));
      if ("error" in result) setError(result.error);
      else setInfo("Removed.");
    });
  }

  return (
    <SettingsCard title="Special &amp; holiday hours" onEdit={() => setInfo(null)}>
      <p className="text-sm text-muted-foreground">
        Close for a bank holiday, or open at different times for one day. These replace your usual hours on that date.
      </p>

      {initial.length > 0 ? (
        <ul className="flex flex-col divide-y rounded-md border">
          {initial.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <div>
                <span className="font-medium">{longDate(r.date)}</span>
                <span className="ml-2 text-muted-foreground">
                  {r.is_closed
                    ? "Closed"
                    : r.open_minute != null && r.close_minute != null
                      ? `${minutesToLabel(r.open_minute)}–${minutesToLabel(r.close_minute)}`
                      : "Closed"}
                  {r.note ? ` · ${r.note}` : ""}
                </span>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => void handleRemove(r)}
                  disabled={pending}
                  aria-label={`Remove ${longDate(r.date)}`}
                  className={ICON_BUTTON}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">No special hours set.</p>
      )}

      {canEdit && (
        <form onSubmit={(e) => { e.preventDefault(); handleAdd(new FormData(e.currentTarget)); }} className="flex flex-col gap-3 rounded-md border border-dashed p-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="special-date" className="text-xs">Date</Label>
              <Input
                id="special-date"
                type="date"
                value={date}
                min={todayKey}
                onChange={(e) => setDate(e.target.value)}
                className="w-40"
              />
            </div>
            <label className="flex items-center gap-2 py-2 text-sm">
              <input
                type="checkbox"
                checked={closed}
                onChange={(e) => setClosed(e.target.checked)}
                className="h-4 w-4 rounded border-input"
              />
              Closed all day
            </label>
            {!closed && (
              <div className="flex items-center gap-2 text-sm">
                <TimeSelect label="Opens" value={openMin} onChange={setOpenMin} />
                <span className="text-muted-foreground">to</span>
                <TimeSelect label="Closes" value={closeMin} onChange={setCloseMin} />
              </div>
            )}
          </div>
          <Input
            aria-label="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note (optional), such as Christmas Day"
            maxLength={120}
          />
          <div>
            <Button type="submit" loading={pending} variant="outline">
              Add special hours
            </Button>
          </div>
        </form>
      )}

      <SaveResult info={info} error={error} />
    </SettingsCard>
  );
}

function TimeSelect({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <NativeSelect
      aria-label={label}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
    >
      {QUARTER_HOUR_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </NativeSelect>
  );
}
