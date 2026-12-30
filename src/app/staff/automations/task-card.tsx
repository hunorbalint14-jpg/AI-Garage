"use client";

import { useState, useTransition } from "react";
import { toggleTask, updateTaskSettings, updateSchedule, runTaskNow, updateDeferredFollowupDays, updateTyreThresholds, type TaskType, type TaskSettings } from "./actions";
import { useConfirm } from "@/components/confirm-provider";
import { formatSchedule, type Frequency } from "@/lib/cron/schedule";
import { trySave } from "@/lib/try-save";

const CHANNELS = ["email", "sms", "whatsapp"] as const;
const DAYS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 0, label: "Sun" },
];

type Task = {
  id: string;
  task_type: TaskType;
  enabled: boolean;
  settings: Record<string, unknown>;
  last_run_at: string | null;
  frequency: Frequency;
  hour: number;
  day_of_week: number | null;
  next_run_at: string | null;
};

const TASK_META: Record<TaskType, { label: string; description: string; audience: "customer" | "staff"; hasRemindDays: boolean; hasChannels: boolean; hasWindowDays: boolean; hasHoursBefore: boolean; hasFollowupDays?: boolean; hasTyreThresholds?: boolean }> = {
  mot_reminders:     { label: "MOT reminders",      description: "Remind customers before their MOT runs out. AI writes each message.",          audience: "customer", hasRemindDays: true,  hasChannels: true,  hasWindowDays: false, hasHoursBefore: false },
  service_reminders: { label: "Service reminders",  description: "Remind customers when their vehicle service is due.",                          audience: "customer", hasRemindDays: true,  hasChannels: true,  hasWindowDays: false, hasHoursBefore: false },
  tax_reminders:     { label: "Road tax reminders", description: "Alert customers when their road tax is due.",                    audience: "customer", hasRemindDays: true,  hasChannels: true,  hasWindowDays: false, hasHoursBefore: false },
  booking_confirmations: { label: "Booking confirmations", description: "The day before each booking, ask the customer to confirm or request a new time with one tap — fewer no-shows, earlier warning when plans change.", audience: "customer", hasRemindDays: false, hasChannels: true, hasWindowDays: false, hasHoursBefore: true },
  invoice_dunning:   { label: "Overdue invoice reminders", description: "Email customers an escalating reminder (with a Pay-now link) when an invoice is overdue, until it's paid.", audience: "customer", hasRemindDays: false, hasChannels: false, hasWindowDays: false, hasHoursBefore: false },
  review_requests:   { label: "Feedback and reviews", description: "After a job completes, ask the customer for a one-tap rating. 4–5★ goes straight to your Google review page; 1–3★ comes to you privately instead, with an alert. Each customer is asked once in 30 days at most.", audience: "customer", hasRemindDays: false, hasChannels: true, hasWindowDays: false, hasHoursBefore: false },
  deferred_followups: { label: "Deferred work follow-ups", description: "After a customer declines or defers advised work, send a friendly nudge naming the exact items with a one-tap booking link. Only customers who agreed to marketing messages get it, and each gets one message a week at most, counting all reminders.", audience: "customer", hasRemindDays: false, hasChannels: true, hasWindowDays: false, hasHoursBefore: false, hasFollowupDays: true },
  tyre_care:         { label: "Tyre-care recommendations", description: "Each night, work out which customers' tyres are genuinely due a rotation or alignment — from mileage, tread readings, MOT advisories and recent work — and add them to the Tyre care review queue with the evidence. Nothing is ever sent without staff approval.", audience: "staff", hasRemindDays: false, hasChannels: false, hasWindowDays: false, hasHoursBefore: false, hasTyreThresholds: true },
  weekly_digest:     { label: "Weekly staff digest","description": "Email the garage's owners and admins a summary of late and upcoming MOTs and services. One email covers every branch that runs at the same time.",            audience: "staff",    hasRemindDays: false, hasChannels: false, hasWindowDays: true,  hasHoursBefore: false },
};

