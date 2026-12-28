"use client";

import { useState, useTransition, useEffect, useRef } from "react";
import Link from "next/link";
import { dueLabel } from "@/lib/dashboard";
import { AiAssistMenu } from "@/components/staff/ai-assist-menu";
import { draftReminderPreview, sendReminderDraft } from "./actions";

export type QueueVehicle = {
  vehicleId: string;
  customerId: string;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  registration: string;
  make: string | null;
  model: string | null;
  year: number | null;
  motExpiry: string | null;
  serviceDue: string | null;
  motDays: number | null;
  svcDays: number | null;
  primaryReminderType: "mot" | "service";
  lastReminderAt: string | null;
  /** The next time the car is in, for any work. */
  bookedAt: string | null;
  /** It's booked in for everything that's due. */
  allBooked: boolean;
};

export type SentReminder = {
  key: string;
  subject: string;
  type: string;
  sentAt: string;
  customerName: string | null;
  customerId: string | null;
  registration: string | null;
  email: "sent" | "failed" | null;
  sms: "sent" | "failed" | null;
  whatsapp: "sent" | "failed" | null;
  emailText: string | null;
  smsText: string | null;
  whatsappText: string | null;
};

type DraftState =
  | { type: "compose" }
  | { type: "sending" }
  | { type: "sent"; channels: string[] };

type Tone = "friendly" | "direct" | "warm";

const TONES: { id: Tone; label: string }[] = [
  { id: "friendly", label: "FRIENDLY" },
  { id: "direct", label: "DIRECT" },
  { id: "warm", label: "WARM" },
];

function Plate({ reg }: { reg: string }) {
  return (
    <span
      style={{
        fontFamily: "var(--font-geist-mono, monospace)",
        fontWeight: 700,
        letterSpacing: "0.04em",
        background: "#f4d35e",
        color: "var(--background)",
        padding: "2px 7px",
        borderRadius: 3,
        fontSize: 12,
        border: "1px solid #c9a435",
        whiteSpace: "nowrap",
        display: "inline-block",
      }}
    >
      {reg}
    </span>
  );
}

// Mirrors the subject built server-side in sendReminderDraft — deterministic, no AI.
function reminderSubject(v: QueueVehicle): string {
  const label = v.primaryReminderType === "mot" ? "MOT" : "SERVICE";
  const dueDate = v.primaryReminderType === "mot" ? v.motExpiry : v.serviceDue;
  const formattedDate = dueDate
    ? new Date(dueDate).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : "soon";
  return `${label} reminder — ${v.registration} due ${formattedDate}`;
}

function dueDaysColor(days: number | null): string {
  if (days === null) return "var(--muted-foreground)";
  if (days < 0) return "#ff5b5b";
  if (days <= 14) return "var(--color-ws-amber)";
  return "var(--muted-foreground)";
}

function ChannelDot({ status }: { status: "sent" | "failed" | null }) {
  if (!status) return null;
  return (
    <span
      style={{
        display: "inline-block",
        width: 6,
        height: 6,
        borderRadius: 99,
        background: status === "sent" ? "#5fdd9d" : "#ff5b5b",
      }}
    />
  );
}

