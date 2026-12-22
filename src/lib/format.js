import { parseDate } from "./clock";

const DASH = "—";

// Money in Indonesian Rupiah. Empty / zero values render as an em-dash.
// Negatives pass through naturally ("-Rp" via locale grouping).
export function formatRupiah(n) {
  if (n == null || n === 0) return DASH;
  return "Rp " + n.toLocaleString("id-ID");
}

// Short form for scanning lists: Rp 20,6 M (miliar), Rp 516,9 jt (juta).
// Same units as Director's Summary. Empty / zero → em-dash.
export function formatRupiahShort(n) {
  if (n == null || n === 0) return DASH;
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  const f = (v) => v.toLocaleString("id-ID", { maximumFractionDigits: 1 });
  if (a >= 1e12) return `${sign}Rp ${f(a / 1e12)} T`;
  if (a >= 1e9) return `${sign}Rp ${f(a / 1e9)} M`;
  if (a >= 1e6) return `${sign}Rp ${f(a / 1e6)} jt`;
  return `${sign}Rp ${a.toLocaleString("id-ID")}`;
}

// Same, but a real zero prints as Rp 0 rather than a dash. Use this where zero
// is a FACT rather than an absence — a stock ledger that has been replayed and
// nets to nothing has a value of Rp 0, and collapsing that into the same dash
// used for "no data" loses the distinction between checked and unknown.
export function formatRupiahExact(n) {
  if (n == null) return DASH;
  return "Rp " + n.toLocaleString("id-ID");
}

// Plain number with id-ID grouping (1.500.000). Empty / zero → em-dash.
export function formatNumber(n) {
  if (n == null || n === 0) return DASH;
  return n.toLocaleString("id-ID");
}

// "15 Apr 2025" — English short month names. The UI is English throughout, so
// this no longer uses the id-ID locale's Mei/Agu/Okt/Des. Same output as
// formatDateEn, but parsed with parseDate (local time).
export function formatDate(input) {
  const date = parseDate(input);
  if (!date) return DASH;
  return `${date.getDate()} ${MONTHS_EN_SHORT[date.getMonth()]} ${date.getFullYear()}`;
}

// "15 Apr 2025" — English short month names. Use on surfaces that prefer
// English over the Indonesian locale's (Mei/Agu/Okt/Des). Bills List and
// Bill Detail both surface English dates so the same demo reads cleanly
// alongside English UI strings.
const MONTHS_EN_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function formatDateEn(input) {
  if (!input) return DASH;
  const d = new Date(input);
  if (isNaN(d.getTime())) return DASH;
  return `${d.getDate()} ${MONTHS_EN_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

// Payment terms in plain language — "NET 30" → "30 days", "NET 0" → "Due on
// receipt". Accepts the stored "NET n" form or a bare number; unknown strings
// pass through unchanged.
export function termLabel(term) {
  if (term == null || term === "") return DASH;
  const s = String(term).trim();
  const m = s.match(/(\d+)/);
  if (!m) return s;
  const n = parseInt(m[1], 10);
  if (n === 0) return "Due on receipt";
  return `${n} days`;
}

export function initials(name) {
  if (!name) return "";
  return name.trim().split(/\s+/).map((w) => w[0] || "").join("").slice(0, 2).toUpperCase();
}

export { TODAY, daysSince } from "./clock";
