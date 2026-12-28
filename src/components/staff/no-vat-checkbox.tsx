/** For a quote line that carries no VAT, such as an MOT test fee. */
export function NoVatCheckbox({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex w-fit items-center gap-2 text-xs text-muted-foreground">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
      No VAT (e.g. MOT test fee)
    </label>
  );
}
