import { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useInvoices } from "../state/InvoicesContext";
import { useCustomers } from "../state/CustomersContext";
import { useItems, isUsableInBills } from "../state/ItemsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { ITEM_CATEGORY_ACCOUNTS } from "../data/seed/items";
import { COA_BY_CODE } from "../data/seed/coa";
import { DEFAULT_ACCOUNTS } from "../data/seed/defaultAccounts";
import { TAX_CODES } from "../data/seed/taxCodes";
import { PAYMENT_TERMS } from "../data/seed/moduleSettings";
import { COMPANY_BANK_ACCOUNTS } from "../data/seed/bankAccounts";
import { COMPANY } from "../data/seed/company";
import { formatDate, initials } from "../lib/format";
import { TODAY } from "../lib/clock";
import { previewInvoiceJournal } from "../lib/invoiceJournal";
import { invoiceFlags, buildFlagContext, SEVERITY } from "../lib/invoiceStatus";
import "./modules.css";
import "./invoice-create.css";
import "./bill-detail.css";
import "./bill-create.css";
import "./invoice-upload.css";

// Create Invoice — "Upload existing PDF" path (Figma "Account-Receivable" ›
// Create New Invoice, 6125:199277; adopted 9 Dec 2026). The invoice was made
// outside Klay: the user uploads it, Klay reads it and fills the form, the
// user checks it against the Document Preview and submits it for review.
// Mirrors Create New Bill (BillCreatePage) for AR: customer for vendor, AR for
// AP, revenue for expense, PPh 23 withheld BY the customer (booked at posting
// as Prepaid PPh 23, so AR carries the net receivable).
//
// Routes: /invoices/new?mode=upload (new) · /invoices/new?edit=<id> (a draft
// or returned invoice, edited in place). Prefix: bc- (shared with Bills) and
// iu- (this page's extras).

// ─── Tax per line ───────────────────────────────────────────────────────────
// Sales side: PPN Keluaran adds to the invoice; PPh 23 is what the customer
// withholds on a service. Those are the two the AR journal books (Output VAT,
// Prepaid PPh 23), so they are the two a line can carry.
const taxPct = (code, fallback) => TAX_CODES.find((t) => t.code === code)?.rate ?? fallback;
const LINE_TAXES = [
  { key: "ppn",   label: "PPN",    kind: "vat",         pct: () => taxPct("ppn_keluaran", 11) },
  { key: "pph23", label: "PPh 23", kind: "withholding", pct: () => taxPct("pph23", 2) },
];
const TAX_BY_KEY = Object.fromEntries(LINE_TAXES.map((t) => [t.key, t]));
const taxChipLabel = (k) => `${TAX_BY_KEY[k]?.label || k} (${String(TAX_BY_KEY[k]?.pct() ?? 0).replace(".", ",")}%)`;

function lineCalc(it) {
  const gross = (Number(it.qty) || 0) * (Number(it.price) || 0);
  const disc = Math.min(Number(it.discount) || 0, gross);
  const net = gross - disc;
  let ppn = 0, pph = 0;
  for (const k of it.taxes || []) {
    const amt = Math.round(net * (TAX_BY_KEY[k]?.pct() ?? 0)) / 100;
    if (TAX_BY_KEY[k]?.kind === "vat") ppn += amt; else pph += amt;
  }
  return { gross, disc, net, ppn, pph, lineTotal: net + ppn };
}

// A new line starts with PPN; a service line sold to a company also starts
// with the PPh 23 the company will withhold (individuals don't withhold it).
function defaultTaxes(customer, kind) {
  const t = ["ppn"];
  if (kind === "service" && customer?.type !== "individu") t.push("pph23");
  return t;
}

const ITEM_KIND_LABEL = { stocked: "Inventory Product", non_stocked: "Consumable Product", service: "Service" };
const revenueAcctFor = (item) => ITEM_CATEGORY_ACCOUNTS[item?.category]?.sales || DEFAULT_ACCOUNTS.revenue;
const blankLine = () => ({ desc: "", sku: "", unit: "unit", kind: null, kindLabel: "", qty: 1, price: 0, discount: 0, taxes: ["ppn"], taxTouched: false, acct: DEFAULT_ACCOUNTS.revenue });

const CURRENCIES = ["IDR", "USD", "SGD", "EUR", "JPY", "CNY", "AUD", "MYR"];

const ATTACH_TYPES = [
  { key: "invoice",       label: "Invoice",        file: "invoice.pdf" },
  { key: "faktur",        label: "Faktur Pajak",   file: "faktur-pajak.pdf" },
  { key: "salesOrder",    label: "Sales Order",    file: "sales-order.pdf" },
  { key: "deliveryOrder", label: "Delivery Order", file: "delivery-order.pdf" },
  { key: "contract",      label: "Contract",       file: "contract.pdf" },
  { key: "others",        label: "Others",         file: "document.pdf" },
];
const ATTACH_LABEL = Object.fromEntries(ATTACH_TYPES.map((a) => [a.key, a.label]));

// Where the customer pays: the company's operating and foreign-currency
// accounts (not deposits, petty cash, tax or payroll).
const BANK_NAME = { MDR: "Mandiri", PERMATA: "Permata" };
const RECEIVING_BANKS = COMPANY_BANK_ACCOUNTS.filter((b) => b.active && (b.group === "operating" || b.group === "fx"));
const bankLabel = (b) => `${BANK_NAME[b.bank] || b.bank} · ····${String(b.number).slice(-4)}`;

// Upload rules, as on the dropzone.
const UPLOAD_EXT = ["pdf", "png", "jpg", "jpeg", "heic"];
const UPLOAD_MAX = 20 * 1024 * 1024;

// What the scan "reads" off the uploaded invoice: three lines, PPN on all,
// PPh 23 on the service, sold to a company customer.
const OCR_SAMPLE = {
  customerId: "C004",
  invNo: "INV/SM/2025/04/0412",
  date: "2025-04-20",
  faktur: "010.000-25.40000412",
  salesOrder: "SO-2025-0412",
  deliveryOrder: "DO-2025-0398",
  lines: [
    { itemId: "ITM005", sub: "Mesh back, adjustable lumbar, 5-star base", qty: 20, taxes: ["ppn"] },
    { itemId: "ITM019", sub: "Preventive maintenance — 4 visits, Medan store", qty: 4, taxes: ["ppn", "pph23"] },
    { itemId: "ITM013", sub: "Double-wall carton, 400×300×300mm", qty: 500, taxes: ["ppn"] },
  ],
};

