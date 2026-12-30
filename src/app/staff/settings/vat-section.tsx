"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { trySave } from "@/lib/try-save";
import { updateVatSettings } from "./vat-actions";
import { SaveResult, SettingsCard } from "./settings-card";

// VAT & invoice-numbering settings (#451). VAT registration is org-level (the
// legal entity); the invoice prefix is per-branch so multi-site paperwork is
// unambiguous (SMI-INV-0042).
export function VatSection({
  vatRegistered,
  vatNumber,
  businessStructure,
  activeLocationName,
  invoicePrefix,
  motSubcontracted,
  canManage,
}: {
  vatRegistered: boolean;
  vatNumber: string;
  businessStructure: string;
  activeLocationName: string;
  invoicePrefix: string;
  motSubcontracted: boolean;
  canManage: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [registered, setRegistered] = useState(vatRegistered);
  const [structure, setStructure] = useState(businessStructure);
  const [motSub, setMotSub] = useState(motSubcontracted);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await trySave(() => updateVatSettings(formData));
      if ("error" in result) setError(result.error);
      else {
        setSaved(true);
        
      }
    });
  }

  return (
    <SettingsCard id="vat" title="VAT &amp; invoice numbering" onEdit={() => setSaved(false)}>
      <p className="text-sm text-muted-foreground">
          Applies to every invoice this garage issues. Ask your accountant if you&rsquo;re unsure.
          {!canManage && " Only the account owner can change these settings."}
        </p>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="vatRegistered">VAT registered</Label>
            <NativeSelect
              id="vatRegistered"
              name="vatRegistered"
              value={registered ? "true" : "false"}
              onChange={(e) => setRegistered(e.target.value === "true")}
              disabled={!canManage || pending}
            >
              <option value="true">Yes — charge VAT on invoices</option>
              <option value="false">No — never charge VAT</option>
            </NativeSelect>
          </div>
          {registered && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="vatNumber">VAT registration number</Label>
              <Input
                id="vatNumber"
                name="vatNumber"
                defaultValue={vatNumber}
                placeholder="GB123456789"
                disabled={!canManage || pending}
              />
              <p className="text-xs text-muted-foreground">Printed on every invoice — a legal requirement for VAT invoices.</p>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="businessStructure">Business structure</Label>
            <NativeSelect
              id="businessStructure"
              name="businessStructure"
              value={structure}
              onChange={(e) => setStructure(e.target.value)}
              disabled={!canManage || pending}
            >
              <option value="">Not set</option>
              <option value="sole_trader">Sole trader</option>
              <option value="partnership">Partnership</option>
              <option value="limited_company">Limited company</option>
            </NativeSelect>
            {structure === "sole_trader" ? (
              <p className="text-xs text-muted-foreground">
                Sole traders over the income threshold are in{" "}
                <span className="font-medium text-foreground">Making Tax Digital for Income Tax</span>{" "}
                (quarterly updates due 7 Aug / 7 Nov / 7 Feb / 7 May). Your sales here flow into your
                accounting software automatically — ask your accountant which package files for you.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                So we can tell you which tax rules apply. Making Tax Digital for Income Tax is for sole
                traders, not limited companies.
              </p>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="invoicePrefix">Invoice prefix — {activeLocationName}</Label>
            <Input
              id="invoicePrefix"
              name="invoicePrefix"
              defaultValue={invoicePrefix}
              placeholder="e.g. SMI"
              maxLength={6}
              disabled={!canManage || pending}
            />
            <p className="text-xs text-muted-foreground">
              New documents at this branch are numbered like {invoicePrefix ? `${invoicePrefix.toUpperCase()}-INV-0042` : "INV-0042"}. Existing numbers never change.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="motSubcontracted">MOT tests — {activeLocationName}</Label>
            <NativeSelect
              id="motSubcontracted"
              name="motSubcontracted"
              value={motSub ? "true" : "false"}
              onChange={(e) => setMotSub(e.target.value === "true")}
              disabled={!canManage || pending}
            >
              <option value="false">Tested here — we&rsquo;re an approved test centre</option>
              <option value="true">Subcontracted to another test centre</option>
            </NativeSelect>
            {motSub ? (
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">HMRC rule:</span> only the exact amount
                the test centre charges you can go on the invoice VAT-free. Any markup must be a
                separate standard-rated line — job screens will remind you.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                An approved centre&rsquo;s MOT fee (up to the statutory maximum) is outside the scope
                of VAT — no split needed.
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button type="submit" variant="outline" disabled={!canManage} loading={pending}>Save VAT settings</Button>
          <SaveResult info={saved ? "Saved." : null} error={error} />
        </div>
      </form>
    </SettingsCard>
  );
}
