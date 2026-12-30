"use client";

import { useId, useState, useTransition } from "react";
import { MoreVertical } from "lucide-react";
import { upsertService, toggleServiceActive, deleteService } from "./actions";
import { useConfirm } from "@/components/confirm-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormDialog } from "@/components/staff/form-dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { VAT_TREATMENTS, VAT_TREATMENT_LABELS, isVatTreatment, treatmentForCategory, type VatTreatment } from "@/lib/vat";
import { trySave } from "@/lib/try-save";

export type ServiceRow = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  price: number | null;
  duration_minutes: number;
  vat_included: boolean;
  vat_treatment: string | null;
  pre_purchase: boolean;
  active: boolean;
};

const CATEGORIES = [
  "MOT", "Servicing", "Brakes", "Tyres", "Exhausts",
  "Clutch & Gearbox", "Electrics", "Air Conditioning",
  "Diagnostics", "Bodywork", "General",
];

function fmt(n: number | null) {
  if (n === null) return "—";
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

type FormOptions = { offerPrePurchase: boolean; vatRegistered: boolean };

function ServiceForm({ service, offerPrePurchase, vatRegistered, onDone }: FormOptions & { service?: ServiceRow; onDone: () => void }) {
  const id = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [treatment, setTreatment] = useState<VatTreatment>(isVatTreatment(service?.vat_treatment) ? service.vat_treatment : "standard");
  const [vatIncluded, setVatIncluded] = useState(service?.vat_included !== false);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await trySave(() => upsertService(formData, service?.id));
      if ("error" in result) setError(result.error);
      else onDone();
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5 col-span-2">
          <Label htmlFor={`${id}-name`}>Service name *</Label>
          <Input id={`${id}-name`} name="name" required defaultValue={service?.name ?? ""} placeholder="e.g. Full Service, MOT Test" disabled={pending} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-category`}>Category</Label>
          <NativeSelect id={`${id}-category`} name="category" defaultValue={service?.category ?? "general"} onChange={(e) => setTreatment(treatmentForCategory(e.target.value, treatment))} disabled={pending}>
            {/* A category from an import or the setup copilot can be outside the list: keep it. */}
            {service && !CATEGORIES.some((c) => c.toLowerCase() === service.category) && (
              <option value={service.category}>{service.category}</option>
            )}
            {CATEGORIES.map((c) => <option key={c} value={c.toLowerCase()}>{c}</option>)}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-durationMinutes`}>Duration (min)</Label>
          <Input id={`${id}-durationMinutes`} name="durationMinutes" type="number" min="5" step="5" defaultValue={service?.duration_minutes ?? 60} disabled={pending} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-price`}>Price (£)</Label>
          <Input id={`${id}-price`} name="price" type="number" min="0" step="0.01" placeholder="0.00" defaultValue={service?.price ?? ""} disabled={pending} />
        </div>
        {/* Kept when hidden, so the prices are right if the garage registers later. */}
        <input type="hidden" name="vatIncluded" value={String(vatIncluded)} />
        <input type="hidden" name="vatTreatment" value={treatment} />
        {vatRegistered && treatment === "standard" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="service-vat-included">VAT</Label>
            <NativeSelect id="service-vat-included" value={String(vatIncluded)} onChange={(e) => setVatIncluded(e.target.value === "true")} disabled={pending}>
              <option value="true">Price includes VAT</option>
              <option value="false">Price ex-VAT</option>
            </NativeSelect>
          </div>
        )}
        {vatRegistered && (
          <div className="flex flex-col gap-1.5 col-span-2">
            <Label htmlFor="service-vat-treatment">VAT treatment</Label>
            <NativeSelect id="service-vat-treatment" value={treatment} onChange={(e) => setTreatment(e.target.value as VatTreatment)} disabled={pending}>
              {VAT_TREATMENTS.map((t) => (
                <option key={t} value={t}>{VAT_TREATMENT_LABELS[t]}</option>
              ))}
            </NativeSelect>
            {treatment === "outside_scope" && (
              <p className="text-xs text-muted-foreground">MOT test fees are outside the scope of VAT — no VAT is ever added to them.</p>
            )}
          </div>
        )}
        <div className="flex flex-col gap-1.5 col-span-2">
          <Label htmlFor={`${id}-description`}>Description</Label>
          <Input id={`${id}-description`} name="description" placeholder="Optional description for customers" defaultValue={service?.description ?? ""} disabled={pending} />
        </div>
        {offerPrePurchase ? (
          <label className="col-span-2 flex items-start gap-2 text-sm">
            <input type="checkbox" name="prePurchase" defaultChecked={service?.pre_purchase} disabled={pending} className="mt-0.5 h-4 w-4 accent-current" />
            <span>
              Inspection for someone buying a car
              <span className="block text-xs text-muted-foreground">
                Uses the buyer&apos;s checklist and report. Customers can book it online once it&apos;s on your price list. The car stays out of their vehicles and reminders unless they buy it.
              </span>
            </span>
          </label>
        ) : (
          service?.pre_purchase && <input type="hidden" name="prePurchase" value="on" />
        )}
      </div>

      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}

      <div className="flex gap-2">
        <Button type="submit" variant={service ? "outline" : "default"} loading={pending}>{service ? "Save changes" : "Add service"}</Button>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>Cancel</Button>
      </div>
    </form>
  );
}

export function ServiceCard({ service, ...options }: FormOptions & { service: ServiceRow }) {
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(change: () => Promise<{ error: string } | { success: true }>) {
    setError(null);
    startTransition(async () => {
      const result = await trySave(change);
      if ("error" in result) setError(result.error);
    });
  }

  async function handleDelete() {
    const ok = await confirm({
      title: `Delete service "${service.name}"?`,
      description: "It disappears from the booking widget and staff pickers. Past bookings are unaffected.",
      confirmLabel: "Delete service",
      destructive: true,
    });
    if (!ok) return;
    run(() => deleteService(service.id));
  }

  if (editing) {
    return (
      <div className="rounded-xl border p-4">
        <ServiceForm service={service} {...options} onDone={() => setEditing(false)} />
      </div>
    );
  }

  return (
    <div className={`rounded-xl border p-4 flex flex-col gap-2 ${!service.active ? "opacity-80" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-semibold">{service.name}</p>
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs capitalize">{service.category}</span>
            {service.pre_purchase && <span className="rounded-full bg-muted px-2 py-0.5 text-xs">For car buyers</span>}
            {!service.active && <span className="rounded-full bg-ws-hover text-ws-text-2 px-2 py-0.5 text-xs">Inactive</span>}
          </div>
          {service.description && <p className="text-xs text-muted-foreground mt-0.5">{service.description}</p>}
        </div>
        <div className="shrink-0 text-right">
          <p className="font-bold text-lg tabular-nums">{fmt(service.price)}</p>
          <p className="text-xs text-muted-foreground">{service.duration_minutes} min{options.vatRegistered && ` · ${(service.vat_treatment ?? "standard") === "standard" ? `VAT ${service.vat_included ? "incl." : "excl."}` : "No VAT"}`}</p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t pt-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)} disabled={pending}>Edit</Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
            aria-label={`More actions for ${service.name}`}
            disabled={pending}
          >
            <MoreVertical />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onClick={() => run(() => toggleServiceActive(service.id, !service.active))}>{service.active ? "Deactivate" : "Activate"}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={handleDelete}>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </div>
  );
}

export function AddServiceButton(options: FormOptions) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button onClick={() => setOpen(true)}>+ Add service</Button>
      {open && (
        <FormDialog title="New service" onClose={() => setOpen(false)}>
          <ServiceForm {...options} onDone={() => setOpen(false)} />
        </FormDialog>
      )}
    </>
  );
}