export function ReminderComposer({
  queue,
  history,
  brandColor = "#6366f1",
  canAutomate,
}: {
  queue: QueueVehicle[];
  history: SentReminder[];
  brandColor?: string;
  canAutomate: boolean;
}) {
  const accent = brandColor;
  const accentBg = `${brandColor}18`;
  const [mode, setMode] = useState<"queue" | "history">("queue");
  const [selectedHistory, setSelectedHistory] = useState<SentReminder | null>(null);
  const [selected, setSelected] = useState<QueueVehicle | null>(null);
  const [tone, setTone] = useState<Tone>("friendly");
  const [draft, setDraft] = useState<DraftState>({ type: "compose" });
  const [actionError, setActionError] = useState<string | null>(null);
  const [editEmail, setEditEmail] = useState("");
  const [editSms, setEditSms] = useState("");
  const [channels, setChannels] = useState<{ email: boolean; sms: boolean; whatsapp: boolean }>({
    email: true,
    sms: true,
    whatsapp: false,
  });
  const [sentVehicleIds, setSentVehicleIds] = useState<Set<string>>(new Set());
  const [draftPending, startDraft] = useTransition();
  const [sendPending, startSend] = useTransition();

  const composerRef = useRef<HTMLElement>(null);
  // Guards the async draft callback: a reply for vehicle A must not fill the
  // fields after the user has moved on to vehicle B.
  const selectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    // Only on mobile (single-column stack)
    if (window.matchMedia("(min-width: 768px)").matches) return;
    if (selected || selectedHistory) {
      composerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [selected, selectedHistory]);

  function selectVehicle(v: QueueVehicle) {
    setSelected(v);
    selectedIdRef.current = v.vehicleId;
    setTone("friendly");
    // Compose-first: empty editable fields straight away. No AI call — the
    // assist menu is strictly opt-in, so opening a record never spends tokens.
    setEditEmail("");
    setEditSms("");
    setActionError(null);
    setDraft({ type: "compose" });
    setChannels({
      email: !!v.customerEmail,
      sms: !!v.customerPhone,
      whatsapp: false,
    });
  }

  function triggerDraft(v: QueueVehicle, t: Tone) {
    setActionError(null);
    startDraft(async () => {
      const result = await draftReminderPreview(v.vehicleId, v.primaryReminderType, t);
      if (selectedIdRef.current !== v.vehicleId) return;
      if ("error" in result) {
        setActionError(result.error);
      } else {
        // "Draft reminder for me" fills both channels, overwriting what's there.
        setEditEmail(result.email);
        setEditSms(result.sms);
      }
    });
  }

  function handleSend() {
    if (!selected || draft.type !== "compose") return;
    setActionError(null);
    setDraft({ type: "sending" });
    const emailToSend = channels.email ? editEmail : null;
    const smsToSend = channels.sms || channels.whatsapp ? editSms : null;
    startSend(async () => {
      const result = await sendReminderDraft(
        selected.vehicleId,
        selected.primaryReminderType,
        emailToSend,
        smsToSend,
        channels,
      );
      if ("error" in result) {
        setDraft({ type: "compose" });
        setActionError(result.error);
      } else {
        setDraft({ type: "sent", channels: result.channels });
        setSentVehicleIds((prev) => new Set([...prev, selected.vehicleId]));
      }
    });
  }

  function handleSkip() {
    if (!selected) return;
    const remaining = queue.filter(
      (v) => !sentVehicleIds.has(v.vehicleId) && v.vehicleId !== selected.vehicleId,
    );
    if (remaining.length > 0) {
      selectVehicle(remaining[0]);
    } else {
      setSelected(null);
      setActionError(null);
      setDraft({ type: "compose" });
    }
  }

  function handleNextAfterSent() {
    const remaining = queue.filter((v) => !sentVehicleIds.has(v.vehicleId));
    if (remaining.length > 0) {
      selectVehicle(remaining[0]);
    } else {
      setSelected(null);
      setActionError(null);
      setDraft({ type: "compose" });
    }
  }

  const pendingQueue = queue.filter((v) => !sentVehicleIds.has(v.vehicleId));
  const draftIndex = selected
    ? pendingQueue.findIndex((v) => v.vehicleId === selected.vehicleId) + 1
    : 0;
  const isDrafting = draftPending;
  const isSending = draft.type === "sending" || sendPending;

  const mono = "var(--font-geist-mono, monospace)";
  const sans = "var(--font-geist-sans, system-ui, sans-serif)";

  return (
    <div
      className="-mx-6 -mb-6 lg:-mx-8 lg:-mb-8 grid grid-cols-1 md:grid-cols-[200px_1fr_220px] lg:grid-cols-[260px_1fr_280px] xl:grid-cols-[280px_1fr_320px]"
      style={{
        minHeight: 680,
        borderTop: "1px solid var(--border)",
        fontFamily: sans,
        color: "var(--foreground)",
      }}
    >
      {/* ── LEFT: Queue ── */}
      <aside
        style={{
          background: "var(--card)",
          borderRight: "1px solid var(--border)",
          display: "flex",
          flexDirection: "column",
          overflowY: "auto",
          maxHeight: "calc(100vh - 64px)",
        }}
      >
        {/* Mode tabs */}
        <div style={{ display: "flex", borderBottom: "1px solid var(--border)" }}>
          {(["queue", "history"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => { setMode(m); setSelectedHistory(null); }}
              style={{
                flex: 1,
                padding: "10px 0",
                fontFamily: mono,
                fontSize: 12,
                letterSpacing: "0.04em",
                textTransform: "uppercase" as const,
                background: mode === m ? accentBg : "transparent",
                color: mode === m ? "var(--foreground)" : "var(--muted-foreground)",
                borderBottom: `2px solid ${mode === m ? accent : "transparent"}`,
                borderTop: "none",
                borderLeft: "none",
                borderRight: "none",
                cursor: "pointer",
                outline: "none",
              }}
            >
              {m === "queue" ? `Queue (${pendingQueue.length})` : `History (${history.length})`}
            </button>
          ))}
        </div>

        {mode === "queue" && (
          <>
            {/* Queue header */}
            <div style={{ padding: "16px 16px 10px", borderBottom: "1px solid var(--border)" }}>
              <div
                style={{
                  fontFamily: mono,
                  fontSize: 12,
                  color: "var(--muted-foreground)",
                  letterSpacing: "0.04em",
                  marginBottom: 4,
                }}
              >
                {pendingQueue.length} to send
              </div>
              <div style={{ fontSize: 14, fontWeight: 600, color: "var(--foreground)" }}>
                Ready to send
              </div>
              <div style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", marginTop: 2 }}>
                MOT &amp; service reminders
              </div>
              {canAutomate && (
                <Link href="/staff/automations" className="mt-1 inline-block text-xs underline">
                  Change automatic reminders
                </Link>
              )}
            </div>

            {/* Pending vehicles */}
            {pendingQueue.length === 0 ? (
              <div
                style={{
                  padding: "20px 16px",
                  fontFamily: mono,
                  fontSize: 12,
                  color: "var(--muted-foreground)",
                  textAlign: "center",
                }}
              >
                Nothing left to send
              </div>
            ) : (
              pendingQueue.map((v) => {
                const isActive = selected?.vehicleId === v.vehicleId;
                const primaryDays =
                  v.primaryReminderType === "mot" ? v.motDays : v.svcDays;
                const label = v.primaryReminderType === "mot" ? "MOT" : "Service";
                const dayLabel = dueLabel(primaryDays);
                const dayColor = dueDaysColor(primaryDays);
                const lastSentDays = v.lastReminderAt
                  ? Math.floor(
                      // eslint-disable-next-line react-hooks/purity -- relative "days ago" label; render-fresh time not needed
                      (Date.now() - new Date(v.lastReminderAt).getTime()) / (1000 * 60 * 60 * 24),
                    )
                  : null;

                return (
                  <button
                    key={v.vehicleId}
                    type="button"
                    onClick={() => selectVehicle(v)}
                    style={{
                      width: "100%",
                      padding: "12px 16px",
                      borderBottom: "1px solid var(--border)",
                      borderLeft: `3px solid ${isActive ? accent : "transparent"}`,
                      background: isActive ? accentBg : "transparent",
                      textAlign: "left",
                      cursor: "pointer",
                      display: "grid",
                      gridTemplateColumns: "1fr auto",
                      gap: 8,
                      alignItems: "start",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 600,
                          color: isActive ? "var(--foreground)" : "var(--foreground)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {v.customerName ?? "Unknown"}
                      </div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          marginTop: 5,
                          flexWrap: "wrap",
                        }}
                      >
                        <Plate reg={v.registration} />
                        <span style={{ fontFamily: mono, fontSize: 12, color: dayColor }}>
                          {label} due {dayLabel}
                        </span>
                      </div>
                      {v.bookedAt && (
                        <div
                          style={{
                            fontSize: 12,
                            color: v.allBooked ? "var(--color-ws-green)" : "var(--color-ws-amber)",
                            marginTop: 4,
                          }}
                        >
                          {v.allBooked ? "Booked" : "Coming in for other work"}{" "}
                          {new Date(v.bookedAt).toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short" })}
                        </div>
                      )}
                      {lastSentDays !== null && (
                        <div
                          style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", marginTop: 4 }}
                        >
                          Last sent {dueLabel(-lastSentDays)}
                        </div>
                      )}
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-end" }}>
                      {v.customerEmail && (
                        <span
                          style={{
                            fontFamily: mono,
                            fontSize: 12,
                            color: "var(--muted-foreground)",
                            padding: "1px 5px",
                            border: "1px solid var(--border)",
                            borderRadius: 2,
                          }}
                        >
                          Email
                        </span>
                      )}
                      {v.customerPhone && (
                        <span
                          style={{
                            fontFamily: mono,
                            fontSize: 12,
                            color: "var(--muted-foreground)",
                            padding: "1px 5px",
                            border: "1px solid var(--border)",
                            borderRadius: 2,
                          }}
                        >
                          SMS
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}

          </>
        )}

        {mode === "history" && (
          <>
            {history.length === 0 ? (
              <div style={{ padding: "20px 16px", fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", textAlign: "center" }}>
                No messages sent yet
              </div>
            ) : (
              history.map((h) => {
                const isActive = selectedHistory?.key === h.key;
                return (
                  <button
                    key={h.key}
                    type="button"
                    onClick={() => setSelectedHistory(h)}
                    style={{
                      width: "100%",
                      padding: "12px 16px",
                      borderBottom: "1px solid var(--border)",
                      borderLeft: `3px solid ${isActive ? accent : "transparent"}`,
                      background: isActive ? accentBg : "transparent",
                      textAlign: "left",
                      cursor: "pointer",
                      display: "grid",
                      gridTemplateColumns: "1fr auto",
                      gap: 8,
                      alignItems: "start",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, color: isActive ? "var(--foreground)" : "var(--foreground)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {h.customerName ?? "Unknown"}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
                        {h.registration && <Plate reg={h.registration} />}
                        <span style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", textTransform: "capitalize" as const }}>{h.type}</span>
                      </div>
                      <div style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", marginTop: 3 }}>
                        {h.sentAt ? new Date(h.sentAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—"}
                      </div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column" as const, gap: 3, alignItems: "flex-end" }}>
                      <ChannelDot status={h.email} />
                      <ChannelDot status={h.sms} />
                      <ChannelDot status={h.whatsapp} />
                    </div>
                  </button>
                );
              })
            )}
          </>
        )}
      </aside>

      {/* ── MIDDLE: Composer ── */}
      <section
        ref={composerRef}
        style={{
          background: "var(--background)",
          display: "flex",
          flexDirection: "column",
          overflowY: "auto",
          maxHeight: "calc(100vh - 64px)",
          scrollMarginTop: 8,
        }}
      >
        {mode === "history" && !selectedHistory && (
          <div
            style={{
              flex: 1,
              display: "grid",
              placeItems: "center",
              color: "var(--muted-foreground)",
              fontFamily: mono,
              fontSize: 12,
              letterSpacing: "0.04em",
            }}
          >
            Choose a message on the left
          </div>
        )}
        {mode === "history" && selectedHistory && (
          <div style={{ padding: "24px 32px", flex: 1 }}>
            <div style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", letterSpacing: "0.04em", marginBottom: 4 }}>
              Sent message
            </div>
            <h2 style={{ fontSize: 22, fontWeight: 600, margin: "8px 0 4px", color: "var(--foreground)" }}>
              {selectedHistory.customerName ?? "Customer"}
            </h2>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 24, fontSize: 12, alignItems: "center" }}>
              {selectedHistory.registration && <Plate reg={selectedHistory.registration} />}
              <span style={{ color: "var(--muted-foreground)", fontFamily: mono }}>·</span>
              <span style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", textTransform: "capitalize" as const }}>{selectedHistory.type}</span>
              <span style={{ color: "var(--muted-foreground)", fontFamily: mono }}>·</span>
              <span style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)" }}>
                {selectedHistory.sentAt ? new Date(selectedHistory.sentAt).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"}
              </span>
            </div>

            <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
              {[
                { label: "Email", status: selectedHistory.email },
                { label: "SMS", status: selectedHistory.sms },
                { label: "WhatsApp", status: selectedHistory.whatsapp },
              ].filter(c => c.status !== null).map(c => (
                <span key={c.label} style={{
                  fontFamily: mono,
                  fontSize: 12,
                  padding: "3px 8px",
                  borderRadius: 2,
                  background: c.status === "sent" ? "#13301f" : "#3a1a1a",
                  color: c.status === "sent" ? "#5fdd9d" : "#ff5b5b",
                  border: `1px solid ${c.status === "sent" ? "#2a5a3a" : "#5a2424"}`,
                  letterSpacing: "0.04em",
                }}>
                  {c.label} {c.status === "sent" ? "✓" : "✗"}
                </span>
              ))}
            </div>

            {selectedHistory.emailText && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", letterSpacing: "0.04em", textTransform: "uppercase" as const, marginBottom: 8 }}>Email</div>
                <div style={{ fontFamily: sans, fontSize: 14, lineHeight: 1.6, color: "var(--muted-foreground)", background: "var(--card)", border: "1px solid var(--border)", borderRadius: 4, padding: "12px 14px", whiteSpace: "pre-wrap" as const }}>
                  {selectedHistory.emailText}
                </div>
              </div>
            )}

            {selectedHistory.smsText && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", letterSpacing: "0.04em", textTransform: "uppercase" as const, marginBottom: 8 }}>
                  SMS{selectedHistory.whatsappText ? " / WhatsApp" : ""}
                </div>
                <div style={{ fontFamily: sans, fontSize: 14, lineHeight: 1.6, color: "var(--muted-foreground)", background: "var(--card)", border: "1px solid var(--border)", borderRadius: 4, padding: "12px 14px", whiteSpace: "pre-wrap" as const }}>
                  {selectedHistory.smsText}
                </div>
              </div>
            )}

            {!selectedHistory.emailText && !selectedHistory.smsText && (
              <div style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)" }}>The words of this message were not saved</div>
            )}
          </div>
        )}
        {mode === "queue" && !selected ? (
          <div
            style={{
              flex: 1,
              display: "grid",
              placeItems: "center",
              color: "var(--muted-foreground)",
              fontFamily: mono,
              fontSize: 12,
              letterSpacing: "0.04em",
            }}
          >
            Choose a car on the left
          </div>
        ) : mode === "queue" && selected ? (
          <div style={{ padding: "24px 32px", flex: 1 }}>
            {/* Draft header */}
            <div style={{ marginBottom: 4 }}>
              <span style={{ fontFamily: mono, fontSize: 12, color: "var(--foreground)", letterSpacing: "0.04em" }}>
                Message {draftIndex} of {pendingQueue.length}
              </span>
              {" "}
              <span style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)" }}>
                {draft.type === "sent" ? "Sent" : "Not sent yet"}
              </span>
            </div>
            <h2 style={{ fontSize: 22, fontWeight: 600, margin: "8px 0 4px", color: "var(--foreground)" }}>
              To {selected.customerName ?? "Customer"}
            </h2>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 24, fontSize: 12 }}>
              <Plate reg={selected.registration} />
              <span style={{ color: "var(--muted-foreground)", fontFamily: mono }}>·</span>
              <span style={{ fontFamily: mono, fontSize: 12, color: "var(--foreground)" }}>
                {selected.primaryReminderType === "mot" ? "MOT" : "Service"} due{" "}
                {dueLabel(
                  selected.primaryReminderType === "mot" ? selected.motDays : selected.svcDays,
                )}
              </span>
              <span style={{ color: "var(--muted-foreground)", fontFamily: mono }}>·</span>
              <span style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)" }}>
                {[selected.customerEmail && "Email", selected.customerPhone && "SMS"]
                  .filter(Boolean)
                  .join(" + ")}
              </span>
            </div>

            {/* Compose area — always editable; AI only via the opt-in assist menus */}
            {(draft.type === "compose" || draft.type === "sending") && (
              <>
                <div
                  style={{
                    fontFamily: mono,
                    fontSize: 12,
                    color: "var(--muted-foreground)",
                    letterSpacing: "0.04em",
                    marginBottom: 10,
                  }}
                >
                  Write your own, or let AI help
                </div>

                {/* Tone chips — only parameterise "Draft reminder for me" */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    flexWrap: "wrap",
                    marginBottom: 14,
                  }}
                >
                  <span
                    style={{
                      fontFamily: mono,
                      fontSize: 12,
                      color: "var(--muted-foreground)",
                      letterSpacing: "0.04em",
                    }}
                  >
                    TONE
                  </span>
                  {TONES.map((t) => {
                    const isActive = tone === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTone(t.id)}
                        disabled={isDrafting || isSending}
                        style={{
                          fontFamily: mono,
                          fontSize: 12,
                          padding: "3px 8px",
                          borderRadius: 2,
                          border: `1px solid ${isActive ? accent : "var(--border)"}`,
                          background: isActive ? accentBg : "transparent",
                          color: isActive ? "var(--foreground)" : "var(--muted-foreground)",
                          letterSpacing: "0.04em",
                          cursor: "pointer",
                          opacity: isDrafting || isSending ? 0.5 : 1,
                        }}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                  <span style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)" }}>
                    · used by “Draft reminder for me”
                  </span>
                </div>

                {/* Drafting indicator — fields refill when Claude replies */}
                {isDrafting && (
                  <div
                    style={{
                      fontFamily: mono,
                      fontSize: 12,
                      color: "var(--foreground)",
                      letterSpacing: "0.04em",
                      marginBottom: 12,
                    }}
                  >
                    AI is writing a draft for both boxes…
                  </div>
                )}

                {/* Error (draft or send) */}
                {actionError && (
                  <div
                    style={{
                      padding: "12px 16px",
                      background: "#3a1a1a",
                      border: "1px solid #5a2424",
                      borderRadius: 4,
                      fontFamily: mono,
                      fontSize: 12,
                      color: "#ff5b5b",
                      marginBottom: 16,
                    }}
                  >
                    {actionError}
                  </div>
                )}

                {/* Channel tabs */}
                <div style={{ display: "flex", gap: 1, marginBottom: 12 }}>
                  {[
                    { key: "email" as const, label: "Email", avail: !!selected.customerEmail },
                    { key: "sms" as const, label: "SMS", avail: !!selected.customerPhone },
                    { key: "whatsapp" as const, label: "WhatsApp", avail: !!selected.customerPhone },
                  ]
                    .filter((c) => c.avail)
                    .map((c) => (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() =>
                          setChannels((prev) => ({ ...prev, [c.key]: !prev[c.key] }))
                        }
                        disabled={isSending}
                        style={{
                          fontFamily: mono,
                          fontSize: 12,
                          padding: "4px 10px",
                          borderRadius: 2,
                          border: `1px solid ${channels[c.key] ? accent : "var(--border)"}`,
                          background: channels[c.key] ? accentBg : "transparent",
                          color: channels[c.key] ? "var(--foreground)" : "var(--muted-foreground)",
                          cursor: "pointer",
                        }}
                      >
                        {c.label} {channels[c.key] ? "✓" : "—"}
                      </button>
                    ))}
                </div>

                {/* Email text */}
                {selected.customerEmail && channels.email && (
                  <div style={{ marginBottom: 12 }}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 4,
                      }}
                    >
                      <span
                        style={{
                          fontFamily: mono,
                          fontSize: 12,
                          color: "var(--muted-foreground)",
                          letterSpacing: "0.04em",
                          textTransform: "uppercase",
                        }}
                      >
                        Email
                      </span>
                      <AiAssistMenu
                        channel="email"
                        getText={() => editEmail}
                        onText={setEditEmail}
                        onDraft={() => triggerDraft(selected, tone)}
                        draftLabel="Draft reminder for me"
                        disabled={isDrafting || isSending}
                        className="items-end"
                      />
                    </div>
                    <div
                      style={{
                        fontFamily: mono,
                        fontSize: 12,
                        color: "var(--muted-foreground)",
                        marginBottom: 6,
                      }}
                    >
                      Subject · <span style={{ color: "var(--foreground)" }}>{reminderSubject(selected)}</span>
                    </div>
                    <textarea
                      value={editEmail}
                      onChange={(e) => setEditEmail(e.target.value)}
                      disabled={isDrafting || isSending}
                      rows={6}
                      placeholder="Write your email here — or use AI assist to draft it for you"
                      style={{
                        width: "100%",
                        fontFamily: sans,
                        fontSize: 14,
                        lineHeight: 1.6,
                        color: "var(--foreground)",
                        background: "var(--card)",
                        border: "1px solid var(--border)",
                        borderRadius: 4,
                        padding: "12px 14px",
                        resize: "vertical",
                        outline: "none",
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                )}

                {/* SMS text */}
                {selected.customerPhone && (channels.sms || channels.whatsapp) && (
                  <div style={{ marginBottom: 16 }}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 4,
                      }}
                    >
                      <span
                        style={{
                          fontFamily: mono,
                          fontSize: 12,
                          color: "var(--muted-foreground)",
                          letterSpacing: "0.04em",
                          textTransform: "uppercase",
                        }}
                      >
                        SMS{channels.whatsapp ? " / WhatsApp" : ""}
                      </span>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)" }}>
                          {editSms.length} chars
                          {editSms.length > 160 && (
                            <span style={{ color: "var(--foreground)" }}> · {Math.ceil(editSms.length / 160)} segments</span>
                          )}
                        </span>
                        <AiAssistMenu
                          channel="sms"
                          getText={() => editSms}
                          onText={setEditSms}
                          onDraft={() => triggerDraft(selected, tone)}
                          draftLabel="Draft reminder for me"
                          disabled={isDrafting || isSending}
                          className="items-end"
                        />
                      </div>
                    </div>
                    <textarea
                      value={editSms}
                      onChange={(e) => setEditSms(e.target.value)}
                      disabled={isDrafting || isSending}
                      rows={3}
                      placeholder="Write your SMS here — keep it short, the booking link is added automatically"
                      style={{
                        width: "100%",
                        fontFamily: sans,
                        fontSize: 14,
                        lineHeight: 1.6,
                        color: "var(--foreground)",
                        background: "var(--card)",
                        border: "1px solid var(--border)",
                        borderRadius: 4,
                        padding: "10px 14px",
                        resize: "vertical",
                        outline: "none",
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                )}

                {/* Send / skip */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <span style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)" }}>
                    {[
                      channels.email && selected.customerEmail && "email",
                      channels.sms && selected.customerPhone && "SMS",
                      channels.whatsapp && selected.customerPhone && "WhatsApp",
                    ]
                      .filter(Boolean)
                      .join(" + ") || "no channel selected"}
                  </span>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      onClick={handleSkip}
                      disabled={isSending}
                      style={{
                        fontFamily: mono,
                        fontSize: 12,
                        padding: "7px 14px",
                        borderRadius: 2,
                        border: "1px solid var(--border)",
                        background: "transparent",
                        color: "var(--muted-foreground)",
                        cursor: "pointer",
                        opacity: isSending ? 0.5 : 1,
                      }}
                    >
                      Skip
                    </button>
                    <button
                      type="button"
                      onClick={handleSend}
                      disabled={
                        isSending ||
                        isDrafting ||
                        // At least one enabled channel must have text — hand-written is fine.
                        !(
                          (channels.email && !!selected.customerEmail && editEmail.trim().length > 0) ||
                          ((channels.sms || channels.whatsapp) &&
                            !!selected.customerPhone &&
                            editSms.trim().length > 0)
                        )
                      }
                      style={{
                        fontFamily: mono,
                        fontSize: 12,
                        fontWeight: 600,
                        padding: "7px 18px",
                        borderRadius: 2,
                        border: "1px solid #c9a435",
                        background: "#f4d35e",
                        color: "var(--background)",
                        cursor: "pointer",
                        opacity: isSending ? 0.6 : 1,
                      }}
                    >
                      {isSending ? "Sending…" : "Send now →"}
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Sent confirmation */}
            {draft.type === "sent" && (
              <div
                style={{
                  padding: "20px 22px",
                  background: "#13301f",
                  border: "1px solid #2a5a3a",
                  borderRadius: 6,
                }}
              >
                <div
                  style={{
                    fontFamily: mono,
                    fontSize: 12,
                    color: "#5fdd9d",
                    letterSpacing: "0.04em",
                    textTransform: "uppercase",
                    marginBottom: 6,
                  }}
                >
                  Sent ✓
                </div>
                <div style={{ fontSize: 14, color: "var(--foreground)" }}>
                  Reminder sent via{" "}
                  {draft.channels.length > 0 ? draft.channels.join(" + ") : "selected channels"}.
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
                  <button
                    type="button"
                    onClick={handleNextAfterSent}
                    style={{
                      fontFamily: mono,
                      fontSize: 12,
                      fontWeight: 600,
                      padding: "7px 18px",
                      borderRadius: 2,
                      border: "1px solid #c9a435",
                      background: "#f4d35e",
                      color: "var(--background)",
                      cursor: "pointer",
                    }}
                  >
                    Next →
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </section>

      {/* ── RIGHT: Customer context ── */}
      <aside
        style={{
          background: "var(--card)",
          borderLeft: "1px solid var(--border)",
          padding: "20px 18px",
          overflowY: "auto",
          maxHeight: "calc(100vh - 64px)",
        }}
      >
        {mode === "history" && selectedHistory ? (
          <>
            <div style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", letterSpacing: "0.04em", marginBottom: 6 }}>
              Sent reminder
            </div>
            <div style={{ fontSize: 16, fontWeight: 600, color: "var(--foreground)", marginBottom: 2 }}>
              {selectedHistory.customerName ?? "Unknown"}
            </div>
            {selectedHistory.registration && (
              <div style={{ marginTop: 8 }}>
                <Plate reg={selectedHistory.registration} />
              </div>
            )}
            <div style={{ marginTop: 12, fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)" }}>
              <div>Type · <span style={{ color: "var(--foreground)", textTransform: "capitalize" as const }}>{selectedHistory.type}</span></div>
              <div style={{ marginTop: 4 }}>Sent · <span style={{ color: "var(--foreground)" }}>{selectedHistory.sentAt ? new Date(selectedHistory.sentAt).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"}</span></div>
            </div>
            {selectedHistory.customerId && (
              <Link
                href={`/staff/customers/${selectedHistory.customerId}`}
                style={{ display: "inline-block", marginTop: 16, fontFamily: mono, fontSize: 12, color: "var(--foreground)", textDecoration: "none", padding: "3px 8px", border: "1px solid var(--border)", borderRadius: 2, background: accentBg }}
              >
                View customer →
              </Link>
            )}
          </>
        ) : !selected ? (
          <div
            style={{
              fontFamily: mono,
              fontSize: 12,
              color: "var(--muted-foreground)",
              letterSpacing: "0.04em",
            }}
          >
            Choose a car
          </div>
        ) : (
          <>
            <div
              style={{
                fontFamily: mono,
                fontSize: 12,
                color: "var(--muted-foreground)",
                letterSpacing: "0.04em",
                marginBottom: 6,
              }}
            >
              Customer
            </div>
            <div style={{ fontSize: 16, fontWeight: 600, color: "var(--foreground)", marginBottom: 2 }}>
              {selected.customerName ?? "Unknown"}
            </div>
            {selected.customerPhone && (
              <div style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)" }}>
                {selected.customerPhone}
              </div>
            )}
            {selected.customerEmail && (
              <div
                style={{
                  fontFamily: mono,
                  fontSize: 12,
                  color: "var(--muted-foreground)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {selected.customerEmail}
              </div>
            )}

            <Link
              href={`/staff/customers/${selected.customerId}`}
              style={{
                display: "inline-block",
                marginTop: 10,
                fontFamily: mono,
                fontSize: 12,
                color: "var(--foreground)",
                textDecoration: "none",
                padding: "3px 8px",
                border: "1px solid #3a2c14",
                borderRadius: 2,
                background: accentBg,
              }}
            >
              View customer →
            </Link>

            {/* Vehicle */}
            <div
              style={{
                marginTop: 20,
                paddingTop: 16,
                borderTop: "1px dashed var(--border)",
              }}
            >
              <div
                style={{
                  fontFamily: mono,
                  fontSize: 12,
                  color: "var(--muted-foreground)",
                  letterSpacing: "0.04em",
                  marginBottom: 8,
                }}
              >
                VEHICLE
              </div>
              <div style={{ marginBottom: 6 }}>
                <Plate reg={selected.registration} />
              </div>
              <div style={{ fontSize: 14, color: "var(--foreground)", marginTop: 6 }}>
                {[selected.year, selected.make, selected.model].filter(Boolean).join(" ") || "—"}
              </div>

              {selected.motExpiry && (
                <div style={{ marginTop: 10 }}>
                  {[
                    {
                      label: "MOT",
                      days: selected.motDays,
                      date: selected.motExpiry,
                    },
                    {
                      label: "Service",
                      days: selected.svcDays,
                      date: selected.serviceDue,
                    },
                  ]
                    .filter((r) => r.date)
                    .map((r) => (
                      <div
                        key={r.label}
                        style={{
                          display: "grid",
                          gridTemplateColumns: "60px 1fr",
                          gap: 8,
                          padding: "8px 0",
                          borderTop: "1px dashed var(--border)",
                          alignItems: "center",
                        }}
                      >
                        <span
                          style={{
                            fontFamily: mono,
                            fontSize: 12,
                            color: "var(--muted-foreground)",
                            letterSpacing: "0.04em",
                          }}
                        >
                          {r.label.toUpperCase()}
                        </span>
                        <div>
                          <span
                            style={{
                              fontFamily: mono,
                              fontSize: 12,
                              color: dueDaysColor(r.days),
                              fontWeight: 600,
                            }}
                          >
                            {dueLabel(r.days)}
                          </span>
                          <span style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", marginLeft: 6 }}>
                            {r.date
                              ? new Date(r.date).toLocaleDateString("en-GB", {
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                })
                              : ""}
                          </span>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>

            {/* Last contact */}
            {selected.lastReminderAt && (
              <div
                style={{
                  marginTop: 16,
                  paddingTop: 16,
                  borderTop: "1px dashed var(--border)",
                }}
              >
                <div
                  style={{
                    fontFamily: mono,
                    fontSize: 12,
                    color: "var(--muted-foreground)",
                    letterSpacing: "0.04em",
                    marginBottom: 6,
                  }}
                >
                  LAST CONTACT
                </div>
                <div style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)" }}>
                  {new Date(selected.lastReminderAt).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                </div>
                <div style={{ fontFamily: mono, fontSize: 12, color: "var(--muted-foreground)", marginTop: 2 }}>
                  {dueLabel(
                    -Math.floor(
                      // eslint-disable-next-line react-hooks/purity -- relative "days ago" label; render-fresh time not needed
                      (Date.now() - new Date(selected.lastReminderAt).getTime()) / (1000 * 60 * 60 * 24),
                    ),
                  )}
                </div>
              </div>
            )}

            {/* Channel availability */}
            <div
              style={{
                marginTop: 16,
                paddingTop: 16,
                borderTop: "1px dashed var(--border)",
              }}
            >
              <div
                style={{
                  fontFamily: mono,
                  fontSize: 12,
                  color: "var(--muted-foreground)",
                  letterSpacing: "0.04em",
                  marginBottom: 8,
                }}
              >
                CHANNELS AVAILABLE
              </div>
              {[
                {
                  label: "Email",
                  avail: !!selected.customerEmail,
                  value: selected.customerEmail,
                },
                {
                  label: "SMS",
                  avail: !!selected.customerPhone,
                  value: selected.customerPhone,
                },
                {
                  label: "WhatsApp",
                  avail: !!selected.customerPhone,
                  value: selected.customerPhone,
                },
              ].map((c) => (
                <div
                  key={c.label}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "5px 0",
                    fontSize: 12,
                    color: c.avail ? "var(--foreground)" : "var(--muted-foreground)",
                  }}
                >
                  <span style={{ fontFamily: mono, fontSize: 12 }}>{c.label}</span>
                  <span
                    style={{
                      fontFamily: mono,
                      fontSize: 12,
                      padding: "2px 6px",
                      borderRadius: 2,
                      background: c.avail ? "#13301f" : "var(--muted)",
                      color: c.avail ? "#5fdd9d" : "var(--muted-foreground)",
                      border: `1px solid ${c.avail ? "#2a5a3a" : "var(--border)"}`,
                    }}
                  >
                    {c.avail ? "AVAILABLE" : "NO DATA"}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
