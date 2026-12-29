"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createFleetCompany } from "./actions";
import { AlertDialog, AlertDialogContent, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function NewFleetForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await createFleetCompany(formData);
      if ("error" in result) setError(result.error);
      else { setOpen(false); router.push(`/staff/fleet/${result.id}`); }
    });
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>+ New fleet company</Button>
      <AlertDialog open={open} onOpenChange={(next) => { if (!pending) { setOpen(next); setError(null); } }}>
        {/* The dialog opens outside the staff layout, so it brings the staff colours itself. */}
        <AlertDialogContent className="dark staff">
          <AlertDialogTitle>New fleet company</AlertDialogTitle>
          <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="name">Company name *</Label>
              <Input id="name" name="name" required placeholder="Smith's Taxis Ltd" disabled={pending} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="contactName">Contact name</Label>
                <Input id="contactName" name="contactName" placeholder="John Smith" disabled={pending} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="contactPhone">Phone</Label>
                <Input id="contactPhone" name="contactPhone" type="tel" placeholder="07700 900000" disabled={pending} />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="contactEmail">Email</Label>
              <Input id="contactEmail" name="contactEmail" type="email" placeholder="fleet@company.com" disabled={pending} />
            </div>
            {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
            <div className="flex gap-2 pt-1">
              <Button type="submit" loading={pending}>Create</Button>
              <Button type="button" variant="outline" onClick={() => { setOpen(false); setError(null); }}>Cancel</Button>
            </div>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
