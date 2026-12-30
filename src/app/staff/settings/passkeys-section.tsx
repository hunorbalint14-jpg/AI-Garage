"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Key, Plus, Trash2 } from "lucide-react";
import { startRegistration } from "@simplewebauthn/browser";
import { Button } from "@/components/ui/button";
import { deletePasskey } from "./passkeys-actions";
import { passkeyStepUp } from "@/lib/webauthn/step-up-client";
import { useConfirm } from "@/components/confirm-provider";
import { PasskeyEnrolmentCode } from "@/components/staff/passkey-enrolment-code";
import { NameDialog } from "@/components/staff/name-dialog";
import { trySave } from "@/lib/try-save";
import { ICON_BUTTON, SaveResult, SettingsCard } from "./settings-card";

export type PasskeyRow = {
  credential_id: string;
  device_name: string | null;
  created_at: string;
  last_used_at: string | null;
};

export function PasskeysSection({ initialPasskeys }: { initialPasskeys: PasskeyRow[] }) {
  const confirm = useConfirm();
  const router = useRouter();
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>(initialPasskeys);
  const [pending, startTrans] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // MFA enforced and no passkey yet: the first one needs the emailed code
  // (AI Scan alert 72).
  const [naming, setNaming] = useState(false);
  const [needCode, setNeedCode] = useState(false);

  function startAdd() {
    setError(null);
    setSuccess(null);
    if (window.PublicKeyCredential) setNaming(true);
    else setError("This browser doesn't support passkeys.");
  }

  async function handleAdd(deviceName: string) {
    setNaming(false);
    try {
      let beginRes = await fetch("/api/auth/passkey/register/begin", { method: "POST" });
      const refusal = beginRes.status === 403 ? await beginRes.clone().json().catch(() => ({})) : {};
      if (refusal.enrolmentCodeRequired) {
        setNeedCode(true);
        return;
      }
      if (refusal.stepUpRequired) {
        // Adding a second passkey needs a step-up with an existing one first.
        await passkeyStepUp();
        beginRes = await fetch("/api/auth/passkey/register/begin", { method: "POST" });
      }
      if (!beginRes.ok) throw new Error(`Failed to begin: ${beginRes.status}`);
      const options = await beginRes.json();

      const attestation = await startRegistration({ optionsJSON: options });

      const completeRes = await fetch("/api/auth/passkey/register/complete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ attestation, deviceName }),
      });
      const result = await completeRes.json();
      if (!completeRes.ok) {
        setError(result.error ?? `Failed: ${completeRes.status}`);
        return;
      }

      setSuccess("Passkey added.");
      router.refresh();
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("NotAllowed") || msg.includes("cancel")) {
        setError("Passkey setup cancelled.");
      } else {
        setError(msg);
      }
    }
  }

  async function handleDelete(credentialId: string) {
    const ok = await confirm({
      title: "Remove this passkey?",
      description: "You can't sign in with it any more.",
      confirmLabel: "Remove passkey",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    setSuccess(null);
    startTrans(async () => {
      let result = await trySave(() => deletePasskey(credentialId));
      if ("stepUpRequired" in result && result.stepUpRequired) {
        // Removing a passkey needs a step-up with one first.
        try {
          await passkeyStepUp();
        } catch (e) {
          const msg = (e as Error).message;
          setError(msg.includes("NotAllowed") || msg.includes("cancel") ? "Passkey check cancelled." : msg);
          return;
        }
        result = await trySave(() => deletePasskey(credentialId));
      }
      if ("error" in result) {
        setError(result.error);
      } else {
        setPasskeys((prev) => prev.filter((p) => p.credential_id !== credentialId));
        setSuccess("Passkey removed.");
      }
    });
  }

  return (
    <SettingsCard title="Passkeys">
      <p className="text-sm text-muted-foreground">
        Sign in with your face, your fingerprint or a security key instead of a password. You can still sign in with a
        link by email.
      </p>

      <div className="flex flex-col gap-2">
        {passkeys.length === 0 ? (
          <p className="text-sm text-muted-foreground">No passkeys yet.</p>
        ) : (
          passkeys.map((p) => (
            <div key={p.credential_id} className="flex items-center gap-3 rounded-md border px-3 py-2">
              <Key className="h-4 w-4 text-muted-foreground shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{p.device_name ?? "Unnamed device"}</div>
                <div className="text-xs text-muted-foreground">
                  Added {new Date(p.created_at).toLocaleDateString("en-GB")}
                  {p.last_used_at && ` · Last used ${new Date(p.last_used_at).toLocaleDateString("en-GB")}`}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(p.credential_id)}
                disabled={pending}
                className={ICON_BUTTON}
                aria-label={`Remove ${p.device_name ?? "unnamed device"}`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))
        )}
      </div>

      {needCode && (
        <div className="mt-3 max-w-md">
          <PasskeyEnrolmentCode
            onVerified={() => {
              setNeedCode(false);
              setSuccess("Email confirmed. Press Add a passkey to finish.");
            }}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={startAdd} variant="outline">
          <Plus className="mr-1.5 h-4 w-4" />
          Add a passkey
        </Button>
        <SaveResult info={success} error={error} />
      </div>
      {naming && (
        <NameDialog
          title="Add a passkey"
          label="Name of this device"
          placeholder="Such as iPhone or Work laptop"
          confirmLabel="Continue"
          onSubmit={handleAdd}
          onClose={() => setNaming(false)}
        />
      )}
    </SettingsCard>
  );
}
