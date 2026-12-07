// Tax on a manual invoice — flexible on purpose (user's call, 7 Dec 2026).
//
// The template setup decides whether tax is used and what it's called
// (default "PPN" / "VAT"; a company can rename it, e.g. "PB1"). Tax is set
// per LINE in the line table ("+ Add tax"), as in the KLAY design: either a
// formula, or an amount typed in. The totals add it up per rate.
//
//   formula:  tax = DPP × base × rate%
//             DPP  = the line's amount after its discount
//             base = a fraction of DPP the rate applies to, e.g. 11/12 for
//                    "DPP nilai lain" (PMK 131/2024: PPN 12% × 11/12 = an
//                    effective 11% on non-luxury goods since 1 Jan 2025)
//   amount:   tax = the amount typed, for when the customer's tax invoice
//             (e-Faktur) already fixes the figure
//
// Presets fill the formula; editing any number makes it a custom formula.

export const TAX_PRESETS = [
  { key: "ppn12dnl", label: "PPN 12% × DPP nilai lain 11/12 (effective 11%)", rate: 12, base: "11/12" },
  { key: "ppn11", label: "PPN 11% × DPP", rate: 11, base: "1" },
  { key: "ppn12", label: "PPN 12% × DPP (luxury goods)", rate: 12, base: "1" },
  { key: "exempt", label: "Exempt (0%)", rate: 0, base: "1" },
  { key: "custom", label: "Custom formula" },
  { key: "amount", label: "Enter the amount" },
];

export const DEFAULT_TAX = { preset: "ppn12dnl", mode: "formula", rate: 12, base: "11/12", amount: 0 };

export function presetTax(key, current = DEFAULT_TAX) {
  if (key === "amount") return { ...current, preset: "amount", mode: "amount" };
  if (key === "custom") return { ...current, preset: "custom", mode: "formula" };
  const p = TAX_PRESETS.find((x) => x.key === key) || TAX_PRESETS[0];
  return { ...current, preset: p.key, mode: "formula", rate: p.rate, base: p.base };
}

// "11/12", "0.9167" or "1" → a number. Anything unreadable counts as 1.
export function parseBase(s) {
  const str = String(s ?? "").trim().replace(",", ".");
  const frac = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(str);
  if (frac) return Number(frac[2]) ? Number(frac[1]) / Number(frac[2]) : 1;
  const n = Number(str);
  return str && isFinite(n) && n > 0 ? n : 1;
}

// Tax figures for one line's DPP. Rounded to whole rupiah, as e-Faktur does.
export function computeTax(dpp, tax) {
  if (!tax) return { taxBase: dpp, amount: 0, hasBase: false };
  if (tax.mode === "amount") return { taxBase: dpp, amount: Math.round(Number(tax.amount) || 0), hasBase: false };
  const factor = parseBase(tax.base);
  const taxBase = Math.round(dpp * factor);
  return { taxBase, amount: Math.round(taxBase * (Number(tax.rate) || 0) / 100), hasBase: factor !== 1 };
}

// Lines with the same formula (or typed amounts) add up to one row in the
// totals: e.g. every "PPN 12% × 11/12" line → one DPP Nilai Lain row and one
// PPN 12% row.
export function taxKey(tax) {
  return tax.mode === "amount" ? "amount" : `${Number(tax.rate) || 0}|${String(tax.base).trim()}`;
}
export function taxGroups(lines) {
  const groups = new Map();
  for (const { net, tax } of lines) {
    if (!tax) continue;
    const t = computeTax(net, tax);
    const key = taxKey(tax);
    const g = groups.get(key) || { key, mode: tax.mode, rate: Number(tax.rate) || 0, base: String(tax.base).trim(), hasBase: t.hasBase, dpp: 0, taxBase: 0, amount: 0, lines: 0 };
    g.dpp += net;
    g.taxBase += t.taxBase;
    g.amount += t.amount;
    g.lines += 1;
    groups.set(key, g);
  }
  return [...groups.values()];
}

// Short text for a line's tax chip, e.g. "PPN 12% × 11/12".
export function taxChipLabel(tax, name = "PPN") {
  if (tax.mode === "amount") return `${name} (amount)`;
  const base = String(tax.base).trim();
  return `${name} ${Number(tax.rate) || 0}%${parseBase(base) !== 1 ? ` × ${base}` : ""}`;
}