function fmtNum(n) {
  if (!n) return "0";
  return Number(n).toLocaleString("id-ID");
}
function fmtMoney(n) {
  return (Number(n) || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function fmtSize(bytes) {
  if (!bytes) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".0", "")} MB`;
}

// ── Dates ────────────────────────────────────────────────────────────────────
function toISODate(d) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}
function addDays(iso, n) {
  const x = new Date(iso + "T00:00:00");
  if (Number.isNaN(x.getTime())) return iso;
  x.setDate(x.getDate() + n);
  return toISODate(x);
}
function termDays(top) {
  const t = PAYMENT_TERMS.find((p) => p.code === top);
  if (t) return t.days;
  const m = String(top || "").match(/\d+/);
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

// Fixed-position popover anchored to a trigger (as on Create New Bill), so it
// is never clipped by the line table's horizontal scroll.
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

function Highlight({ text, q }) {
  if (!q) return text;
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return text;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

// Customer picker — search by name, NPWP or customer code. New customers are
// made in Customer Master, not inline on the invoice.
function CustomerPicker({ id, value, customers, onChange, onGoToMaster }) {
  const p = usePopover(469);
  const [q, setQ] = useState("");
  const selected = customers.find((c) => c.id === value);
  const s = q.toLowerCase().trim();
  const list = customers.filter((c) =>
    !s || c.name.toLowerCase().includes(s) || (c.npwp || "").toLowerCase().includes(s) || (c.code || "").toLowerCase().includes(s));
  return (
    <>
      <button type="button" id={id} ref={p.anchorRef} className={`bc-input bc-select${p.open ? " open" : ""}`} onClick={p.toggle} aria-haspopup="listbox" aria-expanded={p.open}>
        <span className={selected ? "bc-select-val" : "bc-select-ph"} title={selected?.name}>{selected ? selected.name : "Select customer"}</span>
        {Ico.chev}
      </button>
      {p.open && (
        <div ref={p.popRef} className="bc-pop" style={p.style}>
          <div className="bc-pop-search">
            {Ico.search}
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, NPWP, or customer code" autoFocus />
          </div>
          <div className="bc-pop-list">
            {list.length === 0 && <div className="bc-pop-empty">No customer matches “{q}”</div>}
            {list.map((c) => (
              <button type="button" key={c.id} className={`bc-pop-opt${c.id === value ? " sel" : ""}`}
                onClick={() => { onChange(c.id); p.close(); setQ(""); }}>
                <span className="bc-pop-opt-name"><Highlight text={c.name} q={s} /></span>
                <span className="bc-pop-opt-meta">
                  <span className="bc-tag">{c.type === "individu" ? "Individual" : "Company"}</span>
                  <span className="bc-dot" />
                  {c.npwp ? "Has NPWP" : "No NPWP"}
                  <span className="bc-dot" />
                  {c.top || "NET 30"}
                </span>
              </button>
            ))}
          </div>
          <div className="bc-pop-foot">Add a new customer? <button type="button" onClick={onGoToMaster}>Go to Customer Master</button></div>
        </div>
      )}
    </>
  );
}

// Description cell — pick an Active catalogue item (copies its sales price and
// the category's revenue account) or type a free description.
function ItemPicker({ value, products, onText, onPick, onGoToMaster }) {
  const p = usePopover(320);
  const s = (value || "").toLowerCase().trim();
  const list = products.filter((x) => !s || x.name.toLowerCase().includes(s) || (x.sku || "").toLowerCase().includes(s)).slice(0, 40);
  return (
    <>
      <div ref={p.anchorRef} className={`bc-input bc-select bc-combo${p.open ? " open" : ""}`}>
        <input value={value} placeholder="Select item" title={value} aria-label="Description"
          onFocus={() => { if (!p.open) p.show(); }}
          onChange={(e) => { onText(e.target.value); if (!p.open) p.show(); }} />
        <button type="button" tabIndex={-1} className="bc-combo-chev" onClick={p.toggle} aria-label="Show items">{Ico.chev}</button>
      </div>
      {p.open && (
        <div ref={p.popRef} className="bc-pop" style={p.style}>
          <div className="bc-pop-list">
            {list.length === 0 && <div className="bc-pop-empty">No item matches — the line keeps your description.</div>}
            {list.map((x) => (
              <button type="button" key={x.id} className={`bc-pop-opt${x.name === value ? " sel" : ""}`}
                onClick={() => { onPick(x); p.close(); }}>
                <span className="bc-pop-opt-name"><Highlight text={x.name} q={s} /></span>
                <span className="bc-pop-opt-sub">{ITEM_KIND_LABEL[x.item_type] || "Product"} · {x.sku}{x.sales_price ? ` · IDR ${fmtNum(x.sales_price)}` : ""}</span>
              </button>
            ))}
          </div>
          <div className="bc-pop-foot">Add a new item? <button type="button" onClick={onGoToMaster}>Go to Item Master</button></div>
        </div>
      )}
    </>
  );
}

function TaxPicker({ line, onChange, onGoToSettings }) {
  const p = usePopover(260);
  const has = (k) => (line.taxes || []).includes(k);
  const toggle = (k) => onChange({ taxes: has(k) ? line.taxes.filter((x) => x !== k) : [...(line.taxes || []), k], taxTouched: true });
  return (
    <div className="bc-taxes">
      {(line.taxes || []).map((k) => (
        <span key={k} className={`bc-tax-chip ${TAX_BY_KEY[k]?.kind === "vat" ? "vat" : "wht"} iu-tax-chip`}>
          {taxChipLabel(k)}
          <button type="button" onClick={() => toggle(k)} aria-label={`Remove ${TAX_BY_KEY[k]?.label}`}>{Ico.x}</button>
        </span>
      ))}
      <button type="button" ref={p.anchorRef} className="bc-add-tax" onClick={p.toggle}>{Ico.plus}Add tax</button>
      {p.open && (
        <div ref={p.popRef} className="bc-pop" style={p.style}>
          <div className="bc-pop-list">
            {LINE_TAXES.map((t) => (
              <label key={t.key} className={`bc-pop-opt bc-pop-check${has(t.key) ? " sel" : ""}`}>
                <input type="checkbox" checked={has(t.key)} onChange={() => toggle(t.key)} />
                <span className="bc-check" aria-hidden>{Ico.check}</span>
                <span className="bc-pop-check-lbl">{taxChipLabel(t.key)}</span>
              </label>
            ))}
          </div>
          <div className="bc-pop-foot">Need to add or edit tax? <button type="button" onClick={onGoToSettings}>Go to Tax Setting</button></div>
        </div>
      )}
    </div>
  );
}

// Amount input: Indonesian grouping, two decimals once you leave the field.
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

// The uploaded invoice as the scan read it — our own invoice to the customer,
// a fixed snapshot so editing the form never rewrites the source document.
function UploadedInvoiceDoc({ doc }) {
  const c = doc.customer;
  const b = doc.bank;
  return (
    <div className="bc-doc iu-doc">
      <div className="bc-doc-top">
        <div className="bc-doc-brand">
          <div className="bc-doc-logo">{initials(COMPANY.legalName)}</div>
          <div>
            <div className="bc-doc-vname">{COMPANY.legalName}</div>
            <div className="bc-doc-vtag">{COMPANY.industry}</div>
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
          <div className="bc-doc-strong">{c?.name}</div>
          <div>{c?.address}</div>
          {c?.npwp && <div>NPWP: {c.npwp}</div>}
        </div>
        <div>
          <div className="bc-doc-lbl">DARI</div>
          <div className="bc-doc-strong">{COMPANY.legalName}</div>
          <div>{COMPANY.address}</div>
          <div>NPWP: {COMPANY.npwp}</div>
        </div>
        <div className="bc-doc-meta">
          <span>Tanggal</span><b>{formatDate(doc.date)}</b>
          <span>Jatuh tempo</span><b>{formatDate(doc.due)}</b>
          {doc.salesOrder && <><span>No. SO</span><b>{doc.salesOrder}</b></>}
          <span>Termin</span><b>{c?.top}</b>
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
              <td className="r">{fmtNum(l.qty)}</td>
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
          {b && <><div>Bank {BANK_NAME[b.bank] || b.bank}</div><div>No. Rek: {b.number}</div><div>a.n. {COMPANY.legalName}</div></>}
        </div>
        <div>
          <div className="bc-doc-lbl">FAKTUR PAJAK</div>
          <div>{doc.faktur || "—"}</div>
          <div>PKP — PPN Keluaran</div>
        </div>
        <div className="r">
          <div className="bc-doc-lbl">HORMAT KAMI</div>
          <div className="bc-doc-sign">Sarah Wijaya</div>
          <div className="bc-doc-sub">Finance Dept.</div>
        </div>
      </div>
      <div className="bc-doc-fine">Dokumen ini sah tanpa tanda tangan basah · {COMPANY.email} · {COMPANY.phone}</div>
    </div>
  );
}

// An invoice on record → the form's starting values (edit mode).
function formFromInvoice(inv, catalogueItems) {
  const itemByName = new Map(catalogueItems.map((x) => [x.name.toLowerCase(), x]));
  const invTaxes = [...(inv.ppn > 0 ? ["ppn"] : []), ...(inv.pph23 > 0 ? ["pph23"] : [])];
  const date = inv.date || TODAY_ISO;
  return {
    customerId: inv.customer || "",
    invNo: inv.pdf?.uploadedNo || "",
    currency: inv.currency || "IDR",
    fxRate: inv.currency && inv.currency !== "IDR" ? inv.fxRate || 0 : 0,
    date,
    due: inv.due || addDays(date, 30),
    postingDate: inv.postingDate || date,
    salesOrder: inv.salesOrder || (inv.custPO && inv.custPO !== "—" ? inv.custPO : ""),
    deliveryOrder: inv.deliveryOrder || "",
    contract: inv.contract || "",
    fakturPajak: inv.fakturPajak || "",
    bankId: inv.bankAccount || inv.pdf?.bankAccountId || RECEIVING_BANKS[0]?.id || "",
    attachments: (inv.attachments || []).map((a) => ({ ...a, fromOCR: false })),
    memo: inv.memo || "",
    uploadedFile: inv.pdf?.uploadedFile || "",
    resolutions: inv.flagResolutions || {},
    items: (inv.items || []).length ? inv.items.map((it) => {
      const cat = itemByName.get(String(it.desc || "").toLowerCase());
      const kind = it.kind || (cat ? (cat.item_type === "service" ? "service" : "product") : null);
      return {
        ...blankLine(),
        desc: it.desc || "",
        sku: it.sku || cat?.sku || "",
        unit: it.unit || "unit",
        kind,
        kindLabel: cat ? ITEM_KIND_LABEL[cat.item_type] || "" : "",
        qty: Number(it.qty) || 0,
        price: Number(it.price) || 0,
        discount: Number(it.discount) || 0,
        taxes: Array.isArray(it.taxes) ? it.taxes.filter((k) => TAX_BY_KEY[k]) : invTaxes,
        taxTouched: true,
        acct: it.acct || (cat ? revenueAcctFor(cat) : DEFAULT_ACCOUNTS.revenue),
      };
    }) : [blankLine()],
  };
}

const SPLIT_MIN = 580;
const SPLIT_MAX = 826;
const SEV_KEY = { [SEVERITY.BLOCKING]: "blocking", [SEVERITY.REVIEW]: "review", [SEVERITY.ADVISORY]: "advisory" };
const SEV_RANK = { blocking: 3, review: 2, advisory: 1 };

export default function InvoiceUploadPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const editId = params.get("edit");
  const { invoices, addInvoice, updateInvoice } = useInvoices();
  const { customers } = useCustomers();
  const { items: catalogueItems } = useItems();
  const { user } = useCurrentUser();
  const by = user?.name || "Sarah Wijaya";
  const sellable = useMemo(() => catalogueItems.filter(isUsableInBills), [catalogueItems]);

  const editing = editId ? invoices.find((i) => i.id === editId) : null;
  const editable = !!editing && editing.approval === "draft";

  const [toast, setToast] = useState("");
  const toastTmr = useRef(null);
  const formScrollRef = useRef(null);
  const fileRef = useRef(null);
  const bodyRef = useRef(null);

  // ── Form state ──────────────────────────────────────────────────────────
  // Editing starts from the saved invoice; a new one from today and blanks.
  const [init] = useState(() => (editing && editable ? formFromInvoice(editing, catalogueItems) : null));
  const [customerId, setCustomerId] = useState(init?.customerId ?? "");
  const [invNo, setInvNo] = useState(init?.invNo ?? "");           // printed on the PDF → pdf.uploadedNo
  const [currency, setCurrency] = useState(init?.currency ?? "IDR");
  const [fxRate, setFxRate] = useState(init?.fxRate ?? 0);
  const [date, setDate] = useState(init?.date ?? TODAY_ISO);
  const [due, setDue] = useState(init?.due ?? addDays(TODAY_ISO, 30));
  const [postingDate, setPostingDate] = useState(init?.postingDate ?? TODAY_ISO);
  const [salesOrder, setSalesOrder] = useState(init?.salesOrder ?? "");
  const [deliveryOrder, setDeliveryOrder] = useState(init?.deliveryOrder ?? "");
  const [contract, setContract] = useState(init?.contract ?? "");
  const [items, setItems] = useState(() => init?.items ?? [blankLine()]);
  const [fakturPajak, setFakturPajak] = useState(init?.fakturPajak ?? "");
  const [bankId, setBankId] = useState(init?.bankId ?? RECEIVING_BANKS[0]?.id ?? "");
  const [attachments, setAttachments] = useState(init?.attachments ?? []); // { type, name, size, fromOCR }
  const [memo, setMemo] = useState(init?.memo ?? "");
  const [uploadedFile, setUploadedFile] = useState(init?.uploadedFile ?? "");

  // Upload → scan → auto-fill.
  const [upload, setUpload] = useState(null);        // { name, size, pct, phase }
  const [uploadErr, setUploadErr] = useState(null);  // { title, detail, file }
  const [dragOver, setDragOver] = useState(false);
  const [aiFilled, setAiFilled] = useState(false);
  const [sourceDoc, setSourceDoc] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(true);
  const [previewTab, setPreviewTab] = useState(0);
  const [splitW, setSplitW] = useState(733);

  // Exceptions: OCR confidence per field, what was resolved, whether Submit
  // was tried, and the discard confirmation.
  const [ocrConfidence, setOcrConfidence] = useState({});
  const [resolutions, setResolutions] = useState(init?.resolutions ?? {});
  const [attnOpen, setAttnOpen] = useState(true);
  const [submitTried, setSubmitTried] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const customer = useMemo(() => customers.find((c) => c.id === customerId), [customers, customerId]);
  // Active customers, plus the one already on the invoice.
  const pickable = useMemo(() => customers.filter((c) => c.active || c.id === customerId), [customers, customerId]);
  const arCode = customer?.defaultAcct && COA_BY_CODE[customer.defaultAcct] ? customer.defaultAcct : DEFAULT_ACCOUNTS.ar;
  const bank = RECEIVING_BANKS.find((b) => b.id === bankId) || null;

  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 2400);
  }

  // "Create Invoice" on a customer in Master Data can land here with ?customer=….
  useEffect(() => {
    const cid = params.get("customer");
    if (cid && !editId && customers.some((c) => c.id === cid)) pickCustomer(cid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Customer cascade — due date from the customer's terms, and the PPh 23 a
  // company customer withholds on service lines the user hasn't touched.
  function pickCustomer(id) {
    setCustomerId(id);
    const c = customers.find((x) => x.id === id);
    if (!c) return;
    setDue(addDays(date, termDays(c.top)));
    setItems((p) => p.map((it) => (it.taxTouched ? it : { ...it, taxes: defaultTaxes(c, it.kind) })));
  }
  function changeDate(v) {
    setPostingDate((p) => (p === date ? v : p));
    setDate(v);
    if (customer) setDue(addDays(v, termDays(customer.top)));
    if (ocrConfidence.date) setOcrConfidence((c) => ({ ...c, date: undefined }));
  }

  // ── Upload ──────────────────────────────────────────────────────────────
  function onFiles(fileList) {
    setDragOver(false);
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (files.length > 1) {
      setUploadErr({ title: "Upload one file at a time", detail: "Drop the invoice only — add the Sales Order, Faktur Pajak and others under Attachment." });
      return;
    }
    const f = files[0];
    const ext = (f.name.split(".").pop() || "").toLowerCase();
    if (!UPLOAD_EXT.includes(ext)) {
      setUploadErr({ title: "Unsupported file format", detail: `“${f.name}” can't be read. Upload a PDF (.pdf), PNG (.png), JPG (.jpg) or HEIC (.heic).`, file: f.name });
      return;
    }
    if (f.size > UPLOAD_MAX) {
      setUploadErr({ title: "File is too large", detail: `“${f.name}” is ${fmtSize(f.size)}. The limit is 20 MB — compress it or upload the invoice pages only.`, file: f.name });
      return;
    }
    if (f.size === 0) {
      setUploadErr({ title: "The file is empty or damaged", detail: `“${f.name}” has no content Klay can read. Export the invoice again and retry.`, file: f.name });
      return;
    }
    setUploadErr(null);
    startUpload(f.name, fmtSize(f.size));
  }

  // Simulated upload + extraction.
  function startUpload(name, size) {
    setUpload({ name, size, pct: 0, phase: "upload" });
    setTimeout(() => setUpload((u) => u && { ...u, pct: 50 }), 500);
    setTimeout(() => setUpload((u) => u && { ...u, pct: 100 }), 1100);
    setTimeout(() => setUpload((u) => u && { ...u, phase: "read" }), 1400);
    setTimeout(() => prefillFromOcr(name, size), 2900);
  }

  function prefillFromOcr(fileName, fileSize) {
    const c = customers.find((x) => x.id === OCR_SAMPLE.customerId);
    const lines = OCR_SAMPLE.lines.map((l) => {
      const it = catalogueItems.find((x) => x.id === l.itemId);
      return {
        ...blankLine(),
        desc: it?.name || "Item",
        sku: it?.sku || "",
        unit: it?.primary_unit || "unit",
        kind: it?.item_type === "service" ? "service" : "product",
        kindLabel: ITEM_KIND_LABEL[it?.item_type] || "",
        qty: l.qty,
        price: it?.sales_price || 0,
        taxes: l.taxes,
        taxTouched: true,
        acct: revenueAcctFor(it),
        sub: l.sub,
      };
    });
    const lc = lines.map(lineCalc);
    const dueIso = addDays(OCR_SAMPLE.date, termDays(c?.top));
    setCustomerId(OCR_SAMPLE.customerId);
    setInvNo(OCR_SAMPLE.invNo);
    setDate(OCR_SAMPLE.date);
    setDue(dueIso);
    setPostingDate(OCR_SAMPLE.date);
    setCurrency("IDR");
    setSalesOrder(OCR_SAMPLE.salesOrder);
    setDeliveryOrder(OCR_SAMPLE.deliveryOrder);
    setItems(lines.map(({ sub, ...l }) => l));
    setFakturPajak(OCR_SAMPLE.faktur);
    setUploadedFile(fileName);
    setAttachments((prev) => [
      { type: "invoice", name: fileName, size: fileSize, fromOCR: true },
      ...prev.filter((a) => !a.fromOCR),
    ]);
    setSourceDoc({
      customer: c, invNo: OCR_SAMPLE.invNo, date: OCR_SAMPLE.date, due: dueIso,
      faktur: OCR_SAMPLE.faktur, salesOrder: OCR_SAMPLE.salesOrder, bank,
      lines: lines.map((l, i) => ({ ...l, net: lc[i].net, ppn: lc[i].ppn })),
      dpp: lc.reduce((s, x) => s + x.net, 0),
      ppn: lc.reduce((s, x) => s + x.ppn, 0),
      total: lc.reduce((s, x) => s + x.lineTotal, 0),
      pph: lc.reduce((s, x) => s + x.pph, 0),
    });
    // Simulated extraction confidence: the invoice date was read with low
    // confidence (Need Review until confirmed or changed).
    setOcrConfidence({ date: "yellow" });
    setAiFilled(true);
    setPreviewOpen(true);
    setPreviewTab(0);
    setUpload(null);
  }

  // ── Totals ──────────────────────────────────────────────────────────────
  const calcs = useMemo(() => items.map(lineCalc), [items]);
  const grossSum = calcs.reduce((s, c) => s + c.gross, 0);
  const discSum = calcs.reduce((s, c) => s + c.disc, 0);
  const ppnF = calcs.reduce((s, c) => s + c.ppn, 0);
  const dppF = calcs.reduce((s, c) => s + c.net, 0);
  const totalF = dppF + ppnF;
  const pphF = calcs.reduce((s, c) => s + c.pph, 0);
  const netF = totalF - pphF;

  const isIdr = currency === "IDR";
  const rate = isIdr ? 1 : Number(fxRate) || 0;
  const toIdr = (n) => Math.round(n * rate);
  const lineNetIdr = calcs.map((c) => toIdr(c.net));
  const dpp = lineNetIdr.reduce((s, n) => s + n, 0);
  const ppn = toIdr(ppnF);
  const total = dpp + ppn;
  const pph23 = toIdr(pphF);
  const netReceivable = total - pph23;
  const ppnPct = TAX_BY_KEY.ppn.pct();
  const pphPct = TAX_BY_KEY.pph23.pct();

  // ── The draft record (what Save writes; flags and JE read it too) ───────
  const filled = items.map((it, i) => ({ it, c: calcs[i], netIdr: lineNetIdr[i] })).filter(({ it, c }) => it.desc || c.gross > 0);
  const source = uploadedFile || !editing ? "upload" : editing.source;
  const draftInvoice = useMemo(() => ({
    id: editing?.id || "DRAFT",
    customer: customer?.id || "",
    customerName: customer?.name || "",
    custCode: customer?.code || "",
    custEmail: customer?.contacts?.[0]?.email || "",
    date, due, postingDate,
    currency, fxRate: rate,
    items: filled.map(({ it, c, netIdr }) => ({
      desc: it.desc,
      sku: it.sku || undefined,
      kind: it.kind || undefined,
      qty: it.qty,
      unit: it.unit || "unit",
      price: it.price,
      discount: it.discount || 0,
      dpp: netIdr,
      subtotal: netIdr,
      ppn: toIdr(c.ppn),
      pph: toIdr(c.pph),
      acct: it.acct || DEFAULT_ACCOUNTS.revenue,
      taxes: it.taxes,
    })),
    dpp, ppn, pph23, total,
    salesOrder, deliveryOrder, contract, fakturPajak,
    bankAccount: bankId,
    attachments: attachments.map((a) => ({ type: a.type, name: a.name, size: a.size })),
    arAccount: arCode,
    memo,
    source,
    pdf: Object.fromEntries(Object.entries({ ...(editing?.pdf || {}), uploadedFile: uploadedFile || undefined, uploadedNo: invNo.trim() || undefined }).filter(([, v]) => v !== undefined)),
    approval: "draft",
    returned: editing?.returned,
    flagResolutions: resolutions,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [editing, customer, date, due, postingDate, currency, rate, items, dpp, ppn, pph23, total, salesOrder, deliveryOrder, contract, fakturPajak, bankId, attachments, arCode, memo, source, uploadedFile, invNo, resolutions]);

  const { lines: jeLines, totalDr, totalCr, balanced } = useMemo(() => previewInvoiceJournal(draftInvoice), [draftInvoice]);

  // ── Exceptions ("Needs Your Attention") ─────────────────────────────────
  // The shared AR engine (lib/invoiceStatus) plus the form-only checks: lines,
  // exchange rate, the journal balancing, and the scan's low-confidence reads.
  const flagCtx = useMemo(() => buildFlagContext(invoices), [invoices]);
  const exceptions = useMemo(() => {
    const list = invoiceFlags(draftInvoice, flagCtx).map((f) => ({
      id: f.id, severity: SEV_KEY[f.severity], field: f.field, title: f.label, detail: f.detail, open: f.status === "open",
    }));
    const push = (e) => list.push({ open: !resolutions[e.id], ...e });
    if (total <= 0)
      push({ id: "no_items", severity: "blocking", field: "items", title: "No line items", detail: "Add at least one line item with an amount.", open: true });
    if (!isIdr && !rate)
      push({ id: "no_fx_rate", severity: "blocking", field: "fxRate", title: "Exchange rate missing", detail: `Enter the rate used to convert this ${currency} invoice to IDR.`, open: true });
    if (total > 0 && !balanced)
      push({ id: "gl_unbalanced", severity: "blocking", field: "gl", title: "Journal entry is out of balance", detail: "Debits and credits don't match — check the line items and tax.", open: true });
    if (ocrConfidence.date === "yellow")
      push({ id: "ocr_date", severity: "review", field: "date", title: "Invoice date read with low confidence", detail: "Confirm the invoice date matches the uploaded document." });
    if (source === "upload" && !attachments.some((a) => a.type === "invoice"))
      push({ id: "no_document", severity: "advisory", field: "attachments", title: "Invoice file not attached", detail: "Upload the invoice PDF so the reviewer can check the record against it." });
    return list;
  }, [draftInvoice, flagCtx, total, isIdr, rate, currency, balanced, ocrConfidence, resolutions, source, attachments]);

  const activeExceptions = exceptions.filter((e) => e.open).sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity]);
  // The empty form isn't an error: checks show once there's something to
  // check (a customer, a scan, an invoice being edited) or Submit was tried.
  const showChecks = submitTried || aiFilled || !!customerId || !!editing;
  const visibleExceptions = showChecks ? activeExceptions : [];
  const blockingOpen = activeExceptions.some((e) => e.severity === "blocking");

  const fieldMsgs = {};
  for (const e of visibleExceptions) {
    if (!e.field || (fieldMsgs[e.field] && SEV_RANK[fieldMsgs[e.field].severity] >= SEV_RANK[e.severity])) continue;
    fieldMsgs[e.field] = { severity: e.severity, text: e.title };
  }
  const flagCls = (field) => (fieldMsgs[field] ? ` is-${fieldMsgs[field].severity}` : "");

  function resolveFx(e) {
    if (e.id === "ocr_date") setOcrConfidence((c) => ({ ...c, date: undefined }));
    setResolutions((r) => ({ ...r, [e.id]: { how: "correct", by, at: TODAY_ISO } }));
  }
  function focusFx(field) {
    const el = document.querySelector(`[data-fx="${field}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const inp = el.querySelector("input, select, textarea, button");
    if (inp) setTimeout(() => inp.focus(), 320);
  }

  // ── Lines ───────────────────────────────────────────────────────────────
  function addRow() { setItems((p) => [...p, { ...blankLine(), taxes: defaultTaxes(customer, null) }]); }
  function updateRow(i, patch) { setItems((p) => p.map((it, idx) => (idx === i ? { ...it, ...patch } : it))); }
  function delRow(i) { setItems((p) => (p.length > 1 ? p.filter((_, idx) => idx !== i) : [blankLine()])); }
  // Picking an item COPIES its sales price and the category's revenue account
  // onto the line; editing the item later never restates this invoice.
  function onPickItem(i, x) {
    const kind = x.item_type === "service" ? "service" : "product";
    setItems((prev) => prev.map((it, idx) => {
      if (idx !== i) return it;
      const next = { ...it, desc: x.name, sku: x.sku, unit: x.primary_unit || "unit", price: x.sales_price || it.price || 0, kind, kindLabel: ITEM_KIND_LABEL[x.item_type] || "", acct: revenueAcctFor(x) };
      if (!it.taxTouched) next.taxes = defaultTaxes(customer, kind);
      return next;
    }));
  }
  function onRowText(i, value) {
    const x = sellable.find((p) => p.name.toLowerCase() === value.trim().toLowerCase());
    if (x) { onPickItem(i, x); return; }
    updateRow(i, { desc: value, sku: "", kind: null, kindLabel: "", acct: DEFAULT_ACCOUNTS.revenue });
  }

  // ── Attachments ─────────────────────────────────────────────────────────
  const hasType = (t) => attachments.some((a) => a.type === t);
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
    if (a?.fromOCR) { setSourceDoc(null); setUploadedFile(""); }
    setPreviewTab(0);
  }

  const previewTabs = attachments.map((a) => ({ key: `a-${a.type}-${a.name}`, label: a.type === "invoice" ? a.name : `${ATTACH_LABEL[a.type]}${attachments.filter((x) => x.type === a.type).length > 1 ? ` · ${a.name}` : ""}`, attach: a }));
  const showPreview = previewOpen && previewTabs.length > 0;
  const activeTab = previewTabs[Math.min(previewTab, previewTabs.length - 1)];

  // ── Resizable split (form 580–826 px) ───────────────────────────────────
  function startDrag(e) {
    e.preventDefault();
    const left = bodyRef.current?.getBoundingClientRect().left || 0;
    const move = (ev) => setSplitW(Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, ev.clientX - left)));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); document.body.style.cursor = ""; };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    document.body.style.cursor = "col-resize";
  }
  function nudgeSplit(e) {
    if (e.key === "ArrowLeft") setSplitW((w) => Math.max(SPLIT_MIN, w - 20));
    if (e.key === "ArrowRight") setSplitW((w) => Math.min(SPLIT_MAX, w + 20));
  }

  // ── Dirty tracking (Cancel asks before discarding) ──────────────────────
  const snapshot = JSON.stringify([customerId, invNo, currency, fxRate, date, due, postingDate, salesOrder, deliveryOrder, contract, items, fakturPajak, bankId, attachments, memo, resolutions]);
  const [baseline, setBaseline] = useState(null);
  useEffect(() => {
    if (baseline === null) setBaseline(snapshot);
  }, [baseline, snapshot]);
  const dirty = baseline !== null && snapshot !== baseline;
  const backTo = editing ? `/invoices/${editing.id}` : "/invoices";
  function onCancel() {
    if (dirty) setConfirmDiscard(true);
    else navigate(backTo);
  }

  // ── Save ────────────────────────────────────────────────────────────────
  const missing = !customer ? "Pick a customer"
    : total <= 0 ? "Add at least one line item"
      : source === "upload" && !invNo.trim() ? "Enter the invoice number printed on the PDF"
        : !date || !due || !postingDate ? "Fill in the invoice, due and posting dates"
          : !isIdr && !rate ? "Enter the exchange rate"
            : null;
  const submitReason = missing || (blockingOpen ? "Resolve the blocking exceptions to submit" : null);
  const canSaveDraft = !!customer;
  const canSubmit = !submitReason;

  function recordFields() {
    const { id, returned, approval, ...rest } = draftInvoice;
    return {
      ...rest,
      fromAI: aiFilled,
      ppnRate: ppn > 0 && dpp ? ppn / dpp : undefined,
      ...(isIdr ? {} : { fcyTotal: totalF }),
    };
  }

  function save(approval) {
    if (!customer) { showToast("Pick a customer first"); return; }
    if (editing) {
      const { fromAI, ...patch } = recordFields();
      updateInvoice(editing.id, patch, { type: "edited", action: "Invoice edited", by });
      if (approval === "review") {
        updateInvoice(editing.id, { approval: "review", returned: null }, { type: "submitted", action: "Submitted for review", by });
      }
      const notice = approval === "review" ? "Invoice submitted for review" : "Changes saved";
      showToast(notice);
      setBaseline(snapshot);
      setTimeout(() => navigate(`/invoices/${editing.id}`, { state: { notice } }), 600);
      return;
    }
    const rec = addInvoice({ ...recordFields(), approval });
    const notice = approval === "review" ? "Invoice submitted for review" : "Draft saved";
    showToast(notice);
    setBaseline(snapshot);
    setTimeout(() => navigate(`/invoices/${rec.id}`, { state: { notice } }), 600);
  }

  function onSaveDraft() { save("draft"); }
  function onSubmit() {
    if (!canSubmit) {
      setSubmitTried(true);
      setAttnOpen(true);
      formScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      showToast(submitReason);
      return;
    }
    save("review");
  }

  // ── Not editable / not found ────────────────────────────────────────────
  // (Checked against the invoice as it was when the page opened, so the form
  // stays up while a just-submitted invoice navigates away.)
  if (editId && !init) {
    return (
      <div className="bd-page bc-page">
        <div className="bc-head">
          <button type="button" className="bc-back" onClick={() => navigate("/invoices")}>{Ico.back}Back to invoices</button>
          <div className="bc-title">{editing ? editing.customerName : "Invoice not found"}</div>
        </div>
        <div className="bc-form">
          <section className="bc-card">
            <div className="bc-muted">
              {editing
                ? "Only a draft or a returned invoice can be edited. This one is past review — open it to see its status."
                : `There is no invoice ${editId}.`}
            </div>
            {editing && <div><button type="button" className="bc-btn primary" onClick={() => navigate(`/invoices/${editing.id}`)}>Open the invoice</button></div>}
          </section>
        </div>
      </div>
    );
  }

  const cur = currency;
  const arAcct = COA_BY_CODE[arCode];

  return (
    <div className="bd-page bc-page iu-page">
      {/* ── Header ─────────────────────────────────────────────────── */}
      <div className="bc-head">
        <button type="button" className="bc-back" onClick={onCancel}>{Ico.back}{editing ? "Back to invoice" : "Back to invoices"}</button>
        <div className="bc-title">
          {customer ? (
            <>
              <span>{customer.name}</span>
              {totalF > 0 && <><span className="bc-title-dot" aria-hidden>•</span><span className="bc-title-amt" title="Net receivable">{cur} {fmtMoney(netF)}</span></>}
            </>
          ) : "Create New Invoice"}
          {editing?.returned && <span className="iu-returned-pill">Returned</span>}
          {!showPreview && previewTabs.length > 0 && (
            <button type="button" className="bc-show-preview" onClick={() => setPreviewOpen(true)}>{Ico.file}Show document preview</button>
          )}
        </div>
      </div>

      <div className={`bc-body${showPreview ? " split" : ""}`} ref={bodyRef}>
        <div className="bc-form-scroll" ref={formScrollRef} style={showPreview ? { flex: `0 0 ${splitW}px` } : undefined}>
          <div className="bc-form">
            {/* Upload */}
            <input ref={fileRef} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.heic,application/pdf,image/png,image/jpeg,image/heic"
              onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
            {!upload && (
              <div className={`bc-upload iu-upload${dragOver ? " over" : ""}${uploadErr ? " err" : ""}`}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); onFiles(e.dataTransfer.files); }}>
                <div className="bc-upload-ico">{uploadErr ? Ico.danger : Ico.upload}</div>
                <div className="bc-upload-txt">
                  {uploadErr ? (
                    <>
                      <div className="bc-upload-title iu-err-title">{uploadErr.title}</div>
                      <div className="bc-upload-sub">{uploadErr.detail}</div>
                    </>
                  ) : (
                    <>
                      <div className="bc-upload-title">{uploadedFile ? "Upload another invoice file to replace this one" : "Upload the invoice file to auto-fill this invoice"}</div>
                      <div className="bc-upload-sub">PDF (.pdf), PNG (.png), JPG (.jpg), or HEIC (.heic)<span className="bc-dot" />Max 20 MB</div>
                    </>
                  )}
                </div>
                <button type="button" className="bc-btn primary" onClick={() => fileRef.current?.click()}>{Ico.folder}{uploadErr ? "Try Again" : "Browse Files"}</button>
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
                  <div className="bc-banner-sub">Check each field against the Document Preview before submitting. Klay gives the invoice its own number when it's posted; the number printed on the PDF stays as a reference.</div>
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
                          {e.severity !== "blocking" && (
                            <button type="button" className="bc-btn outline sm" onClick={() => resolveFx(e)}>{Ico.check}This is Correct</button>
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

            {/* Invoice Information */}
            <section className="bc-card">
              <h3 className="bc-card-title">Invoice Information</h3>
              <div className="bc-grid3">
                <div className={`bc-fld${flagCls("customer")}`} data-fx="customer">
                  <label htmlFor="iu-customer">Customer</label>
                  <CustomerPicker id="iu-customer" value={customerId} customers={pickable} onChange={pickCustomer} onGoToMaster={() => navigate("/customers/new")} />
                  <FieldMsg msg={fieldMsgs.customer} />
                </div>
                <div className={`bc-fld${flagCls("invNo")}`} data-fx="invNo">
                  <label htmlFor="iu-invno">Invoice Number</label>
                  <input id="iu-invno" className="bc-input bc-mono" type="text" value={invNo} placeholder="000"
                    title="The number printed on the uploaded invoice. Klay gives its own number when the invoice is posted."
                    onChange={(e) => setInvNo(e.target.value)} />
                  <FieldMsg msg={fieldMsgs.invNo} />
                </div>
                <div className="bc-fld">
                  <label htmlFor="iu-cur">Currency</label>
                  <div className="bc-native-sel">
                    <select id="iu-cur" className="bc-input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                      {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    {Ico.chev}
                  </div>
                </div>
                <div className={`bc-fld${flagCls("date")}`} data-fx="date">
                  <label htmlFor="iu-date">Invoice Date</label>
                  <input id="iu-date" className="bc-input bc-mono" type="date" value={date} onChange={(e) => changeDate(e.target.value)} />
                  <FieldMsg msg={fieldMsgs.date} />
                </div>
                <div className="bc-fld">
                  <label htmlFor="iu-due">Payment Due Date</label>
                  <input id="iu-due" className="bc-input bc-mono" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
                  {customer && <div className="bc-help">{customer.top || "NET 30"} from the customer's terms</div>}
                </div>
                <div className="bc-fld">
                  <label htmlFor="iu-post">Posting Date</label>
                  <input id="iu-post" className="bc-input bc-mono" type="date" value={postingDate} onChange={(e) => setPostingDate(e.target.value)} />
                </div>
                {!isIdr && (
                  <div className={`bc-fld${flagCls("fxRate")}`} data-fx="fxRate">
                    <label htmlFor="iu-fx">Exchange Rate</label>
                    <MoneyInput id="iu-fx" value={fxRate} onChange={setFxRate} className="bc-left" />
                    {fieldMsgs.fxRate ? <FieldMsg msg={fieldMsgs.fxRate} /> : <div className="bc-help">IDR per 1 {currency}, used to book this invoice in IDR</div>}
                  </div>
                )}
              </div>
            </section>

            {/* References */}
            <section className="bc-card">
              <h3 className="bc-card-title">References</h3>
              <div className="bc-grid3">
                <div className="bc-fld">
                  <label htmlFor="iu-so">Sales Order <span className="bc-opt">optional</span></label>
                  <input id="iu-so" className="bc-input bc-mono" type="text" value={salesOrder} onChange={(e) => setSalesOrder(e.target.value)} placeholder="000" />
                </div>
                <div className="bc-fld">
                  <label htmlFor="iu-do">Delivery Order <span className="bc-opt">optional</span></label>
                  <input id="iu-do" className="bc-input bc-mono" type="text" value={deliveryOrder} onChange={(e) => setDeliveryOrder(e.target.value)} placeholder="000" />
                </div>
                <div className="bc-fld">
                  <label htmlFor="iu-contract">Contract <span className="bc-opt">optional</span></label>
                  <input id="iu-contract" className="bc-input bc-mono" type="text" value={contract} onChange={(e) => setContract(e.target.value)} placeholder="000" />
                </div>
              </div>
            </section>

            {/* Line Items */}
            <section className="bc-card" data-fx="items">
              <h3 className="bc-card-title">Line Items</h3>
              <div className={`bc-table-box${flagCls("items")}${flagCls("total")}`} data-fx="total">
                <div className="bc-table-scroll">
                  <table className="bc-lines iu-lines">
                    <colgroup>
                      <col style={{ width: 188 }} /><col style={{ width: 64 }} /><col style={{ width: 150 }} /><col style={{ width: 124 }} />
                      <col style={{ width: 150 }} /><col style={{ width: 36 }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th>Description</th>
                        <th className="r">Qty</th>
                        <th className="r">Unit Price ({cur})</th>
                        <th className="r">Discount ({cur})</th>
                        <th>Tax</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((it, i) => (
                        <tr key={i}>
                          <td>
                            <ItemPicker value={it.desc} products={sellable}
                              onText={(v) => onRowText(i, v)} onPick={(x) => onPickItem(i, x)}
                              onGoToMaster={() => navigate("/items/new")} />
                            {it.kindLabel && <div className="bc-cell-sub">{it.kindLabel}</div>}
                          </td>
                          <td>
                            <input className="bc-input bc-num" type="text" inputMode="numeric" value={it.qty || ""} placeholder="000" aria-label="Quantity"
                              onChange={(e) => updateRow(i, { qty: parseInt(e.target.value.replace(/\D/g, ""), 10) || 0 })} />
                          </td>
                          <td><MoneyInput value={it.price} onChange={(v) => updateRow(i, { price: v })} aria-label="Unit price" /></td>
                          <td><MoneyInput value={it.discount} onChange={(v) => updateRow(i, { discount: v })} aria-label="Discount" /></td>
                          <td><TaxPicker line={it} onChange={(patch) => updateRow(i, patch)} onGoToSettings={() => navigate("/tax")} /></td>
                          <td>
                            <button type="button" className="bc-row-del" onClick={() => delRow(i)} aria-label="Remove line">{Ico.x}</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button type="button" className="bc-add-item" onClick={addRow}>{Ico.plus}Add item</button>

                <div className="bc-totals">
                  <div className="bc-trow"><span>Subtotal (Tax Base / DPP)</span><span className="bc-amt">{fmtMoney(grossSum)}</span></div>
                  <div className="bc-trow"><span>Discount</span><span className={`bc-amt${discSum ? " iu-red" : ""}`}>{discSum ? `− (${fmtMoney(discSum)})` : "-"}</span></div>
                  <div className="bc-trow"><span>PPN ({ppnPct}%)</span><span className="bc-amt iu-green">{ppnF ? `+ (${fmtMoney(ppnF)})` : "-"}</span></div>
                  <div className="bc-trow strong"><span>Total (Invoice)</span><span className="bc-amt">{fmtMoney(totalF)}</span></div>
                </div>
                {pphF > 0 && (
                  <div className="bc-totals wht">
                    <div className="bc-trow">
                      <span>PPh 23 ({pphPct}%)</span>
                      <span className="bc-amt iu-red">− ({fmtMoney(pphF)})</span>
                    </div>
                  </div>
                )}
                <div className="bc-net"><span>NET RECEIVABLE ({cur})</span><span className="bc-amt">{fmtMoney(netF)}</span></div>
                <div className="bc-ap">
                  <div className="bc-ap-row">
                    <span>Account Receivable</span>
                    {customer
                      ? <span className="bc-ap-val"><span className="bc-mono-code">{arCode}</span><span className="bc-dot" />{arAcct?.name || "Accounts Receivable"}</span>
                      : <span>-</span>}
                  </div>
                  {customer && <div className="bc-ap-note">Need a different AR account? Add it in the customer's data.</div>}
                </div>
              </div>
              <FieldMsg msg={fieldMsgs.items || fieldMsgs.total} />
              {!isIdr && rate > 0 && totalF > 0 && (
                <div className="bc-help">In IDR at {fmtNum(rate)}: total IDR {fmtMoney(total)}, net receivable IDR {fmtMoney(netReceivable)}.</div>
              )}
            </section>

            {/* Faktur Pajak */}
            <section className="bc-card">
              <div className="bc-fld">
                <label htmlFor="iu-faktur" className="iu-card-lbl">Faktur Pajak Number{ppnF <= 0 && <span className="bc-opt">optional</span>}</label>
                <input id="iu-faktur" className="bc-input bc-mono" type="text" value={fakturPajak} onChange={(e) => setFakturPajak(e.target.value)} placeholder="000.000-00.00000000" />
              </div>
            </section>

            {/* Company Bank Account */}
            <section className="bc-card">
              <h3 className="bc-card-title iu-title-help">
                Company Bank Account
                <span className="iu-help-ico" title="The account the customer pays into — from Settings → Bank Accounts.">{Ico.info}</span>
              </h3>
              <div className="bc-native-sel iu-bank-sel">
                <select className="bc-input" value={bankId} onChange={(e) => setBankId(e.target.value)} aria-label="Company bank account">
                  {RECEIVING_BANKS.map((b) => <option key={b.id} value={b.id}>{bankLabel(b)} — {b.name}{b.currency !== "IDR" ? ` (${b.currency})` : ""}</option>)}
                </select>
                {Ico.chev}
              </div>
              {bank && bank.currency !== currency && (
                <div className="bc-help warn">This account holds {bank.currency}; the invoice is in {currency}.</div>
              )}
            </section>

            {/* Attachment */}
            <section className="bc-card" data-fx="attachments">
              <h3 className="bc-card-title">Attachment</h3>
              {ATTACH_TYPES.filter((t) => hasType(t.key)).map((t) => (
                <div key={t.key} className="bc-att-group">
                  <div className="bc-att-lbl">{t.label}</div>
                  {attachments.map((a, i) => a.type === t.key && (
                    <div key={`${a.name}-${i}`} className="bc-att-file">
                      <span className="bc-att-ico">{Ico.file}</span>
                      <button type="button" className="bc-att-name" onClick={() => { setPreviewOpen(true); setPreviewTab(previewTabs.findIndex((x) => x.attach === a)); }}>{a.name}</button>
                      <span className="bc-att-size"><span className="bc-dot" />{a.size}</span>
                      <button type="button" className="bc-att-del" onClick={() => delAttach(i)} aria-label={`Remove ${a.name}`}>{Ico.x}</button>
                    </div>
                  ))}
                </div>
              ))}
              <div className={`bc-att-chips${flagCls("attachments")}`}>
                {ATTACH_TYPES.map((t) => (
                  <button type="button" key={t.key} className="bc-att-chip" onClick={() => addAttach(t.key)}>{Ico.attach}{t.label}</button>
                ))}
              </div>
              <FieldMsg msg={fieldMsgs.attachments} />
            </section>

            {/* Notes */}
            <section className="bc-card">
              <h3 className="bc-card-title">Notes</h3>
              <textarea aria-label="Notes" className="bc-input bc-textarea" value={memo} maxLength={1000} onChange={(e) => setMemo(e.target.value)} placeholder="Put a note..." />
              <div className="bc-counter">{memo.length}/1000</div>
            </section>

            {/* Journal Entry Preview */}
            {total > 0 && (
              <section className="bc-card" data-fx="gl">
                <div className="bc-je-head">
                  <div>
                    <h3 className="bc-card-title">Journal Entry Preview</h3>
                    <div className="bc-muted">What this invoice will write to the General Ledger when it's posted. This is read-only, edit the fields above to change.</div>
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
            <div className="bc-splitter iu-splitter" role="separator" aria-orientation="vertical" aria-label="Resize the form"
              aria-valuemin={SPLIT_MIN} aria-valuemax={SPLIT_MAX} aria-valuenow={splitW} tabIndex={0}
              onMouseDown={startDrag} onKeyDown={nudgeSplit}><span /></div>
            <aside className="bc-preview">
              <div className="bc-preview-head">
                <div className="bc-preview-title">Document Preview</div>
                <div className="bc-preview-tools">
                  <button type="button" className="bc-icon-btn" onClick={() => showToast(`Download ${activeTab?.attach?.name || "file"}…`)} aria-label="More">{Ico.dots}</button>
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
                {activeTab?.attach?.fromOCR && sourceDoc ? (
                  <UploadedInvoiceDoc doc={sourceDoc} />
                ) : (
                  <div className="bc-doc-empty">
                    {Ico.file}
                    <div className="bc-doc-empty-name">{activeTab?.attach?.name}</div>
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
          {submitReason && (customerId || submitTried || aiFilled || editing)
            ? <span className="danger">{Ico.danger}{submitReason}</span>
            : null}
        </div>
        <div className="bc-footer-btns">
          <button type="button" className="bc-btn outline danger" onClick={onCancel}>{Ico.x}Cancel</button>
          <button type="button" className="bc-btn outline" onClick={onSaveDraft} disabled={!canSaveDraft} title={canSaveDraft ? undefined : "Pick a customer first"}>{Ico.draft}Save as a Draft</button>
          <button type="button" className="bc-btn primary" onClick={onSubmit} disabled={!canSubmit} title={submitReason || undefined}>{Ico.send}Submit for Review</button>
        </div>
      </div>

      {confirmDiscard && (
        <>
          <div className="bd-overlay" onClick={() => setConfirmDiscard(false)} />
          <div className="bd-modal" role="dialog" aria-modal="true" aria-labelledby="iu-discard-title">
            <div className="bd-modal-head">
              <div>
                <div className="bd-modal-title" id="iu-discard-title">Discard your changes?</div>
                <div className="bd-modal-sub">{editing ? "The invoice keeps what was last saved." : "Nothing on this form has been saved."} You can save it as a draft instead.</div>
              </div>
              <button className="bd-modal-close" onClick={() => setConfirmDiscard(false)} aria-label="Close">{Ico.x}</button>
            </div>
            <div className="bd-modal-foot">
              <button className="bd-modal-btn ghost" onClick={() => setConfirmDiscard(false)}>Keep editing</button>
              {canSaveDraft && <button className="bd-modal-btn ghost" onClick={() => { setConfirmDiscard(false); onSaveDraft(); }}>Save as a Draft</button>}
              <button className="bd-modal-btn primary danger" onClick={() => navigate(backTo)}>Discard</button>
            </div>
          </div>
        </>
      )}

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