export function TaskCard({
  task,
  canEdit,
  canConfigure,
  needsPro = false,
  followupDays,
  tyreThresholds,
}: {
  task: Task;
  canEdit: boolean;
  /** Times and channels are a Pro feature; the on/off switch isn't. */
  canConfigure: boolean;
  /** Doesn't run on this garage's plan. Its on/off choice is kept for an upgrade. */
  needsPro?: boolean;
  followupDays?: number[] | null;
  tyreThresholds?: { rotationMiles: number; balanceMiles: number } | null;
}) {
  const meta = TASK_META[task.task_type];
  const [enabled, setEnabled] = useState(task.enabled);
  const [offsetsText, setOffsetsText] = useState((followupDays ?? [14, 30]).join(", "));
  const [rotationMiles, setRotationMiles] = useState<number>(tyreThresholds?.rotationMiles ?? 6000);
  const [balanceMiles, setBalanceMiles] = useState<number>(tyreThresholds?.balanceMiles ?? 12000);
  const [remindDays, setRemindDays] = useState<number>((task.settings.remind_days_before as number) ?? 30);
  const [windowDays, setWindowDays] = useState<number>((task.settings.window_days as number) ?? 30);
  const [hoursBefore, setHoursBefore] = useState<number>((task.settings.hours_before as number) ?? 24);
  const [channels, setChannels] = useState<string[]>((task.settings.channels as string[]) ?? ["email", "sms"]);
  const [frequency, setFrequency] = useState<Frequency>(task.frequency);
  const [hour, setHour] = useState<number>(task.hour);
  const [dayOfWeek, setDayOfWeek] = useState<number>(task.day_of_week ?? 1);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [running, setRunning] = useState(false);
  const [ran, setRan] = useState<string | null>(null);
  const confirm = useConfirm();
  const [, startTransition] = useTransition();

  function handleToggle() {
    if (!canEdit) return;
    const next = !enabled;
    setEnabled(next);
    setError(null);
    startTransition(async () => {
      const res = await trySave(() => toggleTask(task.id, next));
      if ("error" in res) { setEnabled(!next); setError(res.error); }
    });
  }

  function toggleChannel(ch: string) {
    setChannels((prev) =>
      prev.includes(ch) ? prev.filter((c) => c !== ch) : [...prev, ch],
    );
  }

  function handleSaveSettings() {
    setError(null);
    setSaved(false);
    const settings: TaskSettings = meta.hasTyreThresholds
      ? {}
      : meta.hasRemindDays
      ? { remind_days_before: remindDays, channels }
      : meta.hasHoursBefore
        ? { hours_before: hoursBefore, channels }
        : meta.hasFollowupDays || meta.hasChannels
          ? { channels }
          : { window_days: windowDays };
    const offsets = meta.hasFollowupDays
      ? offsetsText.split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n))
      : null;
    startTransition(async () => {
      const [settingsRes, scheduleRes, offsetsRes, thresholdsRes] = await Promise.all([
        trySave(() => updateTaskSettings(task.id, settings)),
        trySave(() => updateSchedule(task.id, frequency, hour, frequency === "weekly" ? dayOfWeek : null)),
        offsets ? trySave(() => updateDeferredFollowupDays(offsets)) : Promise.resolve({ success: true as const }),
        meta.hasTyreThresholds
          ? trySave(() => updateTyreThresholds(rotationMiles, balanceMiles))
          : Promise.resolve({ success: true as const }),
      ]);
      if ("error" in settingsRes) { setError(settingsRes.error); return; }
      if ("error" in scheduleRes) { setError(scheduleRes.error); return; }
      if ("error" in offsetsRes) { setError(offsetsRes.error); return; }
      if ("error" in thresholdsRes) { setError(thresholdsRes.error); return; }
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    });
  }

  async function handleRunNow() {
    if (!canEdit || running) return;
    setError(null);
    setRan(null);
    if (meta.audience === "customer") {
      const ok = await confirm({
        title: `Send ${meta.label.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())} now?`,
        description: "Every customer of this branch who is due one gets a real message straight away.",
        confirmLabel: "Send now",
      });
      if (!ok) return;
    }
    setRunning(true);
    const res = await trySave(() => runTaskNow(task.task_type));
    if ("error" in res) setError(res.error);
    else setRan(res.message);
    setRunning(false);
  }

  const audienceBadge = meta.audience === "customer"
    ? "bg-ws-blue-bg text-ws-blue dark:bg-blue-900/30 dark:text-blue-300"
    : "bg-ws-purple-bg text-ws-purple dark:bg-purple-900/30 dark:text-purple-300";

  return (
    <div className={`rounded-lg border transition-opacity ${enabled && !needsPro ? "" : "opacity-80"}`}>
      <div className="flex items-start justify-between gap-4 p-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <span className="font-medium text-sm">{meta.label}</span>
            <span className={`text-xs px-1.5 py-0.5 rounded font-medium uppercase tracking-wide ${audienceBadge}`}>
              {meta.audience}
            </span>
            {needsPro && (
              <span className="text-xs px-1.5 py-0.5 rounded font-medium bg-ws-amber-bg text-ws-amber">Needs Pro</span>
            )}
            {!enabled && !needsPro && (
              <span className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 px-1.5 py-0.5 rounded bg-muted">
                Paused
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{meta.description}</p>
          {!needsPro && (
            <div className="mt-1.5 flex items-center gap-3 flex-wrap">
              <span className="text-xs text-muted-foreground">{formatSchedule(task.frequency, task.hour, task.day_of_week)}</span>
              {task.next_run_at && (
                <span className="text-xs text-muted-foreground">
                  Next: {new Date(task.next_run_at).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </span>
              )}
              {task.last_run_at && (
                <span className="text-xs text-muted-foreground">
                  Last run: {new Date(task.last_run_at).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {canEdit && canConfigure && (
            <button
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-label={`${expanded ? "Close" : "Configure"} ${meta.label}`}
              className="text-xs text-muted-foreground underline hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:px-2"
            >
              {expanded ? "Close" : "Configure"}
            </button>
          )}
          {!needsPro && (
            <button
              onClick={handleToggle}
              disabled={!canEdit}
              role="switch"
              aria-checked={enabled}
              aria-label={meta.label}
              className={`relative inline-flex h-5 w-9 shrink-0 after:absolute after:-inset-x-1 after:-inset-y-3 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors disabled:cursor-not-allowed ${enabled ? "bg-primary" : "bg-muted"}`}
            >
              <span className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-ws-card shadow-sm transition-transform ${enabled ? "translate-x-4" : "translate-x-0"}`} />
            </button>
          )}
        </div>
      </div>

      {ran && <p role="status" className="px-4 pb-3 text-xs text-foreground">{ran}</p>}
      {error && <p role="alert" className="px-4 pb-3 text-xs text-ws-red">{error}</p>}

      {expanded && (
        <div className="border-t px-4 py-3 flex flex-col gap-3 bg-muted/20">
          <div className="flex items-center gap-3 flex-wrap">
            <label className="text-xs text-muted-foreground w-36">Schedule</label>
            <select
              aria-label="How often"
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as Frequency)}
              disabled={!canEdit}
              className="rounded border bg-background px-2 py-1 text-sm disabled:opacity-50"
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
            {frequency === "weekly" && (
              <select
                aria-label="Day of the week"
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(Number(e.target.value))}
                disabled={!canEdit}
                className="rounded border bg-background px-2 py-1 text-sm disabled:opacity-50"
              >
                {DAYS.map((d) => (
                  <option key={d.value} value={d.value}>{d.label}</option>
                ))}
              </select>
            )}
            <span className="text-xs text-muted-foreground">at</span>
            <select
              aria-label="Time"
              value={hour}
              onChange={(e) => setHour(Number(e.target.value))}
              disabled={!canEdit}
              className="rounded border bg-background px-2 py-1 text-sm disabled:opacity-50"
            >
              {Array.from({ length: 24 }, (_, i) => (
                <option key={i} value={i}>{String(i).padStart(2, "0")}:00</option>
              ))}
            </select>
          </div>
          {meta.hasRemindDays && (
            <div className="flex items-center gap-3">
              <label className="text-xs text-muted-foreground w-36">Remind days before</label>
              <input
                aria-label="Remind days before"
                type="number"
                min={1}
                max={90}
                value={remindDays}
                onChange={(e) => setRemindDays(Number(e.target.value))}
                disabled={!canEdit}
                className="w-20 rounded border bg-background px-2 py-1 text-sm disabled:opacity-50"
              />
              <span className="text-xs text-muted-foreground">days</span>
            </div>
          )}
          {meta.hasHoursBefore && (
            <div className="flex items-center gap-3">
              <label className="text-xs text-muted-foreground w-36">Send hours before</label>
              <input
                aria-label="Send hours before"
                type="number"
                min={2}
                max={72}
                value={hoursBefore}
                onChange={(e) => setHoursBefore(Number(e.target.value))}
                disabled={!canEdit}
                className="w-20 rounded border bg-background px-2 py-1 text-sm disabled:opacity-50"
              />
              <span className="text-xs text-muted-foreground">hours</span>
            </div>
          )}
          {meta.hasWindowDays && (
            <div className="flex items-center gap-3">
              <label className="text-xs text-muted-foreground w-36">Report window</label>
              <input
                aria-label="Report window"
                type="number"
                min={7}
                max={90}
                value={windowDays}
                onChange={(e) => setWindowDays(Number(e.target.value))}
                disabled={!canEdit}
                className="w-20 rounded border bg-background px-2 py-1 text-sm disabled:opacity-50"
              />
              <span className="text-xs text-muted-foreground">days ahead</span>
            </div>
          )}
          {meta.hasFollowupDays && (
            <div className="flex items-center gap-3">
              <label className="text-xs text-muted-foreground w-36">Follow up after</label>
              <input
                aria-label="Follow up after (days)"
                value={offsetsText}
                onChange={(e) => setOffsetsText(e.target.value)}
                disabled={!canEdit}
                placeholder="14, 30"
                className="w-28 rounded border bg-background px-2 py-1 text-sm disabled:opacity-50"
              />
              <span className="text-xs text-muted-foreground">days (up to three, for all your branches)</span>
            </div>
          )}
          {meta.hasTyreThresholds && (
            <>
              <div className="flex items-center gap-3">
                <label className="text-xs text-muted-foreground w-36">Rotate every</label>
                <input
                  aria-label="Rotate every (miles)"
                  type="number"
                  min={1000}
                  max={30000}
                  step={500}
                  value={rotationMiles}
                  onChange={(e) => setRotationMiles(Number(e.target.value))}
                  disabled={!canEdit}
                  className="w-24 rounded border bg-background px-2 py-1 text-sm disabled:opacity-50"
                />
                <span className="text-xs text-muted-foreground">miles</span>
              </div>
              <div className="flex items-center gap-3">
                <label className="text-xs text-muted-foreground w-36">Balance check every</label>
                <input
                  aria-label="Balance check every (miles)"
                  type="number"
                  min={1000}
                  max={50000}
                  step={500}
                  value={balanceMiles}
                  onChange={(e) => setBalanceMiles(Number(e.target.value))}
                  disabled={!canEdit}
                  className="w-24 rounded border bg-background px-2 py-1 text-sm disabled:opacity-50"
                />
                <span className="text-xs text-muted-foreground">miles</span>
              </div>
              <p className="text-xs text-muted-foreground">
                For all your branches. Electric and hybrid cars automatically use a shorter interval (80% and 90%).
              </p>
            </>
          )}
          {meta.hasChannels && (
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-xs text-muted-foreground w-36">Channels</span>
              <div className="flex gap-2">
                {CHANNELS.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    disabled={!canEdit}
                    aria-pressed={channels.includes(ch)}
                    onClick={() => toggleChannel(ch)}
                    className={`rounded px-2.5 py-1 text-xs font-medium border transition-colors pointer-coarse:min-h-11 disabled:opacity-50 ${channels.includes(ch) ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border"}`}
                  >
                    {ch === "sms" ? "SMS" : ch === "whatsapp" ? "WhatsApp" : "Email"}
                  </button>
                ))}
              </div>
            </div>
          )}
          {canEdit && (
            <div className="flex gap-2 pt-1">
              <button
                onClick={handleSaveSettings}
                className="rounded border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted pointer-coarse:min-h-11"
              >
                {saved ? "Saved" : "Save settings"}
              </button>
              <button
                onClick={handleRunNow}
                disabled={running || !enabled}
                className="rounded border px-3 py-1.5 text-xs font-medium text-muted-foreground pointer-coarse:min-h-11 hover:text-foreground disabled:opacity-50"
              >
                {running ? "Running…" : "Run now"}
              </button>
              {!enabled && <span className="self-center text-xs text-muted-foreground">Switch it on to run it.</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
