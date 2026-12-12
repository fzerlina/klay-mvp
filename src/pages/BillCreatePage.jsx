import { Fragment, useState, useEffect, useMemo, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { effectiveStatus, lineNet as poLineNet, poBilling, poCheckForBill } from "../lib/purchaseOrders";
import { matchBill, pairLines, poLineBilling, suggestPos } from "../lib/poMatching";
import { useBills } from "../state/BillsContext";
import { useVendors } from "../state/VendorsContext";
import { useItems, isUsableInBills } from "../state/ItemsContext";
import { ITEM_CATEGORY_ACCOUNTS } from "../data/seed/items";
import { formatDate, initials } from "../lib/format";
import { previewJournalLines } from "../lib/billJournalPreview";
import { computeBillFlags } from "../lib/reviewWorkflow";
import { TODAY } from "../lib/clock";
import { COA_BY_CODE } from "../data/seed/coa";
import { DEFAULT_ACCOUNTS } from "../data/seed/defaultAccounts";
import { useModuleSettings } from "../state/ModuleSettingsContext";
import { TAX_CODES } from "../data/seed/taxCodes";
import PurchaseOrderDocument from "../components/PurchaseOrderDocument";
import PoMatchRow from "../components/PoMatchRow";
import LineLinkPicker from "../components/LineLinkPicker";
import LineLinkTag from "../components/LineLinkTag";
import { useAssets } from "../state/AssetsContext";
import { ASSET_CATEGORIES } from "../data/seed/fixedAssets";
import { ASSET_LINE_CATEGORIES, assetAccountFor, assetLink, itemLink, carryLink } from "../lib/lineLinks";
import "./modules.css";
import "./invoice-create.css";
import "./bill-detail.css";
import "./purchase-orders.css";
import "./bill-create.css";

// Demo CoA used by the line-item account picker. In production this would
// come from the entity's chart of accounts API. The accounts here match what
// the bills seed actually uses, so the Tier 1/2 suggestion engine never
// surfaces an account that isn't in the dropdown.
const EXPENSE_ACCOUNTS = [
  { code: "1-1300", name: "Raw Materials" },
  { code: "1-1310", name: "Finished Goods" },
  { code: "1-1320", name: "Supplies Inventory" },
  { code: "1-1330", name: "Packaging Inventory" },
  { code: "1-6300", name: "Office Equipment" },
  { code: "6-4000", name: "Miscellaneous Office Expense" },
  { code: "6-1200", name: "Marketing & Advertising" },
  { code: "6-2300", name: "Office Rent" },
  { code: "6-2400", name: "Office Utilities" },
  { code: "6-2500", name: "Office Supplies" },
  { code: "6-2600", name: "Software Subscriptions" },
  { code: "6-2700", name: "Professional Services" },
  { code: "6-3100", name: "Postage & Courier" },
  { code: "6-3200", name: "Repairs & Maintenance" },
];
const ACCOUNT_NAME_BY_CODE = Object.fromEntries(EXPENSE_ACCOUNTS.map((a) => [a.code, a.name]));

// ─── Three-tier account suggestion (PRD Zone 3) ─────────────────────────────
// Tier 1 — vendor history: most-used account for this vendor (with a 5×
//          boost when current row's description overlaps a prior item's
//          description). Blue chip, one-tap apply.
// Tier 2 — description inference: keyword → account map. Yellow chip,
//          one-tap apply, softer language.
// Tier 3 — category guidance: vendor.category → account range. Grey chip,
//          informational only, not directly applicable.

const DESCRIPTION_RULES = [
  { match: ["konsultasi", "konsultan", "audit", "jasa hukum", "legal", "strategis"],                acct: "6-2700" },
  { match: ["sewa", "rent", "ruang kantor", "biaya sewa"],                                          acct: "6-2300" },
  { match: ["panel", "lcd", "monitor 27", "komponen elektronik", "bahan baku", "kayu", "tekstil"],  acct: "1-1300" },
  { match: ["meja", "kursi", "furnitur", "furniture", "printer", "scanner", "komputer", "peripheral", "ac ", "pendingin", "telepon"], acct: "1-6300" },
  { match: ["logistik", "kirim", "ekspedisi", "pengiriman", "courier", "postage", "paket"],         acct: "6-3100" },
  { match: ["iklan", "marketing", "endorsement", "brosur", "banner", "event"],                       acct: "6-1200" },
  { match: ["internet", "listrik", "air", "utility", "tagihan air", "wifi"],                         acct: "6-2400" },
  { match: ["atk", "alat tulis", "kertas", "office supplies", "stationery", "peralatan tulis"],     acct: "6-2500" },
  { match: ["software", "saas", "subscription", "cloud", "hosting", "lisensi", "tools developer"],   acct: "6-2600" },
  { match: ["renovasi", "maintenance", "perbaikan", "repair", "cat ", "plamir"],                     acct: "6-3200" },
];

const CATEGORY_RANGES = {
  inventory: { codes: ["1-1300", "1-1310", "1-1320", "1-1330", "1-6300"], label: "1-13xx to 1-6xxx (inventory & assets)" },
  service:   { codes: ["6-2700", "6-3100", "6-1200"],            label: "6-1xxx to 6-3xxx (service expenses)" },
  expense:   { codes: ["6-2300", "6-2400", "6-2500", "6-2600", "6-3200"], label: "6-2xxx to 6-3xxx (operating expenses)" },
};

function suggestAccount(description, vendor, allBills) {
  const desc = (description || "").toLowerCase().trim();
  const descWords = desc.split(/\s+/).filter((w) => w.length >= 4);

  // Tier 1 — vendor history. When the description is non-empty, only fire
  // if the description matches a prior item's description (so "Jasa
  // Konsultasi" on an electronics vendor doesn't get nudged toward Raw
  // Materials just because that's what the vendor mostly bills). When the
  // description is empty (new blank row), fall back to the vendor's
  // overall most-used account.
  if (vendor) {
    const vendorBills = allBills.filter((b) => b.vendor === vendor.id);
    if (vendorBills.length > 0) {
      if (desc) {
        // Description-matched history only
        const counts = {};
        for (const b of vendorBills) {
          for (const it of b.items || []) {
            if (!it.acct) continue;
            const itDesc = (it.desc || "").toLowerCase();
            if (descWords.some((w) => itDesc.includes(w))) {
              counts[it.acct] = (counts[it.acct] || 0) + 1;
            }
          }
        }
        const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
        if (sorted.length) {
          const acct = sorted[0][0];
          const matchCount = sorted[0][1];
          return {
            tier: 1,
            acct,
            name: ACCOUNT_NAME_BY_CODE[acct] || "",
            sentence: `Matches ${matchCount} prior item${matchCount === 1 ? "" : "s"} from this vendor`,
          };
        }
        // No description match → fall through to Tier 2
      } else {
        // Empty description — overall most-used for this vendor
        const counts = {};
        for (const b of vendorBills) {
          for (const it of b.items || []) {
            if (!it.acct) continue;
            counts[it.acct] = (counts[it.acct] || 0) + 1;
          }
        }
        const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
        if (sorted.length) {
          const acct = sorted[0][0];
          const usedBills = vendorBills.filter((b) => (b.items || []).some((it) => it.acct === acct));
          return {
            tier: 1,
            acct,
            name: ACCOUNT_NAME_BY_CODE[acct] || "",
            sentence: `Used on ${usedBills.length} previous invoice${usedBills.length === 1 ? "" : "s"} from this vendor`,
          };
        }
      }
    }
  }

  // Tier 2 — description inference (only when description has content)
  if (desc) {
    for (const rule of DESCRIPTION_RULES) {
      if (rule.match.some((kw) => desc.includes(kw))) {
        return {
          tier: 2,
          acct: rule.acct,
          name: ACCOUNT_NAME_BY_CODE[rule.acct] || "",
          sentence: `'${description}' commonly posts to ${ACCOUNT_NAME_BY_CODE[rule.acct] || rule.acct}`,
        };
      }
    }
  }

  // Tier 3 — category guidance
  if (vendor?.category && CATEGORY_RANGES[vendor.category]) {
    const cat = CATEGORY_RANGES[vendor.category];
    return {
      tier: 3,
      sentence: `${vendor.name} is categorised as ${vendor.category} — typically ${cat.label}`,
    };
  }

  return null;
}

// ─── Tax per line ───────────────────────────────────────────────────────────
// Production design (Figma "Create New Bill", Dec 2026): tax is set per LINE
// with "+ Add tax" — a checklist of PPN and the PPh withholdings. PPN adds to
// the invoice total; PPh is withheld from what we pay (Net Payable). Rates come
// from Settings → Tax where there is one; PPh 21 is set on the line.
const taxPct = (code, fallback) => TAX_CODES.find((t) => t.code === code)?.rate ?? fallback;
const LINE_TAXES = [
  { key: "ppn",   label: "PPN",            kind: "vat",         pct: () => taxPct("ppn_masukan", 11) },
  { key: "pph23", label: "PPh 23",         kind: "withholding", pct: () => taxPct("pph23", 2) },
  { key: "pph05", label: "PPh 0.5% Final", kind: "withholding", pct: () => 0.5, rateInLabel: true },
  { key: "pph42", label: "PPh 4(2)",       kind: "withholding", pct: () => taxPct("pph42", 10) },
  { key: "pph21", label: "PPh 21",         kind: "withholding", pct: null },
];
const TAX_BY_KEY = Object.fromEntries(LINE_TAXES.map((t) => [t.key, t]));
// PPh 21 on a non-employee: 50% of the gross × the progressive rate, so the
// effective rates are half of 5 / 15 / 25 / 30 / 35%.
const PPH21_RATES = [2.5, 7.5, 12.5, 15, 17.5];

function linePct(key, line) {
  if (key === "pph21") return Number(line.pph21Rate) || 0;
  return TAX_BY_KEY[key]?.pct() ?? 0;
}
function taxChipLabel(key, line) {
  const t = TAX_BY_KEY[key];
  if (!t) return key;
  if (t.rateInLabel) return t.label;
  return `${t.label} (${String(linePct(key, line)).replace(".", ",")}%)`;
}

// Gross → discount → net (DPP) → PPN on top, PPh withheld. In the bill's
// currency; the page converts to IDR for the ledger.
function lineCalc(it) {
  const gross = (Number(it.qty) || 0) * (Number(it.price) || 0);
  const disc = Math.min(Number(it.discount) || 0, gross);
  const net = gross - disc;
  let ppn = 0, pph = 0;
  const pphBy = {};
  for (const k of it.taxes || []) {
    const amt = Math.round(net * linePct(k, it)) / 100;
    if (TAX_BY_KEY[k]?.kind === "vat") ppn += amt;
    else { pph += amt; pphBy[k] = (pphBy[k] || 0) + amt; }
  }
  return { gross, disc, net, ppn, pph, pphBy, lineTotal: net + ppn };
}

// Taxes a new line starts with: PPN when the vendor is PKP; the vendor's PPh
// when the line is a service.
function defaultTaxes(vendor, kind) {
  const t = [];
  if (vendor?.pkp === "PKP") t.push("ppn");
  if (kind === "service") {
    if (String(vendor?.pph || "").startsWith("pph23")) t.push("pph23");
    else if (vendor?.pph === "pph4_final") t.push("pph42");
  }
  return t;
}

const ITEM_KIND_LABEL = { stocked: "Inventory Product", non_stocked: "Consumable Product", service: "Service" };
const blankLine = (acct = "") => ({ desc: "", kind: null, kindLabel: "", qty: 1, price: 0, discount: 0, taxes: [], pph21Rate: 0, taxTouched: false, acct });

const CURRENCIES = ["IDR", "USD", "SGD", "EUR", "JPY", "CNY", "AUD", "MYR"];

const ATTACH_TYPES = [
  { key: "invoice",  label: "Invoice",        file: "invoice.pdf" },
  { key: "faktur",   label: "Faktur Pajak",   file: "faktur-pajak.pdf" },
  { key: "po",       label: "Purchase Order", file: "purchase-order.pdf" },
  { key: "grn",      label: "Goods Receipt",  file: "goods-receipt.pdf" },
  { key: "contract", label: "Contract",       file: "contract.pdf" },
  { key: "others",   label: "Others",         file: "document.pdf" },
];
const ATTACH_LABEL = Object.fromEntries(ATTACH_TYPES.map((a) => [a.key, a.label]));

// The invoice the scan "reads" — mirrors the production design's example
// (and BILL204 in the seed): three lines, PPN on all, PPh 23 on the service.
const OCR_SAMPLE = {
  vendorId: "V008",
  invNo: "INV/TSD/2025/04/0148",
  date: "2025-04-22",
  faktur: "010.000-25.20000012",
  // The PO number printed on the invoice — auto-links when it's an open PO
  // for this vendor (PO–Invoice Matching, 9 Dec 2026).
  poNo: "PO/2025/04/0011",
  lines: [
    { desc: "Laptop Dell Latitude 5450", sub: "Intel Core i5-1345U, 16GB RAM, 512GB SSD", kind: "product", kindLabel: "Consumable Product", qty: 5, price: 14500000, acct: "1-6300", taxes: ["ppn"] },
    { desc: "Jasa instalasi & setup jaringan", sub: "Konfigurasi switch, kabel, & access point — 1 lokasi", kind: "service", kindLabel: "Service", qty: 1, price: 8000000, acct: "6-2700", taxes: ["ppn", "pph23"] },
    { desc: "Kabel & aksesoris jaringan", sub: "Cat6 UTP 305m, konektor RJ45, cable management", kind: "product", kindLabel: "Consumable Product", qty: 1, price: 2350000, acct: "6-2500", taxes: ["ppn"] },
  ],
};

function fmtNum(n) {
  if (!n) return "0";
  return Number(n).toLocaleString("id-ID");
}
function fmtMoney(n) {
  return (Number(n) || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ── Date helpers ─────────────────────────────────────────────────────────────
// Defaults derive from the demo clock (TODAY) instead of hardcoded 2025 dates.
// Uses local getters (TODAY is local midnight) to avoid a UTC off-by-one.
function toISODate(d) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}
function addDays(iso, n) {
  const x = new Date(iso + "T00:00:00");
  x.setDate(x.getDate() + n);
  return toISODate(x);
}
function daysBetween(isoA, isoB) {
  return Math.round((new Date(isoA + "T00:00:00") - new Date(isoB + "T00:00:00")) / 86400000);
}
// Parse "NET 30" → 30 days; falls back to 30 when unparseable.
function termDays(terms) {
  const m = String(terms || "").match(/\d+/);
  return m ? parseInt(m[0], 10) : 30;
}
const TODAY_ISO = toISODate(TODAY);

// ─── Small UI pieces ────────────────────────────────────────────────────────
const Ico = {
  chev: <svg viewBox="0 0 24 24" aria-hidden><polyline points="6 9 12 15 18 9"/></svg>,
  chevUp: <svg viewBox="0 0 24 24" aria-hidden><polyline points="18 15 12 9 6 15"/></svg>,
  back: <svg viewBox="0 0 24 24" aria-hidden><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>,
  plus: <svg viewBox="0 0 24 24" aria-hidden><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>,
  x: <svg viewBox="0 0 24 24" aria-hidden><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>,
  search: <svg viewBox="0 0 24 24" aria-hidden><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>,
  check: <svg viewBox="0 0 24 24" aria-hidden><polyline points="20 6 9 17 4 12"/></svg>,
  info: <svg viewBox="0 0 24 24" aria-hidden><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>,
  danger: <svg viewBox="0 0 24 24" aria-hidden><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>,
  upload: <svg viewBox="0 0 24 24" aria-hidden><line x1="12" y1="15" x2="12" y2="3"/><polyline points="7 8 12 3 17 8"/><path d="M5 15v2a4 4 0 004 4h6a4 4 0 004-4v-2"/></svg>,
  attach: <svg viewBox="0 0 24 24" aria-hidden><line x1="12" y1="16" x2="12" y2="4"/><polyline points="8 8 12 4 16 8"/><path d="M5 14a7 7 0 0014 0"/></svg>,
  folder: <svg viewBox="0 0 24 24" aria-hidden><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/><line x1="8" y1="13" x2="16" y2="13"/></svg>,
  file: <svg viewBox="0 0 24 24" aria-hidden><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>,
  draft: <svg viewBox="0 0 24 24" aria-hidden><path d="M8 2h8l4 4v14a2 2 0 01-2 2H6a2 2 0 01-2-2V4a2 2 0 012-2z"/><line x1="8" y1="10" x2="16" y2="10"/><line x1="8" y1="14" x2="13" y2="14"/></svg>,
  send: <svg viewBox="0 0 24 24" aria-hidden><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>,
  dots: <svg viewBox="0 0 24 24" aria-hidden><circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/></svg>,
};

// Fixed-position popover anchored to a trigger, so it is never clipped by the
// line table's horizontal scroll. Closes on outside click, scroll or resize.
function usePopover(minWidth = 0) {
  const [pos, setPos] = useState(null);
  const anchorRef = useRef(null);
  const popRef = useRef(null);
  const open = !!pos;
  function show() {
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = Math.max(r.width, minWidth);
    const left = Math.min(r.left, window.innerWidth - width - 12);
    const up = r.bottom + 330 > window.innerHeight && r.top > 340;
    setPos({ left, top: up ? r.top - 4 : r.bottom + 4, width, up });
  }
  const close = () => setPos(null);
  const toggle = () => (open ? close() : show());
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (anchorRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      close();
    };
    const onScroll = (e) => { if (!popRef.current?.contains(e.target)) close(); };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  const style = pos ? { left: pos.left, top: pos.top, width: pos.width, transform: pos.up ? "translateY(-100%)" : undefined } : undefined;
  return { open, show, close, toggle, anchorRef, popRef, style };
}

function PopSearch({ value, onChange, placeholder }) {
  return (
    <div className="bc-pop-search">
      {Ico.search}
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoFocus />
    </div>
  );
}

function Highlight({ text, q }) {
  if (!q) return text;
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return text;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

// Vendor picker — search by name, NPWP or vendor code. New vendors are made in
// Vendor Master (production design), not inline on the bill.
function VendorPicker({ id, value, vendors, onChange, onGoToMaster }) {
  const p = usePopover(469);
  const [q, setQ] = useState("");
  const selected = vendors.find((v) => v.id === value);
  const s = q.toLowerCase().trim();
  const list = vendors.filter((v) =>
    !s || v.name.toLowerCase().includes(s) || (v.tax_id || "").toLowerCase().includes(s) || (v.code || "").toLowerCase().includes(s));
  return (
    <>
      <button type="button" id={id} ref={p.anchorRef} className={`bc-input bc-select${p.open ? " open" : ""}`} onClick={p.toggle} aria-haspopup="listbox" aria-expanded={p.open}>
        <span className={selected ? "bc-select-val" : "bc-select-ph"}>{selected ? selected.name : "Select vendor"}</span>
        {Ico.chev}
      </button>
      {p.open && (
        <div ref={p.popRef} className="bc-pop" style={p.style}>
          <PopSearch value={q} onChange={setQ} placeholder="Search name, NPWP, or vendor code" />
          <div className="bc-pop-list">
            {list.length === 0 && <div className="bc-pop-empty">No vendor matches “{q}”</div>}
            {list.map((v) => (
              <button type="button" key={v.id} className={`bc-pop-opt${v.id === value ? " sel" : ""}`}
                onClick={() => { onChange(v.id); p.close(); setQ(""); }}>
                <span className="bc-pop-opt-name"><Highlight text={v.name} q={s} /></span>
                <span className="bc-pop-opt-meta">
                  <span className="bc-tag">{v.pkp === "PKP" ? "PKP" : "Non-PKP"}</span>
                  <span className="bc-dot" />
                  {v.tax_id ? "Has NPWP" : "No NPWP"}
                </span>
              </button>
            ))}
          </div>
          <div className="bc-pop-foot">Add a new vendor? <button type="button" onClick={onGoToMaster}>Go to Vendor Master</button></div>
        </div>
      )}
    </>
  );
}

// Description cell: LineLinkPicker (components/) — an Item, an Asset or free
// text (12 Dec 2026).

const ACCOUNT_GROUPS = { 1: "Assets", 5: "Cost of Goods Sold", 6: "Operating Expenses" };
function AccountPicker({ value, accounts, onChange }) {
  const p = usePopover(360);
  const [q, setQ] = useState("");
  const selected = accounts.find((a) => a.code === value);
  const s = q.toLowerCase().trim();
  const list = accounts.filter((a) => !s || a.code.includes(s) || a.name.toLowerCase().includes(s));
  const groups = [];
  for (const a of list) {
    const g = ACCOUNT_GROUPS[a.code[0]] || "Other";
    const last = groups[groups.length - 1];
    if (last && last.g === g) last.items.push(a); else groups.push({ g, items: [a] });
  }
  return (
    <>
      <button type="button" ref={p.anchorRef} className={`bc-input bc-select${p.open ? " open" : ""}`} onClick={p.toggle}
        title={selected ? `${selected.code} · ${selected.name}` : undefined}>
        {selected
          ? <span className="bc-select-val"><span className="bc-mono-code">{selected.code}</span> · {selected.name}</span>
          : <span className="bc-select-ph">Select account</span>}
        {Ico.chev}
      </button>
      {p.open && (
        <div ref={p.popRef} className="bc-pop" style={p.style}>
          <PopSearch value={q} onChange={setQ} placeholder="Search account" />
          <div className="bc-pop-list">
            {groups.length === 0 && <div className="bc-pop-empty">No account matches “{q}”</div>}
            {groups.map(({ g, items }) => (
              <div key={g}>
                <div className="bc-pop-group">{g}</div>
                {items.map((a) => (
                  <button type="button" key={a.code} className={`bc-pop-opt bc-pop-radio${a.code === value ? " sel" : ""}`}
                    onClick={() => { onChange(a.code); p.close(); setQ(""); }}>
                    <span className="bc-radio" aria-hidden />
                    <span className="bc-mono-code">{a.code}</span>
                    <span>{a.name}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

// "+ Add tax" — checklist of PPN and the withholdings. One PPh per line:
// ticking another withholding replaces the first, so a line is never withheld
// twice.
function TaxPicker({ line, onChange, onGoToSettings }) {
  const p = usePopover(320);
  const has = (k) => (line.taxes || []).includes(k);
  function toggle(k) {
    const t = TAX_BY_KEY[k];
    let next = (line.taxes || []).filter((x) => x !== k);
    if (!has(k)) {
      if (t.kind === "withholding") next = next.filter((x) => TAX_BY_KEY[x]?.kind !== "withholding");
      next = [...next, k];
    }
    const patch = { taxes: next, taxTouched: true };
    if (k === "pph21" && !has(k) && !line.pph21Rate) patch.pph21Rate = PPH21_RATES[0];
    onChange(patch);
  }
  return (
    <div className="bc-taxes">
      {(line.taxes || []).map((k) => (
        <span key={k} className={`bc-tax-chip ${TAX_BY_KEY[k]?.kind === "vat" ? "vat" : "wht"}`}>{taxChipLabel(k, line)}</span>
      ))}
      <button type="button" ref={p.anchorRef} className="bc-add-tax" onClick={p.toggle}>{Ico.plus}Add tax</button>
      {p.open && (
        <div ref={p.popRef} className="bc-pop" style={p.style}>
          <div className="bc-pop-list">
            {LINE_TAXES.map((t) => (
              <label key={t.key} className={`bc-pop-opt bc-pop-check${has(t.key) ? " sel" : ""}`}>
                <input type="checkbox" checked={has(t.key)} onChange={() => toggle(t.key)} />
                <span className="bc-check" aria-hidden>{Ico.check}</span>
                <span className="bc-pop-check-lbl">{t.label}</span>
                {t.key === "pph21" && (
                  <select className="bc-rate-sel" value={line.pph21Rate || ""} disabled={!has("pph21")}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => onChange({ pph21Rate: Number(e.target.value), taxTouched: true })}>
                    <option value="" disabled>00%</option>
                    {PPH21_RATES.map((r) => <option key={r} value={r}>{String(r).replace(".", ",")}%</option>)}
                  </select>
                )}
              </label>
            ))}
          </div>
          <div className="bc-pop-foot">Need to add or edit tax? <button type="button" onClick={onGoToSettings}>Go to Tax Setting</button></div>
        </div>
      )}
    </div>
  );
}

// Amount input: Indonesian grouping while typing, two decimals once you leave.
function MoneyInput({ value, onChange, className = "", placeholder = "000", ...rest }) {
  const [draft, setDraft] = useState(null);
  const shown = draft ?? (value ? fmtMoney(value) : "");
  return (
    <input type="text" inputMode="decimal" className={`bc-input bc-num ${className}`} value={shown} placeholder={placeholder}
      onFocus={() => setDraft(value ? String(value).replace(".", ",") : "")}
      onBlur={() => setDraft(null)}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^\d,]/g, "");
        setDraft(raw);
        onChange(parseFloat(raw.replace(",", ".")) || 0);
      }}
      {...rest} />
  );
}

function FieldMsg({ msg }) {
  if (!msg) return null;
  return <div className={`bc-field-msg ${msg.severity}`}>{msg.text}</div>;
}

// The vendor's invoice as the scan read it — a fixed snapshot, so editing the
// bill never rewrites the source document (the point of checking against it).
function VendorInvoiceDoc({ doc }) {
  const v = doc.vendor;
  return (
    <div className="bc-doc">
      <div className="bc-doc-top">
        <div className="bc-doc-brand">
          <div className="bc-doc-logo">{v.initials || initials(v.name)}</div>
          <div>
            <div className="bc-doc-vname">{v.name}</div>
            <div className="bc-doc-vtag">{v.notes || ""}</div>
          </div>
        </div>
        <div className="bc-doc-titleblock">
          <div className="bc-doc-h">INVOICE</div>
          <div className="bc-doc-no">No. {doc.invNo}</div>
        </div>
      </div>
      <div className="bc-doc-rule" />
      <div className="bc-doc-parties">
        <div>
          <div className="bc-doc-lbl">DITAGIHKAN KEPADA</div>
          <div className="bc-doc-strong">PT Sejahtera Makmur</div>
          <div>Jl. Sudirman No. 99</div>
          <div>Jakarta 10220</div>
          <div>NPWP: 12.345.678.9-000.000</div>
        </div>
        <div>
          <div className="bc-doc-lbl">DARI</div>
          <div className="bc-doc-strong">{v.name}</div>
          <div>{v.address}</div>
          {v.tax_id && <div>NPWP: {v.tax_id}</div>}
        </div>
        <div className="bc-doc-meta">
          <span>Tanggal</span><b>{formatDate(doc.date)}</b>
          <span>Jatuh tempo</span><b>{formatDate(doc.due)}</b>
          {doc.poNo && <><span>No. PO</span><b>{doc.poNo}</b></>}
          <span>Termin</span><b>{v.payment_terms}</b>
        </div>
      </div>
      <table className="bc-doc-table">
        <thead>
          <tr><th>DESKRIPSI</th><th className="r">QTY</th><th className="r">HARGA SATUAN</th><th className="r">DPP</th><th className="r">PPN 11%</th><th className="r">JUMLAH</th></tr>
        </thead>
        <tbody>
          {doc.lines.map((l, i) => (
            <tr key={i}>
              <td><div className="bc-doc-strong">{l.desc}</div>{l.sub && <div className="bc-doc-sub">{l.sub}</div>}</td>
              <td className="r">{l.qty}</td>
              <td className="r">{fmtMoney(l.price)}</td>
              <td className="r">{fmtMoney(l.net)}</td>
              <td className="r">{fmtMoney(l.ppn)}</td>
              <td className="r">{fmtMoney(l.net + l.ppn)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="bc-doc-totals">
        <div className="bc-doc-trow"><span>Subtotal (DPP)</span><span>{fmtMoney(doc.dpp)}</span></div>
        <div className="bc-doc-trow"><span>PPN 11%</span><span>{fmtMoney(doc.ppn)}</span></div>
        <div className="bc-doc-grand"><span>TOTAL (IDR)</span><span>{fmtMoney(doc.total)}</span></div>
        {doc.pph > 0 && (
          <div className="bc-doc-note">Dipotong PPh 23 (2%) atas jasa: Rp {fmtNum(doc.pph)} — dibayar Rp {fmtNum(doc.total - doc.pph)}</div>
        )}
      </div>
      <div className="bc-doc-foot">
        <div>
          <div className="bc-doc-lbl">PEMBAYARAN KE</div>
          {v.banks?.[0] && <><div>Bank {v.banks[0].name}</div><div>No. Rek: {v.banks[0].acc}</div><div>a.n. {v.banks[0].holder}</div></>}
        </div>
        <div>
          <div className="bc-doc-lbl">FAKTUR PAJAK</div>
          <div>{doc.faktur || "—"}</div>
          <div>{v.pkp === "PKP" ? "PKP — PPN dikreditkan" : "Non-PKP"}</div>
        </div>
        <div className="r">
          <div className="bc-doc-lbl">HORMAT KAMI</div>
          <div className="bc-doc-sign">{v.contact}</div>
          <div className="bc-doc-sub">Finance Dept.</div>
        </div>
      </div>
      <div className="bc-doc-fine">Dokumen ini sah tanpa tanda tangan basah · {v.email} · {v.phone}</div>
    </div>
  );
}

export default function BillCreatePage() {
  const navigate = useNavigate();
  const { addBill, bills } = useBills();
  const { vendors } = useVendors();
  const { items: catalogueItems } = useItems();
  // Only Active (approved) products can be put on a bill — Draft / Pending
  // Review / Inactive items are excluded from the line-item picker.
  const billableProducts = useMemo(() => catalogueItems.filter(isUsableInBills), [catalogueItems]);

  const [toast, setToast] = useState("");
  const toastTmr = useRef(null);
  const formScrollRef = useRef(null);

  // ── Form state ──────────────────────────────────────────────────────────
  const [vendorId, setVendorId] = useState("");
  const [invNo, setInvNo] = useState("");
  const [currency, setCurrency] = useState("IDR");
  const [fxRate, setFxRate] = useState(0);
  const [date, setDate] = useState(TODAY_ISO);
  const [due, setDue] = useState(addDays(TODAY_ISO, 30));
  const [postingDate, setPostingDate] = useState(TODAY_ISO);
  const [poNo, setPoNoRaw] = useState("");
  // How the PO got linked: "ocr" (read off the invoice), "po" (Record a bill
  // on the PO), "suggested" or "picked".
  const [poLinkedFrom, setPoLinkedFrom] = useState("");
  const setPoNo = (v) => { setPoNoRaw(v); setPoLinkedFrom("picked"); };
  const [grnNo, setGrnNo] = useState("");
  const [contractNo, setContractNo] = useState("");
  const [items, setItems] = useState(() => [blankLine()]);
  const [fakturNo, setFakturNo] = useState("");
  const [attachments, setAttachments] = useState([]); // { type, name, size, fromOCR }
  const [notes, setNotes] = useState("");

  // Upload → scan → auto-fill. The upload box sits on top of the form (the
  // production design has no entry popup); manual fields stay usable.
  const [upload, setUpload] = useState(null);         // { name, size, pct, phase }
  const [aiFilled, setAiFilled] = useState(false);
  const [sourceDoc, setSourceDoc] = useState(null);   // the scanned invoice
  const [previewOpen, setPreviewOpen] = useState(true);
  const [previewTab, setPreviewTab] = useState(0);

  // Exceptions: OCR confidence per field, what the user resolved, the
  // no-document justification, and whether Submit was tried.
  const [ocrConfidence, setOcrConfidence] = useState({}); // { invNo:'red', date:'yellow' }
  const [resolvedFx, setResolvedFx] = useState({});
  const [noDocOpen, setNoDocOpen] = useState(false);
  const [noDocJustification, setNoDocJustification] = useState("");
  const [attnOpen, setAttnOpen] = useState(true);
  const [submitTried, setSubmitTried] = useState(false);

  // Purchase orders (8 Dec 2026): the PO picker, "Record a bill" from a PO
  // (?po=…), and the company's rule for bills without a PO.
  const { pos, poByNo, requirement: poRule, matchTolerance } = usePurchaseOrders();
  const [searchParams] = useSearchParams();

  const vendor = useMemo(() => vendors.find((v) => v.id === vendorId), [vendors, vendorId]);
  // Vendor Master (12 Dec 2026): only Active vendors can be billed; Draft and
  // Inactive ones stay in Master Data. The current pick stays listed so a PO
  // or OCR prefill never shows an empty field.
  const pickableVendors = useMemo(() => vendors.filter((v) => v.status === "active" || v.id === vendorId), [vendors, vendorId]);
  const { vendorCategories } = useModuleSettings();
  // Where a line starts when the vendor has no history: its category's default
  // account (Settings → Payables → Vendor categories), else the company's
  // (seed/defaultAccounts.js).
  const fallbackAcct = vendorCategories.find((c) => c.key === vendor?.category)?.defaultAccount || DEFAULT_ACCOUNTS.billExpense;
  // The picker offers the curated list plus the fallback, wherever Settings put it.
  // Asset Register lines book to their category's asset account, so those
  // accounts are on the picker too.
  const pickerAccounts = useMemo(() => {
    const base = EXPENSE_ACCOUNTS.some((a) => a.code === fallbackAcct) || !COA_BY_CODE[fallbackAcct]
      ? EXPENSE_ACCOUNTS
      : [...EXPENSE_ACCOUNTS, { code: fallbackAcct, name: COA_BY_CODE[fallbackAcct].name }];
    const extra = [...new Set(ASSET_LINE_CATEGORIES.map((c) => c.acct))]
      .filter((code) => COA_BY_CODE[code] && !base.some((a) => a.code === code))
      .map((code) => ({ code, name: COA_BY_CODE[code].name }));
    return [...base, ...extra].sort((a, b) => a.code.localeCompare(b.code));
  }, [fallbackAcct]);
  const { assets: registerAssets, addAsset: addRegisterAsset, addBill: attachBillToAsset } = useAssets();

  // Per-row account suggestions (Tier 1/2/3). No chip in the production
  // design: the suggestion is the account a new line starts on, and a weak
  // one raises an advisory.
  const itemSuggestions = useMemo(
    // A line linked to an Item or Asset takes its account from Master Data, so
    // there is no guess to flag.
    () => items.map((it) => (it.desc && !it.itemId && !it.assetId && !it.assetCategory ? suggestAccount(it.desc, vendor, bills) : null)),
    [items, vendor, bills],
  );
  const defaultNewRowAcct = useMemo(() => {
    const s = suggestAccount("", vendor, bills);
    return s?.acct || fallbackAcct;
  }, [vendor, bills, fallbackAcct]);

  // Vendor cascade — due date from payment terms, and the taxes each line
  // starts with (PPN for a PKP vendor; the vendor's PPh on service lines).
  // Lines whose taxes the user set are left alone.
  const prevVendorIdRef = useRef(null);
  useEffect(() => {
    if (prevVendorIdRef.current === vendorId) return;
    prevVendorIdRef.current = vendorId;
    setResolvedFx({});
    if (!vendor) return;
    setDue(addDays(date, termDays(vendor.payment_terms)));
    setItems((p) => p.map((it) => ({
      ...it,
      acct: it.acct || defaultNewRowAcct,
      taxes: it.taxTouched ? it.taxes : defaultTaxes(vendor, it.kind),
    })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendor, vendorId]);

  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 2200);
  }

  // Simulated upload + OCR. Phase F replaces this with the real file and
  // extraction service.
  function startUpload() {
    setUpload({ name: "invoice.pdf", size: "1 MB", pct: 0, phase: "upload" });
    setTimeout(() => setUpload((u) => u && { ...u, pct: 50 }), 500);
    setTimeout(() => setUpload((u) => u && { ...u, pct: 100 }), 1100);
    setTimeout(() => setUpload((u) => u && { ...u, phase: "read" }), 1400);
    setTimeout(() => prefillFromOcr(), 2900);
  }

  function prefillFromOcr() {
    const v = vendors.find((x) => x.id === OCR_SAMPLE.vendorId);
    const lines = OCR_SAMPLE.lines.map((l) => ({ ...blankLine(), ...l, taxTouched: true }));
    const calcs = lines.map(lineCalc);
    const dueIso = addDays(OCR_SAMPLE.date, termDays(v?.payment_terms));
    setVendorId(OCR_SAMPLE.vendorId);
    setInvNo("");                        // the scan couldn't read the invoice number (red)
    setDate(OCR_SAMPLE.date);
    setPostingDate(OCR_SAMPLE.date);
    setCurrency("IDR");
    setItems(lines);
    setFakturNo(OCR_SAMPLE.faktur);
    // The PO number read off the invoice links itself when it's one of this
    // vendor's open POs; otherwise it stays as typed and the picker says so.
    const ocrPo = poByNo(OCR_SAMPLE.poNo);
    if (ocrPo && ocrPo.vendor === OCR_SAMPLE.vendorId && effectiveStatus(ocrPo, poBilling(ocrPo, bills)) === "open") {
      setPoNo(ocrPo.poNo);
      setPoLinkedFrom("ocr");
    } else if (OCR_SAMPLE.poNo) {
      setPoNo(OCR_SAMPLE.poNo);
      setPoLinkedFrom("ocr");
    }
    setAttachments([{ type: "invoice", name: "invoice.pdf", size: "1 MB", fromOCR: true }]);
    setSourceDoc({
      vendor: v, invNo: OCR_SAMPLE.invNo, date: OCR_SAMPLE.date, due: dueIso, faktur: OCR_SAMPLE.faktur, poNo: OCR_SAMPLE.poNo || "",
      lines: lines.map((l, i) => ({ ...l, net: calcs[i].net, ppn: calcs[i].ppn })),
      dpp: calcs.reduce((s, c) => s + c.net, 0),
      ppn: calcs.reduce((s, c) => s + c.ppn, 0),
      total: calcs.reduce((s, c) => s + c.lineTotal, 0),
      pph: calcs.reduce((s, c) => s + c.pph, 0),
    });
    // Simulated extraction confidence: invoice number unreadable (red →
    // blocking), invoice date read with low confidence (yellow → review).
    setOcrConfidence({ invNo: "red", date: "yellow" });
    setResolvedFx({});
    setAiFilled(true);
    setPreviewOpen(true);
    setPreviewTab(0);
    setUpload(null);
  }

  // ── Totals ──────────────────────────────────────────────────────────────
  // In the bill's currency for the form; converted to IDR (the ledger's
  // currency) for the record, the checks and the journal.
  const calcs = useMemo(() => items.map(lineCalc), [items]);
  const grossSum = calcs.reduce((s, c) => s + c.gross, 0);
  const discSum = calcs.reduce((s, c) => s + c.disc, 0);
  const dppF = calcs.reduce((s, c) => s + c.net, 0);
  const ppnF = calcs.reduce((s, c) => s + c.ppn, 0);
  const totalF = dppF + ppnF;
  const pphByF = {};
  for (const c of calcs) for (const [k, a] of Object.entries(c.pphBy)) pphByF[k] = (pphByF[k] || 0) + a;
  const pphF = calcs.reduce((s, c) => s + c.pph, 0);
  const netPayableF = totalF - pphF;

  const isIdr = currency === "IDR";
  const rate = isIdr ? 1 : Number(fxRate) || 0;
  const toIdr = (n) => Math.round(n * rate);
  const lineNetIdr = calcs.map((c) => toIdr(c.net));
  const dpp = lineNetIdr.reduce((s, n) => s + n, 0);
  const ppn = toIdr(ppnF);
  const total = dpp + ppn;
  const pph = toIdr(pphF);
  const netPayable = total - pph;
  const ppnPct = TAX_BY_KEY.ppn.pct();

  // ── Purchase order link ─────────────────────────────────────────────────
  const openPosForVendor = useMemo(
    () => pos.filter((p) => p.vendor === vendorId && effectiveStatus(p, poBilling(p, bills)) === "open"),
    [pos, vendorId, bills],
  );
  const linkedPo = poNo ? poByNo(poNo) : null;
  const linkedBilling = linkedPo ? poBilling(linkedPo, bills) : null;
  // Only a PO that exists in Klay counts — a number read off the invoice that
  // matches nothing does not satisfy the rule.
  const poCheck = poCheckForBill({ vendor: vendorId, dpp, poNo: linkedPo ? poNo : "" }, poRule);
  const poBlocks = !!vendorId && poCheck.applies && poCheck.blocks;
  const poWarns = !!vendorId && poCheck.applies && poCheck.mode === "warn";

  // ── PO–Invoice Matching (9 Dec 2026) ────────────────────────────────────
  // Each line paired with a PO line and checked against what's left on it;
  // docs/research/po-invoice-matching §6. Compared on DPP in IDR.
  const matchLines = items.map((it, i) => ({ ...it, net: lineNetIdr[i], ppn: toIdr(calcs[i].ppn) }));
  const match = linkedPo ? matchBill({ billId: null, billLines: matchLines, po: linkedPo, bills, tolerance: matchTolerance }) : null;
  const poSuggestions = vendorId && !poNo ? suggestPos(matchLines, openPosForVendor, (p) => poBilling(p, bills).remaining, dpp) : [];
  function setLinePairing(i, value) {
    if (value === "__not") updateRow(i, { notOnPo: true, poLineId: undefined });
    else if (value === "__extra") updateRow(i, { notOnPo: false, poLineId: "none" });
    else updateRow(i, { notOnPo: false, poLineId: value });
  }
  function linkSuggested(po) { setPoNoRaw(po.poNo); setPoLinkedFrom("suggested"); }

  // "Create New Bill" on a vendor in Master Data lands here with ?vendor=… —
  // the vendor is picked; a ?po=… link below still wins.
  useEffect(() => {
    const vid = searchParams.get("vendor");
    if (vid && !searchParams.get("po") && vendors.some((v) => v.id === vid && v.status === "active")) setVendorId(vid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Record a bill" on a PO lands here with ?po=… — vendor, PO and lines
  // come from the PO; the user checks them against the vendor's invoice.
  useEffect(() => {
    const po = poByNo(searchParams.get("po") || "");
    if (!po) return;
    setVendorId(po.vendor);
    setPoNoRaw(po.poNo);
    setPoLinkedFrom("po");
    // What's left on each PO line, paired to it (PO–Invoice Matching): an
    // item line by the qty left, a service line by the amount left. Bills
    // waiting for approval already hold their share.
    const { rows } = poLineBilling(po, bills);
    const open = rows.filter((r) => r.left > 0);
    setItems((open.length ? open : rows).map((r) => {
      const l = r.line;
      const untouched = r.billed + r.awaiting === 0;
      const unit = Math.round(poLineNet(l) / (Number(l.qty) || 1));
      return {
        ...blankLine(l.account || defaultNewRowAcct),
        desc: l.desc,
        ...carryLink(l),
        poLineId: l.id,
        ...(untouched
          ? { qty: Number(l.qty) || 1, price: unit }
          : r.mode === "item" ? { qty: Math.max(0, r.leftQty), price: unit } : { qty: 1, price: Math.max(0, r.left) }),
      };
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Duplicate detection (PRD Zone 8) ────────────────────────────────────
  // Same vendor + exact invoice number; else same vendor + near-identical
  // amount (±10%) within 60 days.
  const duplicateMatch = useMemo(() => {
    if (!vendor) return null;
    const inv = invNo.trim().toLowerCase();
    const vendorBills = bills.filter((b) => b.vendor === vendor.id);
    if (inv && inv !== "—") {
      const exact = vendorBills.find((b) => (b.invNo || "").trim().toLowerCase() === inv);
      if (exact) return { bill: exact, reason: "same invoice number" };
    }
    if (total > 0) {
      const near = vendorBills.find(
        (b) => b.total && Math.abs(b.total - total) / b.total <= 0.1 && Math.abs(daysBetween(b.date, date)) <= 60,
      );
      if (near) return { bill: near, reason: "near-identical amount within 60 days" };
    }
    return null;
  }, [vendor, invNo, total, date, bills]);

  // ── Amount variance detection (PRD Zone 7) ──────────────────────────────
  // >15% off the vendor's rolling 6-month average; needs ≥3 prior invoices.
  const variance = useMemo(() => {
    if (!vendor || total <= 0) return null;
    const anchor = date || TODAY_ISO;
    const windowStart = addDays(anchor, -183);
    const priors = bills.filter(
      (b) => b.vendor === vendor.id && b.total > 0 && b.date >= windowStart && b.date <= anchor,
    );
    if (priors.length < 3) return null;
    const avg = priors.reduce((s, b) => s + b.total, 0) / priors.length;
    const deviation = (total - avg) / avg;
    if (Math.abs(deviation) <= 0.15) return null;
    return { avg, deviation, multiple: total / avg, count: priors.length };
  }, [vendor, total, date, bills]);
  // The line the variance message sits on: the biggest one.
  const varianceLine = variance ? calcs.reduce((best, c, i) => (c.net > calcs[best].net ? i : best), 0) : -1;

  // ── Line handlers ───────────────────────────────────────────────────────
  function addRow() {
    setItems((p) => [...p, { ...blankLine(defaultNewRowAcct), taxes: defaultTaxes(vendor, null) }]);
  }
  function updateRow(i, patch) { setItems((p) => p.map((it, idx) => (idx === i ? { ...it, ...patch } : it))); }
  function delRow(i) { setItems((p) => (p.length > 1 ? p.filter((_, idx) => idx !== i) : [blankLine(defaultNewRowAcct)])); }

  // Picking a catalogue item COPIES its purchase price and inventory account
  // onto the line (Item Master PRD §0.2): editing the item later never
  // restates this bill. It is the purchase price, not a stock cost.
  function onPickProduct(i, p) {
    const kind = p.item_type === "service" ? "service" : "product";
    const invAcct = ITEM_CATEGORY_ACCOUNTS[p.category]?.inventory;
    setItems((prev) => prev.map((it, idx) => {
      if (idx !== i) return it;
      // itemId keeps the link to Item Master, so the item shows where it was billed.
      const next = { ...it, ...itemLink(p), desc: p.name, price: p.purchase_price || 0, kind, kindLabel: ITEM_KIND_LABEL[p.item_type] || "" };
      if (invAcct && pickerAccounts.some((a) => a.code === invAcct)) next.acct = invAcct;
      if (!it.taxTouched) next.taxes = defaultTaxes(vendor, kind);
      return next;
    }));
  }
  // An Asset Register line: a new asset of a category, or more cost on an
  // existing one. It books to the category's asset account.
  function onPickAsset(i, link) {
    const asset = link.assetId ? registerAssets.find((a) => a.id === link.assetId) : null;
    const acct = assetAccountFor({ assetCategory: link.assetCategory, asset });
    setItems((prev) => prev.map((it, idx) => {
      if (idx !== i) return it;
      const next = { ...it, ...assetLink(link), kind: "product", kindLabel: "" };
      // Text that was only a search for the asset becomes its name.
      if (asset && (!it.desc || it.itemId || asset.name.toLowerCase().includes(it.desc.trim().toLowerCase()))) next.desc = asset.name;
      if (acct) next.acct = acct;
      if (!it.taxTouched) next.taxes = defaultTaxes(vendor, "product");
      return next;
    }));
  }
  function onRowText(i, value) {
    const p = billableProducts.find((x) => x.name.toLowerCase() === value.trim().toLowerCase());
    if (p) { onPickProduct(i, p); return; }
    updateRow(i, { desc: value, kindLabel: "", itemId: undefined });
  }

  // ── Attachments ─────────────────────────────────────────────────────────
  const hasType = (t) => attachments.some((a) => a.type === t);
  const hasInvoice = hasType("invoice");
  function addAttach(type) {
    const t = ATTACH_TYPES.find((a) => a.key === type);
    const n = attachments.filter((a) => a.type === type).length;
    const name = n ? t.file.replace(".pdf", `-${n + 1}.pdf`) : t.file;
    setAttachments((p) => [...p, { type, name, size: "1 MB", fromOCR: false }]);
    setPreviewOpen(true);
  }
  function delAttach(i) {
    const a = attachments[i];
    setAttachments((p) => p.filter((_, idx) => idx !== i));
    if (a?.fromOCR) setSourceDoc(null);
    setPreviewTab(0);
  }

  // Document Preview tabs: each attached file, plus the linked PO.
  const previewTabs = [
    ...attachments.map((a) => ({ key: `a-${a.name}`, label: a.name, attach: a })),
    ...(linkedPo ? [{ key: "po", label: "purchase-order.pdf", po: linkedPo }] : []),
  ];
  const showPreview = previewOpen && previewTabs.length > 0;
  const activeTab = previewTabs[Math.min(previewTab, previewTabs.length - 1)];

  // GL preview — same generator as Bill Detail, in IDR.
  const previewBill = useMemo(() => ({
    total, dpp, ppn, pph23: pph,
    vendorName: vendor?.name || "",
    items: items.map((it, i) => ({
      desc: it.desc, qty: it.qty, price: it.price,
      subtotal: lineNetIdr[i],
      acct: it.acct,
      acctName: pickerAccounts.find((a) => a.code === it.acct)?.name || "",
    })).filter((it) => it.subtotal > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [total, dpp, ppn, pph, vendor, items, pickerAccounts, rate]);

  const { lines: jeLines, totalDr, totalCr, balanced } = useMemo(
    () => previewJournalLines(previewBill, vendor),
    [previewBill, vendor],
  );

  // ── Exception engine ────────────────────────────────────────────────────
  // One list, shown as "Needs Your Attention" cards, with a message under the
  // field each one is about. Blocking = locate; Need Review / Advisory =
  // Resolve (acknowledge) or locate.
  const flagDraft = useMemo(() => ({
    id: "DRAFT",
    vendor: vendor?.id,
    vendorName: vendor?.name,
    poNo: poNo || "—",
    invNo: invNo || "—",
    date, due,
    dpp, ppn, pph23: pph, total,
    grn: grnNo ? "recorded" : "none",
    approval: "draft",
    anomalies: [],
    audit: [{ date }],
    items: items.map((it) => ({
      desc: it.desc,
      ...carryLink(it),
      acct: it.acct,
      acctName: (pickerAccounts.find((a) => a.code === it.acct) || {}).name,
    })),
  }), [vendor, poNo, grnNo, invNo, date, due, dpp, ppn, pph, total, items, pickerAccounts]);

  const exceptions = useMemo(() => {
    const list = [];
    // Blocking — must be fixed before submit
    if (!vendor)
      list.push({ id: "no-vendor", severity: "blocking", field: "vendor", title: "Vendor not set", detail: "Select the vendor this invoice is from." });
    if (total <= 0)
      list.push({ id: "no-items", severity: "blocking", field: "items", title: "No line items", detail: "Add at least one line item with an amount." });
    if (ocrConfidence.invNo === "red" && !invNo.trim())
      list.push({ id: "ocr-invno", severity: "blocking", field: "invNo", title: "Invoice number couldn't be read", detail: "The scan was unreadable here — type the vendor's invoice number." });
    if (!isIdr && !rate)
      list.push({ id: "no-fx-rate", severity: "blocking", field: "fxRate", title: "Exchange rate missing", detail: `Enter the rate used to convert this ${currency} bill to IDR.` });
    if (total > 0 && !balanced)
      list.push({ id: "gl-unbalanced", severity: "blocking", field: "gl", title: "Journal entry is out of balance", detail: "Debits and credits don't match — check the line items and tax." });
    // Need Review — resolve or fix
    if (duplicateMatch)
      list.push({ id: "duplicate", severity: "review", field: "invNo", title: "Possible duplicate", detail: `Invoice ${duplicateMatch.bill.invNo} from ${vendor?.name} for IDR ${fmtMoney(duplicateMatch.bill.total)} already exists (${duplicateMatch.reason}).` });
    if (variance)
      list.push({ id: "variance", severity: "review", field: "price", title: "Amount looks unusual", detail: `IDR ${fmtMoney(total)} is ${variance.deviation > 0 ? `${variance.multiple.toFixed(1)}× higher` : `${(1 / variance.multiple).toFixed(1)}× lower`} than this vendor's typical invoice (avg IDR ${fmtMoney(Math.round(variance.avg))} across ${variance.count} bills).` });
    if (!hasInvoice)
      list.push({ id: "no-document", severity: "review", field: "attachments", title: "No invoice attached", detail: "Attach the vendor's invoice, or record why there isn't one." });
    if (ocrConfidence.date === "yellow")
      list.push({ id: "ocr-date", severity: "review", field: "date", title: "Invoice date read with low confidence", detail: "Confirm the invoice date matches the document." });
    // Advisory — acknowledge
    if (vendor && vendor.health && vendor.health !== "healthy")
      list.push({ id: "pph-health", severity: "advisory", field: "vendor", title: "PPh classification may be outdated", detail: `Verify ${vendor.name}'s withholding setup before posting.` });
    if (itemSuggestions.some((s) => s && (s.tier === 2 || s.tier === 3)))
      list.push({ id: "low-conf-acct", severity: "advisory", field: "items", title: "Account chosen from a weak signal", detail: "One or more accounts came from a description or category guess, not this vendor's history." });

    // Canonical review-flag engine — the same Vendor / Transaction-risk / Tax
    // checks that gate Bill Detail. Time-based monitors and post-submission
    // flags are skipped at create; duplicate / price anomaly are handled above.
    if (vendor) {
      const FIELD = { Vendor: "vendor", Tax: "items", Documents: "attachments", "Transaction risk": "items", Workflow: "items" };
      const SKIP = new Set(["approval_stalled", "period_locked", "missing_document", "duplicate", "price_anomaly"]);
      for (const f of computeBillFlags(flagDraft, vendor, { autoAssignLateBills: true })) {
        if (f.side || SKIP.has(f.key)) continue;
        list.push({ id: `eng-${f.key}`, severity: f.severity.toLowerCase(), field: FIELD[f.category] || "items", title: f.label, detail: f.message });
      }
    }
    // PO match differences don't stop Submit: the bill goes for review with
    // them, and someone who can approve POs accepts each one (or the PO is
    // updated) before the bill can be approved.
    if (match) {
      for (const x of match.issues) {
        list.push({ id: `match-${x.key}`, match: true, severity: "review", field: "items", title: x.label, detail: x.kind === "extra"
          ? `${x.message} Pair it with a PO line or add it to the PO first — or submit, and a PO approver approves the line like a bill without a PO.`
          : x.kind === "cost"
            ? `${x.message} You can still submit — a PO approver accepts it on the bill.`
            : `${x.message} You can still submit — a PO approver accepts it on the bill, or fix the line.` });
      }
    }
    return list;
  }, [vendor, invNo, date, total, hasInvoice, balanced, duplicateMatch, variance, ocrConfidence, itemSuggestions, flagDraft, isIdr, rate, currency, match]);

  const ackable = (sev) => sev === "review" || sev === "advisory";
  const SEV_RANK = { blocking: 3, review: 2, advisory: 1 };
  const activeExceptions = exceptions
    .filter((e) => !(ackable(e.severity) && resolvedFx[e.id]))
    .sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity]);
  // The empty form isn't an error: checks show once there's something to
  // check (a vendor, a scan) or Submit was tried.
  const showChecks = submitTried || aiFilled || !!vendorId;
  const visibleExceptions = showChecks ? activeExceptions : [];

  const fieldMsgs = useMemo(() => {
    const m = {};
    for (const e of visibleExceptions) {
      if (!e.field || (m[e.field] && SEV_RANK[m[e.field].severity] >= SEV_RANK[e.severity])) continue;
      m[e.field] = { severity: e.severity, text: e.title };
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleExceptions.map((e) => e.id).join("|")]);
  const flagCls = (field) => (fieldMsgs[field] ? ` is-${fieldMsgs[field].severity}` : "");

  function resolveFx(e) {
    if (e.id === "no-document") { setNoDocOpen(true); return; }
    setResolvedFx((r) => ({ ...r, [e.id]: true }));
  }
  function focusFx(field) {
    const el = document.querySelector(`[data-fx="${field}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const inp = el.querySelector("input, select, textarea, button");
    if (inp) setTimeout(() => inp.focus(), 320);
  }

  // ── Save ────────────────────────────────────────────────────────────────
  // The record is in IDR (the entity's functional currency); a foreign-
  // currency bill keeps its currency, rate and original total.
  function buildDraft(approval) {
    if (!vendor) return null;
    const lines = items.map((it, i) => ({ it, c: calcs[i], netIdr: lineNetIdr[i], ml: match?.lines[i] })).filter(({ it, c }) => it.desc || c.gross > 0);
    const wht = Object.keys(pphByF);
    return {
      vendor:            vendor.id,
      vendorName:        vendor.name,
      initials:          vendor.initials || initials(vendor.name),
      poNo,
      invNo,
      date,
      due,
      postingDate,
      grnNo,
      contractNo,
      fakturNo,
      currency,
      fxRate:            rate,
      ...(isIdr ? {} : { fcyTotal: totalF }),
      keterangan:        notes,
      dpp,
      ppn,
      ppnRate:           ppn > 0 ? ppnPct / 100 : 0,
      pph23:             pph,
      ...(wht.length === 1 && wht[0] !== "pph21" ? { pphRate: linePct(wht[0], {}) / 100 } : {}),
      total,
      sisa:              total,
      netPayable,
      approval,
      grn:               grnNo ? "recorded" : "none",   // no receipt check in the MVP (2-way match)
      attachments:       attachments.map((a) => ({ type: a.type, name: a.name, size: a.size })),
      no_document_flag:          !hasInvoice,
      no_document_justification: !hasInvoice ? noDocJustification.trim() : "",
      items: lines.map(({ it, c, netIdr, ml }) => ({
        desc:     it.desc,
        ...carryLink(it),
        // The PO line it was matched to, kept so the match doesn't drift.
        ...(ml?.role === "paired" ? { poLineId: ml.poLineId } : ml?.role === "notOnPo" ? { notOnPo: true } : ml?.role === "extra" ? { poLineId: "none" } : {}),
        kind:     it.kind || undefined,
        qty:      it.qty,
        price:    it.price,
        discount: it.discount || 0,
        subtotal: netIdr,
        taxes:    it.taxes,
        ppnRate:  c.ppn > 0 ? ppnPct / 100 : 0,
        ppn:      toIdr(c.ppn),
        pph:      toIdr(c.pph),
        lineTotal: netIdr + toIdr(c.ppn),
        acct:     it.acct,
        acctName: pickerAccounts.find((a) => a.code === it.acct)?.name || "",
      })),
      fromAI: aiFilled,
    };
  }

  const canSaveDraft = !!vendor && total > 0;   // drafts allow open exceptions
  const submitBlockers = activeExceptions.filter((e) => !e.match);
  const canSubmit = canSaveDraft && submitBlockers.length === 0 && !poBlocks;

  // Asset Register link on submit: a "New asset" line becomes a Draft asset
  // (nothing depreciates until Finance completes and saves it); an "Add to"
  // line attaches this bill to that asset. Drafts of the bill register nothing.
  function registerAssetLines(rec) {
    if (!rec) return 0;
    let n = 0;
    const po = pos.find((p) => p.poNo === rec.poNo);
    (rec.items || []).forEach((l, idx) => {
      const entry = { bill_id: rec.id, line_no: idx + 1, desc: l.desc, date: rec.date, amount: l.subtotal };
      if (l.assetId) { if (attachBillToAsset(l.assetId, entry)?.ok) n += 1; return; }
      if (!l.assetCategory) return;
      addRegisterAsset({
        name: l.desc, category: l.assetCategory, type: ASSET_CATEGORIES[l.assetCategory]?.type || "fixed_asset",
        first_value: l.subtotal, acquisition_date: rec.date, lifecycle: "draft",
        bills: [entry], source_bill_id: rec.id, po_id: po?.id || null, actor: "Sarah Wijaya",
      });
      n += 1;
    });
    return n;
  }

  function onSaveDraft() {
    const draft = buildDraft("draft");
    if (!draft) { showToast("Pick a vendor first"); return; }
    if (total <= 0) { showToast("Add at least 1 item"); return; }
    addBill(draft);
    showToast("Draft saved");
    setTimeout(() => navigate("/bills"), 600);
  }

  function onSubmitForReview() {
    if (!canSubmit) {
      setSubmitTried(true);
      setAttnOpen(true);
      formScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      showToast(poBlocks && submitBlockers.length === 0 ? "Link a purchase order first" : "Resolve the exceptions first");
      return;
    }
    const draft = buildDraft("review");
    const rec = addBill(draft);
    const registered = registerAssetLines(rec);
    setNoDocOpen(false);
    showToast(registered ? `Bill submitted for review · ${registered} line${registered === 1 ? "" : "s"} in Asset Register` : "Bill submitted for review");
    setTimeout(() => navigate("/bills"), 700);
  }

  function confirmNoDoc() {
    if (noDocJustification.trim().length < 3) return;
    setResolvedFx((r) => ({ ...r, "no-document": true }));
    setNoDocOpen(false);
  }

  const cur = currency;
  const apAcct = COA_BY_CODE[DEFAULT_ACCOUNTS.ap];

  return (
    <div className="bd-page bc-page">
      {/* ── Header ─────────────────────────────────────────────────── */}
      <div className="bc-head">
        <button type="button" className="bc-back" onClick={() => navigate("/bills")}>{Ico.back}Back to bills</button>
        <div className="bc-title">
          {vendor ? (
            <>
              <span>{vendor.name}</span>
              {totalF > 0 && <><span className="bc-title-dot" aria-hidden>•</span><span className="bc-title-amt">{cur} {fmtMoney(totalF)}</span></>}
            </>
          ) : "Create New Bill"}
          {!showPreview && previewTabs.length > 0 && (
            <button type="button" className="bc-show-preview" onClick={() => setPreviewOpen(true)}>{Ico.file}Show document preview</button>
          )}
        </div>
      </div>

      <div className={`bc-body${showPreview ? " split" : ""}`}>
        <div className="bc-form-scroll" ref={formScrollRef}>
          <div className="bc-form">
            {/* Upload — the primary way in; manual entry stays open below. */}
            {!hasInvoice && !upload && (
              <div className="bc-upload">
                <div className="bc-upload-ico">{Ico.upload}</div>
                <div className="bc-upload-txt">
                  <div className="bc-upload-title">Upload the invoice to auto-fill this bill</div>
                  <div className="bc-upload-sub">PDF (.pdf), PNG (.png), JPG (.jpg), or HEIC (.heic)<span className="bc-dot" />Max 20 MB</div>
                </div>
                <button type="button" className="bc-btn primary" onClick={startUpload}>{Ico.folder}Browse Files</button>
              </div>
            )}
            {upload && (
              <div className="bc-uploading">
                <div className="bc-uploading-row">
                  <span className="bc-spinner" aria-hidden />
                  <span className="bc-uploading-lbl">{upload.phase === "read" ? "Reading the invoice…" : "Uploading file…"}</span>
                  <span className="bc-uploading-pct">{upload.phase === "read" ? "" : `${upload.pct}%`}</span>
                </div>
                <div className="bc-progress"><div className={`bc-progress-fill${upload.phase === "read" ? " indeterminate" : ""}`} style={{ width: `${upload.pct}%` }} /></div>
                <div className="bc-uploading-file">{upload.name}<span className="bc-dot" />{upload.size}</div>
              </div>
            )}

            {aiFilled && (
              <div className="bc-banner">
                {Ico.info}
                <div>
                  <div className="bc-banner-title">Auto-filled from the uploaded invoice</div>
                  <div className="bc-banner-sub">Review each field below before submitting — flagged fields will surface on the Bill Detail page after submit.</div>
                </div>
              </div>
            )}

            {/* Needs Your Attention */}
            {visibleExceptions.length > 0 && (
              <div className="bc-attn">
                <button type="button" className="bc-attn-head" onClick={() => setAttnOpen((o) => !o)} aria-expanded={attnOpen}>
                  <span className="bc-attn-title">{Ico.danger}Needs Your Attention</span>
                  <span className="bc-attn-count">{visibleExceptions.length}</span>
                  <span className={`bc-attn-chev${attnOpen ? "" : " folded"}`}>{Ico.chevUp}</span>
                </button>
                {attnOpen && (
                  <div className="bc-attn-list">
                    {visibleExceptions.map((e) => (
                      <div key={e.id} className={`bc-attn-item ${e.severity}`}>
                        <div className="bc-attn-body">
                          <div className="bc-attn-line">
                            <span className={`bc-sev ${e.severity}`}>{e.severity === "blocking" ? "Blocking" : e.severity === "review" ? "Need Review" : "Advisory"}</span>
                            <span className="bc-attn-name">{e.title}</span>
                          </div>
                          <div className="bc-attn-detail">{e.detail}</div>
                        </div>
                        <div className="bc-attn-actions">
                          {e.match && <span className="bc-attn-tag">PO match</span>}
                          {ackable(e.severity) && !e.match && (
                            <button type="button" className="bc-btn outline sm" onClick={() => resolveFx(e)}>{Ico.check}Resolve</button>
                          )}
                          {e.field && e.field !== "gl" && (
                            <button type="button" className="bc-btn primary sm icon" onClick={() => focusFx(e.field)} title="Go to the field" aria-label="Go to the field">{Ico.search}</button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Bill Information */}
            <section className="bc-card">
              <h3 className="bc-card-title">Bill Information</h3>
              <div className="bc-grid3">
                <div className={`bc-fld${flagCls("vendor")}`} data-fx="vendor">
                  <label htmlFor="bc-vendor">Vendor</label>
                  <VendorPicker id="bc-vendor" value={vendorId} vendors={pickableVendors} onChange={setVendorId} onGoToMaster={() => navigate("/vendors/new")} />
                  <FieldMsg msg={fieldMsgs.vendor} />
                </div>
                <div className={`bc-fld${flagCls("invNo")}`} data-fx="invNo">
                  <label htmlFor="bc-invno">Invoice Number</label>
                  <input id="bc-invno" className="bc-input bc-mono" type="text" value={invNo} placeholder="000"
                    onChange={(e) => { setInvNo(e.target.value); if (ocrConfidence.invNo) setOcrConfidence((c) => ({ ...c, invNo: undefined })); }} />
                  <FieldMsg msg={fieldMsgs.invNo} />
                </div>
                <div className="bc-fld">
                  <label htmlFor="bc-cur">Currency</label>
                  <div className="bc-native-sel">
                    <select id="bc-cur" className="bc-input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                      {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    {Ico.chev}
                  </div>
                </div>
                <div className={`bc-fld${flagCls("date")}`} data-fx="date">
                  <label htmlFor="bc-date">Invoice Date</label>
                  <input id="bc-date" className="bc-input bc-mono" type="date" value={date}
                    onChange={(e) => {
                      const v = e.target.value;
                      setPostingDate((p) => (p === date ? v : p));
                      setDate(v);
                      if (ocrConfidence.date) setOcrConfidence((c) => ({ ...c, date: undefined }));
                    }} />
                  <FieldMsg msg={fieldMsgs.date} />
                </div>
                <div className="bc-fld">
                  <label htmlFor="bc-due">Payment Due Date</label>
                  <input id="bc-due" className="bc-input bc-mono" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
                </div>
                <div className="bc-fld">
                  <label htmlFor="bc-post">Posting Date</label>
                  <input id="bc-post" className="bc-input bc-mono" type="date" value={postingDate} onChange={(e) => setPostingDate(e.target.value)} />
                </div>
                {!isIdr && (
                  <div className={`bc-fld${flagCls("fxRate")}`} data-fx="fxRate">
                    <label htmlFor="bc-fx">Exchange Rate</label>
                    <MoneyInput id="bc-fx" value={fxRate} onChange={setFxRate} className="bc-left" />
                    {fieldMsgs.fxRate ? <FieldMsg msg={fieldMsgs.fxRate} /> : <div className="bc-help">Enter the exchange rate used to convert this bill to IDR</div>}
                  </div>
                )}
              </div>
            </section>

            {/* References */}
            <section className="bc-card">
              <h3 className="bc-card-title">References</h3>
              <div className="bc-grid3">
                <div className="bc-fld">
                  <label htmlFor="bc-po">Purchase Order <span className="bc-opt">optional</span></label>
                  <div className="bc-native-sel">
                    <select id="bc-po" className={`bc-input${poNo ? " bc-mono" : ""}`} value={poNo} onChange={(e) => setPoNo(e.target.value)} disabled={!vendorId}
                      title={vendorId ? "The vendor's open POs" : "Pick a vendor first"}>
                      <option value="">{vendorId ? (openPosForVendor.length ? "Select PO" : "No open PO") : "000"}</option>
                      {openPosForVendor.map((p) => {
                        const b = poBilling(p, bills);
                        return <option key={p.id} value={p.poNo}>{p.poNo} · IDR {fmtNum(b.remaining)} left</option>;
                      })}
                      {poNo && !openPosForVendor.some((p) => p.poNo === poNo) && (
                        <option value={poNo}>{poNo}{linkedPo ? "" : " — not found in Klay"}</option>
                      )}
                    </select>
                    {Ico.chev}
                  </div>
                  {linkedPo && linkedBilling && (
                    <div className="bc-help">
                      {poLinkedFrom === "ocr" ? "Linked from the PO number on the invoice. " : poLinkedFrom === "suggested" ? "Linked from a suggestion. " : ""}
                      IDR {fmtNum(match?.totals.left ?? linkedBilling.remaining)} left to bill{linkedBilling.awaiting > 0 ? ", after bills waiting for approval" : ""}.
                    </div>
                  )}
                  {poSuggestions.length > 0 && (
                    <div className="bc-po-suggest">
                      <span className="bc-po-suggest-lbl">Suggested</span>
                      {poSuggestions.map(({ po: p, left }) => (
                        <button key={p.id} type="button" className="bc-po-chip" onClick={() => linkSuggested(p)} title={p.memo || ""}>
                          <span className="bc-mono">{p.poNo}</span><span className="bc-dot" />IDR {fmtNum(left)} left
                        </button>
                      ))}
                    </div>
                  )}
                  {poNo && !linkedPo && <div className="bc-help warn">Read from the invoice, but no PO with this number is in Klay.</div>}
                  {poBlocks && <div className="bc-help block">A PO is required for bills from IDR {fmtNum(poRule.threshold)}. Link one to submit — a draft can still be saved.</div>}
                  {poWarns && <div className="bc-help warn">No PO — company policy expects one from IDR {fmtNum(poRule.threshold)}. The reviewer will see a “No PO” flag.</div>}
                </div>
                <div className="bc-fld">
                  <label htmlFor="bc-grn">Goods Receipt <span className="bc-opt">optional</span></label>
                  <input id="bc-grn" className="bc-input bc-mono" type="text" value={grnNo} onChange={(e) => setGrnNo(e.target.value)} placeholder="000" />
                </div>
                <div className="bc-fld">
                  <label htmlFor="bc-contract">Contract <span className="bc-opt">optional</span></label>
                  <input id="bc-contract" className="bc-input bc-mono" type="text" value={contractNo} onChange={(e) => setContractNo(e.target.value)} placeholder="000" />
                </div>
              </div>
            </section>

            {/* Line Items */}
            <section className="bc-card" data-fx="items">
              <h3 className="bc-card-title">Line Items</h3>
              <div className={`bc-table-box${flagCls("items")}`}>
                <div className="bc-table-scroll">
                  <table className="bc-lines">
                    <colgroup>
                      <col style={{ width: 168 }} /><col style={{ width: 60 }} /><col style={{ width: 140 }} /><col style={{ width: 120 }} />
                      <col style={{ width: 112 }} /><col style={{ width: 120 }} /><col style={{ width: 188 }} /><col style={{ width: 36 }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th>Description</th>
                        <th className="r">Qty</th>
                        <th className="r">Unit Price ({cur})</th>
                        <th className="r">Discount ({cur})</th>
                        <th>Tax</th>
                        <th className="r">Subtotal ({cur})</th>
                        <th>Account</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((it, i) => {
                        const c = calcs[i];
                        const priceMsg = i === varianceLine ? fieldMsgs.price : null;
                        const ml = match?.lines[i];
                        return (
                          <Fragment key={i}>
                          <tr className={ml && ml.status !== "empty" ? "bc-has-po" : ""}>
                            <td>
                              <LineLinkPicker value={it.desc} link={it} items={billableProducts} assets={registerAssets}
                                onText={(v) => onRowText(i, v)} onPickItem={(p) => onPickProduct(i, p)} onPickAsset={(l) => onPickAsset(i, l)}
                                onGoToItems={() => navigate("/items/new")} onGoToAssets={() => navigate("/assets")} placeholder="Select item or asset" />
                              {(it.itemId || it.assetId || it.assetCategory)
                                ? <LineLinkTag line={it} note={it.assetCategory ? "drafted on submit" : it.itemId ? it.kindLabel : undefined} />
                                : it.kindLabel && <div className="bc-cell-sub">{it.kindLabel}</div>}
                            </td>
                            <td>
                              <input className="bc-input bc-num" type="text" inputMode="numeric" value={it.qty || ""} placeholder="000" aria-label="Quantity"
                                onChange={(e) => updateRow(i, { qty: parseInt(e.target.value.replace(/\D/g, ""), 10) || 0 })} />
                            </td>
                            <td className={priceMsg ? `is-${priceMsg.severity}` : ""} data-fx={priceMsg ? "price" : undefined}>
                              <MoneyInput value={it.price} onChange={(v) => updateRow(i, { price: v })} aria-label="Unit price" />
                              {priceMsg && <div className={`bc-field-msg r ${priceMsg.severity}`}>{priceMsg.text}</div>}
                            </td>
                            <td><MoneyInput value={it.discount} onChange={(v) => updateRow(i, { discount: v })} aria-label="Discount" /></td>
                            <td>
                              <TaxPicker line={it} onChange={(patch) => updateRow(i, patch)} onGoToSettings={() => navigate("/tax")} />
                            </td>
                            <td className="r"><span className="bc-cell-amt">{fmtMoney(c.lineTotal)}</span></td>
                            <td><AccountPicker value={it.acct} accounts={pickerAccounts} onChange={(a) => updateRow(i, { acct: a })} /></td>
                            <td>
                              <button type="button" className="bc-row-del" onClick={() => delRow(i)} aria-label="Remove line">{Ico.x}</button>
                            </td>
                          </tr>
                          {ml && ml.status !== "empty" && (
                            <tr className="bc-po-row">
                              <td colSpan={8}>
                                <PoMatchRow ml={ml} po={linkedPo} onPair={(v) => setLinePairing(i, v)} />
                              </td>
                            </tr>
                          )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <button type="button" className="bc-add-item" onClick={addRow}>{Ico.plus}Add item</button>

                <div className="bc-totals">
                  <div className="bc-trow"><span>Subtotal (Tax Base / DPP)</span><span className="bc-amt">{fmtMoney(grossSum)}</span></div>
                  <div className="bc-trow"><span>Discount</span><span className={`bc-amt${discSum ? " neg" : ""}`}>{discSum ? `− (${fmtMoney(discSum)})` : "-"}</span></div>
                  {ppnF > 0 && <div className="bc-trow"><span>PPN ({ppnPct}%)</span><span className="bc-amt pos">+ ({fmtMoney(ppnF)})</span></div>}
                  <div className="bc-trow strong"><span>Total (Invoice)</span><span className="bc-amt">{fmtMoney(totalF)}</span></div>
                </div>
                {pphF > 0 && (
                  <div className="bc-totals wht">
                    {Object.entries(pphByF).map(([k, a]) => (
                      <div className="bc-trow" key={k}>
                        <span>{TAX_BY_KEY[k].label}{k === "pph05" ? "" : k === "pph21" ? "" : ` (${linePct(k, {})}%)`}</span>
                        <span className="bc-amt neg">− ({fmtMoney(a)})</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="bc-net"><span>NET PAYABLE ({cur})</span><span className="bc-amt">{fmtMoney(netPayableF)}</span></div>
                <div className="bc-ap">
                  <div className="bc-ap-row">
                    <span>Account Payable</span>
                    {vendor
                      ? <span className="bc-ap-val"><span className="bc-mono-code">{DEFAULT_ACCOUNTS.ap}</span><span className="bc-dot" />{apAcct?.name || "Accounts Payable"}</span>
                      : <span>-</span>}
                  </div>
                  {vendor && <div className="bc-ap-note">Need a different AP account? Add it in the vendor's data.</div>}
                </div>
              </div>
              {!isIdr && rate > 0 && totalF > 0 && (
                <div className="bc-help">In IDR at {fmtNum(rate)}: total IDR {fmtMoney(total)}, net payable IDR {fmtMoney(netPayable)}.</div>
              )}
              {ppnF > 0 && (
                <div className="bc-fld bc-faktur">
                  <label htmlFor="bc-faktur">Faktur Pajak Number</label>
                  <input id="bc-faktur" className="bc-input bc-mono" type="text" value={fakturNo} onChange={(e) => setFakturNo(e.target.value)} placeholder="000.000-00.00000000" />
                </div>
              )}
            </section>

            {/* Bank Account — from the vendor master, read-only here. */}
            <section className="bc-card">
              <h3 className="bc-card-title">Bank Account</h3>
              {!vendor && <div className="bc-muted">Pick a vendor above to see the payment account.</div>}
              {vendor && !vendor.banks?.[0] && (
                <div className="bc-muted danger">No bank account for {vendor.name} — add one in Vendor Master before posting.</div>
              )}
              {vendor?.banks?.[0] && (
                <div className="bc-kv">
                  <span>Bank</span><span>{vendor.banks[0].name}</span>
                  <span>Account Number</span><span className="bc-mono">····{vendor.banks[0].acc.replace(/\D/g, "").slice(-4)}</span>
                  <span>Account Holder</span><span>{vendor.banks[0].holder}</span>
                </div>
              )}
            </section>

            {/* Attachment */}
            <section className="bc-card" data-fx="attachments">
              <h3 className="bc-card-title">Attachment</h3>
              {ATTACH_TYPES.filter((t) => hasType(t.key)).map((t) => (
                <div key={t.key} className="bc-att-group">
                  <div className="bc-att-lbl">{t.label}</div>
                  {attachments.map((a, i) => a.type === t.key && (
                    <div key={a.name} className="bc-att-file">
                      <span className="bc-att-ico">{Ico.file}</span>
                      <button type="button" className="bc-att-name" onClick={() => { setPreviewOpen(true); setPreviewTab(previewTabs.findIndex((x) => x.attach === a)); }}>{a.name}</button>
                      <span className="bc-att-size"><span className="bc-dot" />{a.size}</span>
                      <button type="button" className="bc-att-del" onClick={() => delAttach(i)} aria-label={`Remove ${a.name}`}>{Ico.x}</button>
                    </div>
                  ))}
                </div>
              ))}
              <div className={`bc-att-chips${flagCls("attachments")}`}>
                {ATTACH_TYPES.map((t) => {
                  const required = (t.key === "invoice" && !hasInvoice) || (t.key === "faktur" && ppnF > 0 && !hasType("faktur"));
                  return (
                    <button type="button" key={t.key} className="bc-att-chip" onClick={() => addAttach(t.key)}>
                      {Ico.attach}{t.label}{required && <sup className="bc-req">*required</sup>}
                    </button>
                  );
                })}
              </div>
              <FieldMsg msg={fieldMsgs.attachments} />
            </section>

            {/* Notes */}
            <section className="bc-card">
              <h3 className="bc-card-title">Notes</h3>
              <textarea aria-label="Notes" className="bc-input bc-textarea" value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} placeholder="Put a note..." />
              <div className="bc-counter">{notes.length}/1000</div>
            </section>

            {/* Journal Entry Preview — the same generator Bill Detail uses. */}
            {total > 0 && (
              <section className="bc-card" data-fx="gl">
                <div className="bc-je-head">
                  <div>
                    <h3 className="bc-card-title">Journal Entry Preview</h3>
                    <div className="bc-muted">What this bill will write to the General Ledger when it's posted. This is read-only, edit the fields above to change.</div>
                  </div>
                  <span className={`bc-balance${balanced ? "" : " off"}`}>{balanced ? "Balanced" : "Out of balance"}</span>
                </div>
                <div className="bc-table-box">
                  <table className="bc-je">
                    <thead>
                      <tr><th>Account</th><th className="r">Debit (IDR)</th><th className="r">Credit (IDR)</th></tr>
                    </thead>
                    <tbody>
                      {jeLines.map((l, i) => (
                        <tr key={i}>
                          <td><span className="bc-mono-code">{l.account_code}</span><span className="bc-dot" />{l.account_name}</td>
                          <td className="r bc-amt">{l.side === "DR" ? fmtMoney(l.amount) : "-"}</td>
                          <td className="r bc-amt">{l.side === "CR" ? fmtMoney(l.amount) : "-"}</td>
                        </tr>
                      ))}
                      <tr className="total">
                        <td>TOTAL</td>
                        <td className="r bc-amt">{fmtMoney(totalDr)}</td>
                        <td className="r bc-amt">{fmtMoney(totalCr)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
          <button type="button" className="bc-to-top" onClick={() => formScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })} aria-label="Back to top">{Ico.chevUp}</button>
        </div>

        {/* Document Preview */}
        {showPreview && (
          <>
            <div className="bc-splitter" aria-hidden><span /></div>
            <aside className="bc-preview">
              <div className="bc-preview-head">
                <div className="bc-preview-title">Document Preview</div>
                <div className="bc-preview-tools">
                  <button type="button" className="bc-icon-btn" onClick={() => showToast("Download PDF…")} aria-label="More">{Ico.dots}</button>
                  <button type="button" className="bc-icon-btn" onClick={() => setPreviewOpen(false)} aria-label="Close preview">{Ico.x}</button>
                </div>
              </div>
              <div className="bc-preview-tabs" role="tablist">
                {previewTabs.map((t, i) => (
                  <button type="button" role="tab" key={t.key} aria-selected={t === activeTab}
                    className={`bc-preview-tab${t === activeTab ? " on" : ""}`} onClick={() => setPreviewTab(i)}>{t.label}</button>
                ))}
              </div>
              <div className="bc-preview-body">
                {activeTab?.po ? (
                  <div className="bc-doc bc-doc-po"><PurchaseOrderDocument po={activeTab.po} vendor={vendors.find((v) => v.id === activeTab.po.vendor)} status={activeTab.po.status} /></div>
                ) : activeTab?.attach?.fromOCR && sourceDoc ? (
                  <VendorInvoiceDoc doc={sourceDoc} />
                ) : (
                  <div className="bc-doc-empty">
                    {Ico.file}
                    <div className="bc-doc-empty-name">{activeTab?.label}</div>
                    <div className="bc-muted">{ATTACH_LABEL[activeTab?.attach?.type] || "Document"} · the file's pages show here in the product.</div>
                  </div>
                )}
              </div>
            </aside>
          </>
        )}
      </div>

      {/* ── Footer ─────────────────────────────────────────────────── */}
      <div className="bc-footer">
        <div className="bc-footer-note">
          {visibleExceptions.some((e) => !e.match)
            ? <span className="danger">{Ico.danger}Resolve exceptions to submit for review</span>
            : visibleExceptions.length > 0
              ? <span className="warn">{Ico.danger}Goes for review with {visibleExceptions.length} PO difference{visibleExceptions.length === 1 ? "" : "s"} to accept</span>
            : poBlocks
              ? <span className="danger">{Ico.danger}Link a purchase order to submit — company policy requires one</span>
              : null}
        </div>
        <div className="bc-footer-btns">
          <button type="button" className="bc-btn outline danger" onClick={() => navigate("/bills")}>{Ico.x}Cancel</button>
          <button type="button" className="bc-btn outline" onClick={onSaveDraft} disabled={!canSaveDraft}>{Ico.draft}Save as a Draft</button>
          <button type="button" className="bc-btn primary" onClick={onSubmitForReview}>{Ico.send}Submit for Review</button>
        </div>
      </div>

      {/* No-invoice justification (PRD): a bill without its invoice may be
          submitted only with a written reason, which sets no_document_flag
          and surfaces in AP Close. */}
      {noDocOpen && (
        <>
          <div className="bd-overlay" onClick={() => setNoDocOpen(false)} />
          <div className="bd-modal">
            <div className="bd-modal-head">
              <div>
                <div className="bd-modal-title">Record a no-document justification</div>
                <div className="bd-modal-sub">This bill has no invoice attached. Add a short justification for the audit trail — it will be flagged for review before close.</div>
              </div>
              <button className="bd-modal-close" onClick={() => setNoDocOpen(false)} aria-label="Close">{Ico.x}</button>
            </div>
            <div className="bd-modal-body">
              <div className="form-fld">
                <label>Justification *</label>
                <textarea rows={3} value={noDocJustification} onChange={(e) => setNoDocJustification(e.target.value)}
                  placeholder="e.g. Paper receipt lost; vendor refused to issue invoice; emergency cash advance…" autoFocus />
                <div className="bd-rule-note">Required. Stored on the bill and surfaced in AP Close as a no-document bill.</div>
              </div>
            </div>
            <div className="bd-modal-foot">
              <button className="bd-modal-btn ghost" onClick={() => setNoDocOpen(false)}>Cancel</button>
              <button className="bd-modal-btn primary" disabled={noDocJustification.trim().length < 3} onClick={confirmNoDoc}>Save justification</button>
            </div>
          </div>
        </>
      )}

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
