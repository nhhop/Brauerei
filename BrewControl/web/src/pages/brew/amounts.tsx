import { useEffect, useState } from 'preact/hooks';
import { setRowAmount, type Brew } from '../../brews';
import { lotTarget, rebook, withBooking } from '../../brewStart';
import { reloadCatalog, saveStockLot } from '../../ingredientSource';
import type { Recipe } from '../../recipes';
import { UnitBox } from '../../components/UnitBox';
import { stepText } from '../../numStep';
import { unitInput } from '../../ui';

export const num = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',');

// Sets the amount used of a recipe row. A lot taken at the start follows it;
// one left out there is not booked. patchBrew may ask for the change again, the
// lot is only rebooked once.
export const rowAmountChange = (recipe: Recipe, rowId: string, lotId: string | undefined, amount: number | undefined) => {
  let rebooked: number | undefined;
  return async (b: Brew): Promise<Brew> => {
    const next = setRowAmount(b, rowId, amount);
    if (lotId && rebooked !== undefined) return { ...next, booked: withBooking(next.booked, lotId, rebooked) };
    const booking = lotId ? b.booked?.find((x) => x.lotId === lotId) : undefined;
    if (!lotId || !booking) return next;
    const lot = (await reloadCatalog()).stock.find((l) => l.id === lotId);
    if (!lot) return next;
    const r = rebook(lot, booking.amount, lotTarget(recipe, next.rowAmounts, lotId));
    if (r.booked !== booking.amount) {
      await saveStockLot(r.lot);
      rebooked = r.booked;
      await reloadCatalog();
    }
    return { ...next, booked: withBooking(next.booked, lotId, r.booked) };
  };
};

// The amount used of a recipe row; empty = as in the recipe (the placeholder).
// The typed text stays local, so a live update of the page does not reset it.
export function AmountInput({ value, placeholder, unit, label, disabled, onSave }: {
  value: number | undefined; placeholder: string; unit: string; label: string; disabled: boolean;
  onSave: (n: number | undefined) => Promise<void>;
}) {
  const toText = (v: number | undefined) => (v === undefined ? '' : num(v));
  const [text, setText] = useState(toText(value));
  useEffect(() => setText(toText(value)), [value]);
  const bump = (dir: 1 | -1) => {
    const t = stepText(text, dir, placeholder);
    setText(t);
    const n = parseFloat(t.replace(',', '.'));
    if (n !== value) void onSave(n);
  };
  return (
    <UnitBox unit={unit} class="w-32" onStep={disabled ? undefined : bump}>
      <input type="text" inputMode="decimal" aria-label={label} class={unitInput} placeholder={placeholder}
        disabled={disabled} value={text}
        onInput={(e) => setText(e.currentTarget.value)}
        onChange={(e) => {
          const t = e.currentTarget.value.trim();
          const n = parseFloat(t.replace(',', '.'));
          if (t === '') { if (value !== undefined) void onSave(undefined); }
          else if (!Number.isNaN(n) && n >= 0 && n !== value) void onSave(n);
          else setText(toText(value));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); bump(e.key === 'ArrowUp' ? 1 : -1); }
        }} />
    </UnitBox>
  );
}
