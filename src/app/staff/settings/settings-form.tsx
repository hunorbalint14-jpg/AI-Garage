"use client";

import { useState, useTransition } from "react";
import { updateOrganization } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trySave } from "@/lib/try-save";
import { LogoUploader } from "./logo-uploader";
import { SaveResult, SettingsCard } from "./settings-card";

type Props = {
  initialName: string;
  initialColor: string;
  initialLogoUrl: string;
  initialPhone: string;
  initialGoogleReviewUrl: string;
  initialPrivacyPolicyUrl: string;
  canEdit: boolean;
};

export function SettingsForm({
  initialName,
  initialColor,
  initialLogoUrl,
  initialPhone,
  initialGoogleReviewUrl,
  initialPrivacyPolicyUrl,
  canEdit,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [color, setColor] = useState(initialColor);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await trySave(() => updateOrganization(formData));
      if ("error" in result) {
        setError(result.error);
      } else {
        setSaved(true);
      }
    });
  }

  return (
    <SettingsCard title="Branding &amp; contact" onEdit={() => setSaved(false)}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="name">Business name</Label>
          <Input id="name" name="name" defaultValue={initialName} required disabled={!canEdit} />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="phone">Phone number (optional)</Label>
          <Input
            id="phone"
            name="phone"
            type="tel"
            defaultValue={initialPhone}
            placeholder="0117 123 4567"
            disabled={!canEdit}
          />
          <p className="text-xs text-muted-foreground">
            Included in reminder emails so customers know how to book in.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="primaryColor">Primary colour</Label>
          <div className="flex items-center gap-3">
            <input
              id="primaryColor"
              name="primaryColor"
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              disabled={!canEdit}
              className="h-9 w-16 cursor-pointer rounded border bg-transparent p-0.5"
            />
            <span className="font-mono text-sm text-muted-foreground">{color}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Used on the pages your customers see and in your staff menus.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label>Logo</Label>
          <LogoUploader initialUrl={initialLogoUrl || null} canEdit={canEdit} />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="googleReviewUrl">Google review link (optional)</Label>
          <Input
            id="googleReviewUrl"
            name="googleReviewUrl"
            type="url"
            defaultValue={initialGoogleReviewUrl}
            placeholder="https://g.page/r/your-business/review"
            disabled={!canEdit}
          />
          <p className="text-xs text-muted-foreground">
            Sent to customers when you ask for a review after a job.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="privacyPolicyUrl">Privacy policy link</Label>
          <Input
            id="privacyPolicyUrl"
            name="privacyPolicyUrl"
            type="url"
            defaultValue={initialPrivacyPolicyUrl}
            placeholder="https://yourgarage.co.uk/privacy"
            disabled={!canEdit}
          />
          <p className="text-xs text-muted-foreground">
            Shown in emails to customers and on your booking pages. UK data protection law says you need one.
          </p>
        </div>

        <SaveResult info={saved ? "Saved." : null} error={error} />

        {canEdit ? (
          <Button type="submit" loading={pending} className="self-start">
            Save changes
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">
            Only owners and admins can change this.
          </p>
        )}
      </form>
    </SettingsCard>
  );
}
