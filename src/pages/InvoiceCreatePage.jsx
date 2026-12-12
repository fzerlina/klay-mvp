import { useState, useEffect, useMemo, useRef } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useInvoices } from "../state/InvoicesContext";
import { shipToAddress, useCustomers } from "../state/CustomersContext";
import { formatDate, initials } from "../lib/format";
import { COA_BY_CODE } from "../data/seed/coa";
import { DEFAULT_ACCOUNTS } from "../data/seed/defaultAccounts";
import { PAYMENT_TERMS } from "../data/seed/moduleSettings";
import { COMPANY_BANK_ACCOUNTS } from "../data/seed/bankAccounts";
import {
  INVOICE_SECTIONS, INVOICE_TEMPLATES, DEFAULT_TEMPLATE_ID,
  INVOICE_LANGUAGES, DEFAULT_LANGUAGE, getTemplate,
} from "../data/seed/invoiceTemplates";
import { useTemplateSetups, layoutFromSetup, setupLabel, TEMPLATE_SETTINGS_PATH } from "../lib/invoiceTemplateSetup";
import { INVOICE_SAMPLE } from "../lib/invoiceSample";
import { TAX_PRESETS, DEFAULT_TAX, presetTax, parseBase, computeTax, taxChipLabel } from "../lib/invoiceTax";
import { TAX_CODES } from "../data/seed/taxCodes";
import { newDraftId, nextInvoiceNumber } from "../lib/invoiceNumbering";
import InvoiceDocument, { invoiceTotals, lineNet, lineTaxAmount } from "../components/InvoiceDocument";
import { terbilang } from "../lib/terbilang";
import "./modules.css";
import "./invoice-create.css";
import "./bill-detail.css";
import "./invoice-template.css";

// Create Invoice — Manual PDF Invoice Creation (Linear P-TRA-29, MVP scope
// as of 7 Dec 2026).
//
// Entry (9 Dec 2026): one popup on the Invoices list — "Upload existing PDF"
// or "Create PDF from a template" (the template is picked in that popup).
// No gate modals here.
//
// Upload (?mode=upload): the invoice was made outside Klay. Klay reads the
//    PDF, fills the fields, and "Record Invoice" numbers it in the Klay series
//    and posts it. The number printed on the PDF is kept as a reference.
// Template (?mode=template&template=goods|services|simple):
// 1. The template comes from the popup ("Change template" switches it).
// 2. Then the Bill-style page: fields on the left, the A4 PDF preview on the
//    right. Which fields show and what they're called come from that
//    template's setup in Settings → Invoice templates; the invoice itself
//    doesn't change them.
// 3. No approval in the MVP. Download PDF issues the invoice: it gets its
//    number and posts. Save Draft keeps it as DRAFT-XXXX.

function CustomerCombobox({ value, onChange, customers }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const selected = customers.find((c) => c.id === value);
  const q = search.toLowerCase();
  const list = customers.filter(
    (c) => !q || c.name.toLowerCase().includes(q) || (c.address || "").toLowerCase().includes(q),
  );

  return (
    <div className="cust-combo" ref={ref}>
      <button type="button" className={`cust-combo-btn${open ? " open" : ""}`} onClick={() => setOpen(!open)}>
        {selected ? (
          <>
            <span className="cust-combo-name">{selected.name}</span>
            <span className="cust-combo-addr">{selected.address}</span>
          </>
        ) : (
          <span className="cust-combo-placeholder">Pick a customer…</span>
        )}
        <svg className="cust-combo-chev" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9" /></svg>
      </button>
      {open && (
        <div className="cust-combo-pop">
          <div className="cust-combo-search">
            <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or address…" autoFocus />
          </div>
          <div className="cust-combo-list">
            {list.length === 0 && <div className="cust-combo-empty">No matching customer</div>}
            {list.map((c) => (
              <div
                key={c.id}
                className={`cust-combo-item${value === c.id ? " selected" : ""}`}
                onClick={() => { onChange(c.id); setOpen(false); setSearch(""); }}
              >
                <div className="cust-combo-item-av">{initials(c.name)}</div>
                <div className="cust-combo-item-body">
                  <div className="cust-combo-item-name">{c.name}</div>
                  <div className="cust-combo-item-addr">{c.address}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const PRODS = [
  { id: "P1", name: "Division A — Premium Retail Pack", unit: "pack", price: 2500000, sku: "DIV-A-PREM" },
  { id: "P2", name: "Division A — Standard Retail Pack", unit: "pack", price: 2200000, sku: "DIV-A-STD" },
  { id: "P3", name: "Division B — Premium Packaging", unit: "unit", price: 225000, sku: "DIV-B-PREM" },
  { id: "P4", name: "Division B — Standard Packaging", unit: "unit", price: 175000, sku: "DIV-B-STD" },
  { id: "P5", name: "Division B — Wholesale Pack", unit: "unit", price: 150000, sku: "DIV-B-GRO" },
  { id: "P6", name: "Setup & Training Service", unit: "service", price: 2000000, sku: "SVC-SETUP" },
  { id: "P7", name: "Monthly Consulting Service", unit: "service", price: 5000000, sku: "SVC-CONS" },
];

const UNITS = ["unit", "pack", "kg", "service", "buah", "set"];
const STAGE_LABEL = { draft: "Draft", issued: "Issued" };
const TODAY_ISO = "2025-04-23";
const CUSTOMER_TERMS = PAYMENT_TERMS.filter((t) => t.customers);
const VAT_OUTPUT_ACCOUNT = TAX_CODES.find((t) => t.code === "ppn_keluaran")?.account || "2-2100";
const RECEIVING_BANKS = COMPANY_BANK_ACCOUNTS.filter((b) => b.active && b.currency === "IDR" && b.group === "operating");

function fmtNum(n) {
  if (!n) return "0";
  return Number(n).toLocaleString("id-ID");
}

function termDays(code) {
  const t = PAYMENT_TERMS.find((p) => p.code === code);
  if (t) return t.days;
  const m = /(\d+)/.exec(code || "");
  return m ? Number(m[1]) : 0;
}

function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d.getTime())) return iso;
  d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const XSvg = () => <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>;
const PlusSvg = () => <svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>;

// One field of the invoice, as the template setup names it. Hovering it
// lights the same field on the PDF preview.
function FieldRow({ fieldKey, label, onHover, children }) {
  return (
    <div
      className="itf-row"
      data-field-row={fieldKey}
      onMouseEnter={() => onHover(fieldKey)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(fieldKey)}
      onBlur={() => onHover(null)}
    >
      <div className="itf-row-body form-fld">
        <label>{label}</label>
        {children}
      </div>
    </div>
  );
}

// A line's tax, as in the KLAY line-item design: "+ Add tax" in the Tax
// column opens a small editor — pick a preset, edit the formula (rate × base
// of the line's DPP), or type the amount. "Apply to all lines" copies it.
function TaxCell({ tax, net, name, onChange, onApplyAll, lineCount }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  // The line table scrolls sideways, which would clip a popover inside it, so
  // the editor is placed on the screen under the chip; scrolling closes it.
  function openEditor() {
    const r = ref.current?.getBoundingClientRect();
    if (r) {
      // Open upwards when there is no room below the chip.
      const top = r.bottom + 230 > window.innerHeight ? Math.max(8, r.top - 226) : r.bottom + 4;
      setPos({ top, left: Math.max(8, Math.min(r.left, window.innerWidth - 316)) });
    }
    setOpen(true);
  }
  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onScroll = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("scroll", onScroll, true);
    return () => { document.removeEventListener("mousedown", onDoc); window.removeEventListener("scroll", onScroll, true); };
  }, [open]);
  const t = tax ? computeTax(net, tax) : null;
  const edit = (patch) => onChange({ ...tax, ...patch, preset: "custom", mode: "formula" });
  return (
    <div className="itf-taxcell" ref={ref}>
      {tax ? (
        <button
          type="button" className="itf-taxchip set"
          onClick={() => (open ? setOpen(false) : openEditor())}
          title={`${taxChipLabel(tax, name)} = Rp ${fmtNum(t.amount)} · click to edit`}
        >
          {/* Compact so the line table stays readable: "12% × 11/12" or the amount */}
          <span>{tax.mode === "amount" ? fmtNum(t.amount) : taxChipLabel(tax, "").trim()}</span>
        </button>
      ) : (
        <button type="button" className="itf-taxchip" onClick={() => { onChange(DEFAULT_TAX); openEditor(); }}>
          <PlusSvg /> Add tax
        </button>
      )}
      {open && tax && (
        <div className="itf-taxpop" style={pos || undefined} role="dialog" aria-label={`${name} on this line`}>
          <select value={tax.preset} onChange={(e) => onChange(presetTax(e.target.value, tax))} aria-label={`${name} formula`}>
            {TAX_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
          {tax.mode === "amount" ? (
            <label className="itf-tax-fld">
              <span>Amount (Rp)</span>
              <input
                type="text" className="itf-mono" style={{ textAlign: "right" }} autoFocus
                value={fmtNum(tax.amount)}
                onChange={(e) => onChange({ ...tax, amount: parseInt(e.target.value.replace(/\D/g, "")) || 0 })}
              />
            </label>
          ) : (
            <div className="itf-tax-grid">
              <label className="itf-tax-fld">
                <span>Rate %</span>
                <input type="text" inputMode="decimal" value={tax.rate} onChange={(e) => edit({ rate: e.target.value.replace(",", ".") })} style={{ textAlign: "right" }} />
              </label>
              <label className="itf-tax-fld">
                <span>Base × DPP</span>
                <input type="text" value={tax.base} onChange={(e) => edit({ base: e.target.value })} placeholder="1 or 11/12" style={{ textAlign: "right" }} />
              </label>
            </div>
          )}
          <div className="itf-tax-sum">
            {tax.mode === "amount"
              ? <>Typed in: <strong>Rp {fmtNum(t.amount)}</strong></>
              : <>DPP {fmtNum(net)}{parseBase(tax.base) !== 1 && <> × {String(tax.base).trim()}</>} × {Number(tax.rate) || 0}% = <strong>{fmtNum(t.amount)}</strong></>}
          </div>
          <div className="itf-taxpop-foot">
            <button type="button" className="itf-link danger" onClick={() => { onChange(null); setOpen(false); }}>Remove</button>
            {lineCount > 1 && <button type="button" className="itf-link" onClick={() => { onApplyAll(tax); setOpen(false); }}>Apply to all lines</button>}
            <button type="button" className="itf-taxpop-done" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}

function TemplateThumb({ template, setup }) {
  return (
    <div className="itf-thumb" aria-hidden>
      <div className="itf-thumb-scale">
        <InvoiceDocument template={template} layout={layoutFromSetup(setup)} setup={setup} data={INVOICE_SAMPLE} lang={DEFAULT_LANGUAGE} />
      </div>
    </div>
  );
}

export default function InvoiceCreatePage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const isUpload = params.get("mode") === "upload";
  const tplParam = params.get("template");
  const { invoices, addInvoice } = useInvoices();
  const setups = useTemplateSetups();

  // Lifecycle (MVP): draft → issued. A draft never uses a number;
  // downloading the PDF issues the invoice, numbers it and posts it.
  const [draftId] = useState(newDraftId);
  const [recordId, setRecordId] = useState(null);
  const record = invoices.find((i) => i.id === recordId);
  const stage = record ? "issued" : "draft";
  const locked = stage !== "draft";

  // The only popup left: "Change template", opened from the form.
  const [gate, setGate] = useState(null);
  const [templateId, setTemplateId] = useState(INVOICE_TEMPLATES.some((t) => t.id === tplParam) ? tplParam : DEFAULT_TEMPLATE_ID);
  const [gateChoice, setGateChoice] = useState(templateId);
  // Upload mode: the PDF that was read, and the number printed on it.
  const [uploaded, setUploaded] = useState(null); // { name, size }
  const [pdfNo, setPdfNo] = useState("");
  const [scanKind, setScanKind] = useState("invoice");
  const template = getTemplate(templateId);
  // The template's saved setup decides the fields and their labels.
  const setup = setups[templateId];
  const layout = useMemo(() => layoutFromSetup(setup), [setup]);
  const [hoverField, setHoverField] = useState(null);

  const [scanning, setScanning] = useState(false);
  const [scanPhase, setScanPhase] = useState(0);
  const [aiFilled, setAiFilled] = useState(false);
  const [toast, setToast] = useState("");
  const toastTmr = useRef(null);

  // Invoice fields
  const [custId, setCustId] = useState("");
  const [custPO, setCustPO] = useState("");
  const [date, setDate] = useState(TODAY_ISO);
  const [terms, setTerms] = useState("NET 30");
  const [due, setDue] = useState(addDays(TODAY_ISO, 30));
  const [deliveryDate, setDeliveryDate] = useState("");
  const [salesperson, setSalesperson] = useState("");
  const [reference, setReference] = useState("");
  const [deliveryNote, setDeliveryNote] = useState("");
  const [servicePeriod, setServicePeriod] = useState("");
  const [lang, setLang] = useState(DEFAULT_LANGUAGE);
  const [memo, setMemo] = useState("");
  const [items, setItems] = useState([]); // {desc, sku, qty, unit, price, discount}
  const [attachments, setAttachments] = useState([]);
  const [bankId, setBankId] = useState(RECEIVING_BANKS[0]?.id || "");

  // Customer Master (12 Dec 2026): the live customer list, Active ones pickable.
  const { customers } = useCustomers();
  const customer = useMemo(() => customers.find((c) => c.id === custId), [customers, custId]);
  const bankAccount = RECEIVING_BANKS.find((b) => b.id === bankId);
  const filledItems = items.filter((it) => it.desc);
  const taxOn = layout.totals.includes("tax");
  const totals = invoiceTotals(filledItems, taxOn);

  // The draft id until downloading gives the real number.
  const invNo = record ? record.invNo : draftId;
  const nextNo = nextInvoiceNumber(invoices, date);

  // A template whose setup has no Discount column can't carry line discounts.
  useEffect(() => {
    if (!layout.lines.includes("discount")) setItems((p) => (p.some((it) => Number(it.discount)) ? p.map((it) => ({ ...it, discount: 0 })) : p));
  }, [layout]);

  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 2400);
  }

  // "Create Invoice" on a customer in Master Data lands here with ?customer=….
  useEffect(() => {
    const cid = params.get("customer");
    if (cid && customers.some((c) => c.id === cid)) pickCustomer(cid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Customer, dates, terms ────────────────────────────────────────
  function pickCustomer(id) {
    setCustId(id);
    const c = customers.find((x) => x.id === id);
    if (c?.top) {
      setTerms(c.top);
      setDue(addDays(date, termDays(c.top)));
    }
  }
  function changeDate(v) {
    setDate(v);
    setDue(addDays(v, termDays(terms)));
  }
  function changeTerms(code) {
    setTerms(code);
    setDue(addDays(date, termDays(code)));
  }

  // ── Template ──────────────────────────────────────────────────────
  function confirmGateTemplate(id = gateChoice) {
    setGate(null);
    switchTemplate(id);
  }
  function closeTemplateGate() {
    setGate(null);
  }
  // Values typed so far stay; only the fields shown change.
  function switchTemplate(id) {
    if (id === templateId) return;
    setTemplateId(id);
    showToast(`Switched to the ${getTemplate(id).name} template`);
  }

  // ── Upload → AI prefill ─────────────────────────────────────────
  // Upload mode reads the invoice PDF itself; template mode can still
  // auto-fill from the customer's PO. Both run inline — no popup.
  function simulateScan(kind = isUpload ? "invoice" : "po") {
    setScanKind(kind);
    setScanning(true);
    setScanPhase(0);
    setTimeout(() => setScanPhase(1), 1300);
    setTimeout(() => setScanPhase(2), 2600);
    setTimeout(() => {
      const c = customers.find((x) => x.id === "C004");
      setCustId("C004");
      setCustPO("PO-HMS-2025-007");
      setDate("2025-04-20");
      setTerms(c.top);
      setDue(addDays("2025-04-20", termDays(c.top)));
      setDeliveryDate("2025-04-24");
      setMemo("Regular Q2 order — thank you for your business.");
      setItems([{ desc: "Division A — Standard Retail Pack", sku: "DIV-A-STD", qty: 20, unit: "pack", price: 2200000, discount: 0 }]);
      if (kind === "invoice") {
        setPdfNo("INV/HMS/2025/0412");
        setUploaded({ name: "INV-HMS-2025-0412.pdf", size: "PDF · 1.8 MB" });
        setAttachments([{ name: "INV-HMS-2025-0412.pdf", size: "PDF · 1.8 MB", fromPdf: true }]);
      } else {
        setAttachments([{ name: "PO-HMS-2025-007.pdf", size: "PDF · 2.4 MB", fromPO: true }]);
      }
      setAiFilled(true);
      setScanning(false);
    }, 3300);
  }

  // ── Line items ───────────────────────────────────────────────────
  function addRow() {
    setItems((p) => [...p, { desc: "", sku: "", qty: 1, unit: "unit", price: 0, discount: 0 }]);
  }
  function updateRow(i, patch) {
    setItems((p) => p.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  }
  function delRow(i) {
    setItems((p) => p.filter((_, idx) => idx !== i));
  }
  // Free text (services) or a product from the list (goods): picking a
  // product fills its code, unit and price.
  function onRowDesc(i, value) {
    const p = PRODS.find((x) => x.name === value);
    updateRow(i, p ? { desc: p.name, sku: p.sku, unit: p.unit, price: p.price } : { desc: value });
  }
  function addAttach() {
    const names = ["dokumen_po.pdf", "lampiran_contract.pdf", "evidence_order.jpg"];
    setAttachments((p) => [...p, { name: names[Math.floor(Math.random() * names.length)], size: "PDF · 1.2 MB", fromPO: false }]);
  }
  function delAttach(i) {
    setAttachments((p) => p.filter((_, idx) => idx !== i));
  }

  // ── Save draft / download ────────────────────────────────────────
  function buildDraft(issue = false) {
    if (!customer) return null;
    return {
      customer: customer.id,
      customerName: customer.name,
      custCode: customer.code,
      custEmail: customer.contacts?.[0]?.email || "",
      custPO: custPO || "—",
      draftId,
      approval: issue ? "issued" : "draft",
      date,
      due,
      dpp: totals.dpp,
      ppn: totals.tax,
      total: totals.total,
      // Each line keeps its tax; ppn / ppnRate are what the Tax Register reads.
      items: filledItems.map((it) => {
        const net = lineNet(it);
        const { tax: lt, ...rest } = it;
        if (!taxOn || !lt) return { ...rest, subtotal: net };
        const ppn = lineTaxAmount(it);
        return { ...rest, subtotal: net, tax: lt, ppn, ppnRate: net ? ppn / net : null };
      }),
      fromAI: aiFilled,
      memo,
      pdf: {
        templateId,
        // The setup as it was when this invoice was made, so a later change
        // in Settings doesn't rewrite an issued invoice.
        layout,
        labels: setup.labels,
        terms,
        deliveryDate,
        salesperson,
        reference,
        lang,
        deliveryNote,
        servicePeriod,
        bankAccountId: bankId,
      },
    };
  }
  function checkReady() {
    if (!customer) { showToast("Pick a customer first"); return false; }
    if (!filledItems.length) { showToast("Add at least 1 item"); return false; }
    return true;
  }
  function onSaveDraft() {
    if (!checkReady()) return;
    addInvoice(buildDraft(false));
    showToast("Draft saved");
    setTimeout(() => navigate("/invoices"), 600);
  }
  // Downloading issues the invoice: it is numbered and posted, and the PDF
  // is the copy on record. Later downloads give the same copy.
  function onDownload() {
    if (record) { showToast(`Downloaded ${record.invNo}.pdf`); return; }
    if (!checkReady()) return;
    const rec = addInvoice(buildDraft(true));
    setRecordId(rec.id);
    showToast(`Issued as ${rec.invNo} — ${rec.invNo}.pdf downloaded`);
  }

  // Upload mode: record the invoice in the Klay number series; the number
  // printed on the PDF is kept as a reference.
  function onRecord() {
    if (record) { navigate("/invoices"); return; }
    if (!checkReady()) return;
    const d = buildDraft(true);
    const rec = addInvoice({ ...d, source: "upload", pdf: { ...d.pdf, uploadedFile: uploaded?.name, uploadedNo: pdfNo.trim() || undefined } });
    setRecordId(rec.id);
    showToast(`Recorded as ${rec.invNo}`);
  }

  const canSubmit = !!customer && filledItems.length > 0 && totals.total > 0 && (!isUpload || !!uploaded);
  // The form speaks the app's language, using the setup's English labels;
  // the PDF follows `lang`.
  const L = (key) => setupLabel(setup, key, "en");

  // ── Field controls (left form) ───────────────────────────────────
  function control(key) {
    switch (key) {
      case "invNo":
        return (
          <div>
            {record ? (
              <div className="itf-static itf-mono itf-strong">{invNo}</div>
            ) : (
              <div className="itf-static">
                <span className="itf-mono">{draftId}</span>
                <span className="itf-static-note">Numbered when you {isUpload ? "record it" : "download"} · next {nextNo}</span>
              </div>
            )}
            {isUpload && uploaded && (
              <div className="itf-static itf-pdfno">
                <span className="itf-static-note">Printed on the PDF</span>
                <input type="text" className="itf-mono" value={pdfNo} onChange={(e) => setPdfNo(e.target.value)} placeholder="Number on the uploaded PDF" disabled={!!record} aria-label="Number printed on the PDF" />
              </div>
            )}
          </div>
        );
      case "date":
        return <input type="date" value={date} onChange={(e) => changeDate(e.target.value)} />;
      case "due":
        return <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />;
      case "custPO":
        return <input type="text" value={custPO} onChange={(e) => setCustPO(e.target.value)} placeholder="Customer's PO number" className="itf-mono" />;
      case "terms":
        return (
          <select value={terms} onChange={(e) => changeTerms(e.target.value)}>
            {CUSTOMER_TERMS.map((t) => <option key={t.code} value={t.code}>{t.code} — {t.description}</option>)}
          </select>
        );
      case "deliveryDate":
        return <input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} />;
      case "salesperson":
        return <input type="text" value={salesperson} onChange={(e) => setSalesperson(e.target.value)} placeholder="Who handled this sale" />;
      case "deliveryNote":
        return <input type="text" value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} placeholder="Surat jalan number, e.g. SJ-2025-0412" className="itf-mono" />;
      case "servicePeriod":
        return <input type="text" value={servicePeriod} onChange={(e) => setServicePeriod(e.target.value)} placeholder="e.g. 1–30 Apr 2025" />;
      case "pph23Note":
        return <div className="itf-static">Tells the customer to withhold 2% PPh 23 and send the withholding slip (bukti potong). Fixed text.</div>;
      case "reference":
        return <input type="text" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Contract, quotation or project reference" />;
      case "billTo":
        return <CustomerCombobox value={custId} onChange={pickCustomer} customers={customers.filter((c) => c.active !== false || c.id === custId)} />;
      case "shipTo":
        return <div className="itf-static">{customer ? shipToAddress(customer) : "From the customer record"}</div>;
      case "attention": {
        const ct = customer?.contacts?.[0];
        return <div className="itf-static">{ct ? `${ct.name}${ct.title && ct.title !== "—" ? `, ${ct.title}` : ""}` : "The customer's primary contact"}</div>;
      }
      case "subtotal":
        return <div className="itf-static itf-mono">Rp {fmtNum(totals.subtotal)}</div>;
      case "tax":
        return (
          <div className="itf-static itf-static-col">
            {totals.groups.length === 0 ? (
              <span className="itf-static-muted">No tax yet — add it per line in the Tax column above.</span>
            ) : totals.groups.map((g) => (
              <span key={g.key} className="itf-tax-row">
                <span>{taxChipLabel(g, L("tax"))} · {g.lines} line{g.lines === 1 ? "" : "s"}</span>
                <span className="itf-mono">Rp {fmtNum(g.amount)}</span>
              </span>
            ))}
          </div>
        );
      case "total":
        return <div className="itf-static itf-mono itf-strong">Rp {fmtNum(totals.total)}</div>;
      case "amountWords":
        return <div className="itf-static itf-italic">{terbilang(totals.total)}</div>;
      case "bankAccount":
        return (
          <select value={bankId} onChange={(e) => setBankId(e.target.value)}>
            {RECEIVING_BANKS.map((b) => <option key={b.id} value={b.id}>{b.bank} · {b.number} — {b.name}</option>)}
          </select>
        );
      case "notes":
        return <textarea value={memo} onChange={(e) => setMemo(e.target.value)} rows={3} placeholder="Payment instructions or a note to the customer…" />;
      default:
        return null;
    }
  }

  // Line-table cell editors, in the PDF's column order
  function lineCell(key, it, i) {
    switch (key) {
      case "lineTax":
        return (
          <TaxCell
            tax={it.tax}
            net={lineNet(it)}
            name={L("tax")}
            lineCount={items.length}
            onChange={(t) => updateRow(i, { tax: t })}
            onApplyAll={(t) => setItems((p) => p.map((x) => ({ ...x, tax: { ...t } })))}
          />
        );
      case "lineNo":
        return <span className="itf-lineno">{String(i + 1).padStart(2, "0")}</span>;
      case "sku":
        return <input type="text" value={it.sku || ""} onChange={(e) => updateRow(i, { sku: e.target.value })} className="itf-mono" />;
      case "desc":
        return (
          <input
            type="text" list="itf-products" value={it.desc} onChange={(e) => onRowDesc(i, e.target.value)}
            placeholder="Search a product or type a description…"
          />
        );
      case "qty":
        return <input type="text" value={it.qty} style={{ textAlign: "right" }} onChange={(e) => updateRow(i, { qty: parseInt(e.target.value) || 0 })} />;
      case "unit":
        return (
          <select value={it.unit} onChange={(e) => updateRow(i, { unit: e.target.value })} style={{ fontSize: 12 }}>
            {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        );
      case "price":
        return <input type="text" value={fmtNum(it.price)} style={{ textAlign: "right", fontFamily: "var(--font-mono)" }} onChange={(e) => updateRow(i, { price: parseInt(e.target.value.replace(/\./g, "")) || 0 })} />;
      case "discount":
        return <input type="text" value={it.discount || 0} style={{ textAlign: "right" }} onChange={(e) => updateRow(i, { discount: Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)) })} />;
      case "amount":
        // Services and Simple bill an amount, not qty × price: with no Unit
        // Price column the amount is typed directly (price = amount ÷ qty).
        if (!layout.lines.includes("price")) {
          return (
            <input
              type="text" value={fmtNum(lineNet(it))} style={{ textAlign: "right", fontWeight: 700, fontFamily: "var(--font-mono)" }}
              onChange={(e) => {
                const amt = parseInt(e.target.value.replace(/\./g, "")) || 0;
                const q = Number(it.qty) || 1;
                const d = 1 - (Number(it.discount) || 0) / 100;
                updateRow(i, { qty: q, price: d > 0 ? amt / q / d : 0 });
              }}
            />
          );
        }
        return <input type="text" value={fmtNum(lineNet(it))} readOnly style={{ textAlign: "right", fontWeight: 700, fontFamily: "var(--font-mono)" }} />;
      default:
        return null;
    }
  }
  const colNumeric = { qty: true, price: true, discount: true, amount: true };

  function renderSection(section) {
    let keys = layout[section.key];
    // The line table edits every PDF column, plus Tax (before Amount) whenever
    // the template uses tax, even if the PDF has no per-line tax column.
    if (section.key === "lines" && taxOn && !keys.includes("lineTax")) {
      const at = keys.indexOf("amount");
      keys = [...keys.slice(0, at), "lineTax", ...keys.slice(at)];
    }
    if (section.key === "lines") {
      return (
        <div key={section.key} className="form-sec card">
          <div className="form-sec-title">Line items</div>
          <div className="items-wrap">
            <table>
              <thead>
                <tr>
                  {keys.map((k) => (
                    <th
                      key={k}
                      className={`${colNumeric[k] ? "r" : ""}${hoverField === k ? " itf-col-hl" : ""}`}
                      style={k === "desc" ? { width: "34%" } : k === "lineNo" ? { width: 40 } : undefined}
                      onMouseEnter={() => setHoverField(k)}
                      onMouseLeave={() => setHoverField(null)}
                    >
                      {L(k)}
                    </th>
                  ))}
                  <th style={{ width: 32 }}></th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 && (
                  <tr><td colSpan={keys.length + 1} style={{ textAlign: "center", color: "var(--color-text-tertiary)", padding: 12, fontSize: 12 }}>No items yet — add one below.</td></tr>
                )}
                {items.map((it, i) => (
                  <tr key={i}>
                    {keys.map((k) => <td key={k} className={hoverField === k ? "itf-col-hl" : ""}>{lineCell(k, it, i)}</td>)}
                    <td>
                      <button className="btn-del-row" onClick={() => delRow(i)} aria-label="Remove line"><XSvg /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button className="btn-add-row" onClick={addRow}><PlusSvg /> Add row</button>
        </div>
      );
    }

    return (
      <div key={section.key} className="form-sec card">
        <div className="form-sec-title">{section.label}</div>
        <div className="itf-rows">
          {keys.map((k) => (
            <FieldRow key={k} fieldKey={k} label={L(k)} onHover={setHoverField}>
              {control(k)}
            </FieldRow>
          ))}
        </div>
      </div>
    );
  }

  const docData = {
    invNo, date, due, custPO, terms, deliveryDate, salesperson, reference, deliveryNote, servicePeriod,
    customer, items, bankAccount, notes: memo, status: stage,
  };

  return (
    <div className="bd-page bd-create">
      {/* ── Header (mirrors New Bill) ─────────────────────────────── */}
      <div className="bd-head">
        <button className="bd-back" onClick={() => navigate("/invoices")}>← Invoices</button>
        <div className="bd-head-main">
          <div className="drawer-av invoice">{customer ? initials(customer.name) : "+"}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="bd-title">{customer?.name || "New Invoice"}</div>
            <div className="bd-sub">
              <span>{STAGE_LABEL[stage]}</span>
              <span className="bd-sub-sep">·</span>
              <span className="bd-mono">{invNo}</span>
              <span className="bd-sub-sep">·</span>
              <span>Dated {formatDate(date)}</span>
            </div>
          </div>
          <div className="bd-head-total">
            <div className="bd-head-total-lbl">Total</div>
            <div className="bd-head-total-val">Rp {fmtNum(totals.total)}</div>
          </div>
        </div>
      </div>

      <div className="bd-main">
        {/* Form (left) */}
        <div className="bd-form">
          <div className="bd-form-body">
            {stage === "issued" && (
              <div className="itf-stage issued" role="status">
                <div className="itf-stage-title">{isUpload ? "Recorded" : "Issued"} · {invNo}</div>
                <div className="itf-stage-sub">
                  {isUpload ? `Recorded from the uploaded PDF and posted under this number${record?.pdf?.uploadedNo ? ` (printed on the PDF as ${record.pdf.uploadedNo})` : ""}.` : "The PDF is downloaded and the invoice is posted under this number."} Any change now needs a credit note.
                </div>
              </div>
            )}
            <fieldset className="itf-lockable" disabled={locked}>
            {isUpload ? (
              uploaded ? (
                <>
                  <div className="itf-tplbar">
                    <div className="itf-tplbar-main">
                      <span className="itf-tplbar-lbl">Uploaded PDF</span>
                      <span className="itf-tplbar-name itf-mono">{uploaded.name}</span>
                      <span className="itf-tplbar-lbl">· {uploaded.size}</span>
                    </div>
                    {!record && (
                      <div className="itf-tplbar-actions">
                        <button type="button" className="itf-link" onClick={() => simulateScan("invoice")}>Replace file</button>
                      </div>
                    )}
                  </div>
                  <div className="ai-fill-banner">
                    <div className="ai-fill-banner-title">
                      <svg viewBox="0 0 24 24" style={{ width: 14, height: 14, fill: "currentColor" }}><path d="M12 2L2 7l10 5 10-5-10-5z" /></svg>
                      Read from the uploaded PDF
                    </div>
                    <div className="ai-fill-banner-sub">Check each field against the PDF before you record it. The PDF itself is the copy on record, so nothing here changes it.</div>
                  </div>
                </>
              ) : (
                <div className="upload-gate-drop itf-upload" onClick={() => simulateScan("invoice")} role="button" tabIndex={0}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); simulateScan("invoice"); } }}>
                  <div className="upload-zone-icon"><svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg></div>
                  <div className="upload-zone-title">Upload the invoice PDF</div>
                  <div className="upload-zone-sub">The invoice you already made and sent. Klay reads it and fills in the fields below. PDF, PNG, JPG or HEIC up to 20 MB.</div>
                  <div style={{ marginTop: 14 }}>
                    <button type="button" className="upload-zone-cta" onClick={(e) => { e.stopPropagation(); simulateScan("invoice"); }}>Choose file</button>
                  </div>
                </div>
              )
            ) : (
              <>
                <div className="itf-tplbar">
                  <div className="itf-tplbar-main">
                    <span className="itf-tplbar-lbl">Template</span>
                    <span className="itf-tplbar-name">{template.name}</span>
                  </div>
                  <div className="itf-tplbar-actions">
                    <button type="button" className="itf-link" onClick={() => { setGateChoice(templateId); setGate("template"); }}>Change template</button>
                  </div>
                  <div className="itf-lang" role="radiogroup" aria-label="PDF language">
                    <span className="itf-tplbar-lbl">PDF language</span>
                    <div className="itf-seg">
                      {INVOICE_LANGUAGES.map((l) => (
                        <button
                          key={l.key}
                          type="button"
                          role="radio"
                          aria-checked={lang === l.key}
                          className={lang === l.key ? "active" : ""}
                          onClick={() => setLang(l.key)}
                        >
                          {l.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="itf-hint">
                  Fields and labels come from the {template.name} template setup.{" "}
                  <Link className="itf-hint-link" to={`${TEMPLATE_SETTINGS_PATH}?template=${templateId}`} target="_blank" rel="noopener">
                    Edit in Settings
                  </Link>
                </div>

                {!aiFilled && (
                  <button type="button" className="upload-reopen" onClick={() => simulateScan("po")}>
                    <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>
                    Auto-fill from a customer PO
                  </button>
                )}
                {aiFilled && (
                  <div className="ai-fill-banner">
                    <div className="ai-fill-banner-title">
                      <svg viewBox="0 0 24 24" style={{ width: 14, height: 14, fill: "currentColor" }}><path d="M12 2L2 7l10 5 10-5-10-5z" /></svg>
                      Auto-filled from the customer PO
                    </div>
                    <div className="ai-fill-banner-sub">Check each field before you download.</div>
                  </div>
                )}
              </>
            )}

            {INVOICE_SECTIONS.filter((s) => layout[s.key].length > 0).map(renderSection)}

            <div className="form-sec card">
              <div className="form-sec-title">Attachments</div>
              {attachments.length > 0 && (
                <div className="attach-list">
                  {attachments.map((a, i) => (
                    <div key={i} className="attach-item">
                      <div className="attach-icon"><svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /></svg></div>
                      <div style={{ flex: 1 }}>
                        <div className="attach-name">{a.name}</div>
                        <div className="attach-size">{a.size}{a.fromPO ? " · from PO upload" : a.fromPdf ? " · the invoice PDF" : ""}</div>
                      </div>
                      <button className="attach-rm" onClick={() => delAttach(i)}><XSvg /></button>
                    </div>
                  ))}
                </div>
              )}
              <button className="btn-add-attach" onClick={addAttach}><PlusSvg /> Add attachment</button>
            </div>

            {totals.total > 0 && (
              <div className="form-sec card">
                <div className="form-sec-title">
                  GL Journal Entry Preview
                  <span className="bd-je-status ok" style={{ marginLeft: 8 }}>Balanced</span>
                </div>
                <div className="bd-je-hint" style={{ marginBottom: 10 }}>
                  What this invoice writes to the General Ledger when it's issued (on download), under the same number. Read-only — edit the fields above to change.
                </div>
                <table className="bd-je-table">
                  <thead><tr><th>Account</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
                  <tbody>
                    {[
                      { code: DEFAULT_ACCOUNTS.ar, dr: totals.total },
                      { code: DEFAULT_ACCOUNTS.revenue, cr: totals.dpp },
                      ...(totals.tax > 0 ? [{ code: VAT_OUTPUT_ACCOUNT, cr: totals.tax }] : []),
                    ].map((l) => (
                      <tr key={l.code}>
                        <td>
                          <div className="bd-je-line-acct">
                            <span className="bd-mono bd-je-acct-code">{l.code}</span>
                            <span className="bd-je-acct-name">{COA_BY_CODE[l.code]?.name}</span>
                          </div>
                        </td>
                        <td className="r mono">{l.dr ? fmtNum(l.dr) : ""}</td>
                        <td className="r mono">{l.cr ? fmtNum(l.cr) : ""}</td>
                      </tr>
                    ))}
                    <tr className="bd-je-total-row">
                      <td>Total</td>
                      <td className="r mono">{fmtNum(totals.total)}</td>
                      <td className="r mono">{fmtNum(totals.total)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
            </fieldset>
            <div style={{ height: 20 }} />
          </div>
        </div>

        {/* PDF preview (right) */}
        <div className="bd-source">
          <div className="ap-doc-host">
            {isUpload ? (
              <>
                <div className="ap-prev-bar">
                  <div className="ap-prev-lbl">
                    <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>
                    {uploaded ? uploaded.name : "Uploaded PDF"}
                  </div>
                </div>
                {uploaded
                  ? <InvoiceDocument template={template} layout={layout} setup={setup} data={{ ...docData, status: "issued" }} lang={lang} highlight={hoverField} />
                  : (
                    <div className="itf-prev-empty">
                      <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>
                      <div>The invoice PDF shows here once it's uploaded.</div>
                    </div>
                  )}
              </>
            ) : (
              <>
                <div className="ap-prev-bar">
                  <div className="ap-prev-lbl">
                    <svg viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2" /><line x1="8" y1="21" x2="16" y2="21" /></svg>
                    Invoice preview (A4)
                  </div>
                  <label className="itf-prev-tpl">
                    <span>Template</span>
                    <select value={templateId} onChange={(e) => switchTemplate(e.target.value)} disabled={locked}>
                      {INVOICE_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </label>
                  <button
                    className="a4-download-btn"
                    disabled={!record && !canSubmit}
                    title={record ? "Download the issued PDF again" : `Issues the invoice as ${nextNo} and downloads the PDF`}
                    onClick={onDownload}
                  >
                    <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                    Download PDF
                  </button>
                </div>
                <InvoiceDocument template={template} layout={layout} setup={setup} data={docData} lang={lang} highlight={hoverField} />
              </>
            )}
          </div>
        </div>
      </div>

      {/* ── Scanning overlay ─────────────────────────────────────── */}
      {scanning && (
        <div className="scan-overlay">
          <div className="scan-loading-card">
            <div className="scan-spinner" />
            <div className="scan-loading-title">{scanKind === "invoice" ? "Reading the invoice PDF" : "Reading the customer PO"}</div>
            <div className="scan-loading-status">
              {scanPhase === 0 && "Checking the file is safe…"}
              {scanPhase === 1 && (scanKind === "invoice" ? "Extracting invoice details…" : "Extracting order details…")}
              {scanPhase >= 2 && "Matching customer & items…"}
            </div>
            <div className="scan-progress">
              <div className="scan-progress-fill" style={{ width: scanPhase === 0 ? "33%" : scanPhase === 1 ? "70%" : "100%" }} />
            </div>
            <div className="scan-loading-file">{scanKind === "invoice" ? "INV-HMS-2025-0412.pdf · 1.8 MB" : "PO-HMS-2025-007.pdf · 2.4 MB"}</div>
          </div>
        </div>
      )}

      {/* ── Action bar ────────────────────────────────────────────── */}
      <div className="bd-actionbar">
        <div className="bd-actionbar-note">
          {stage === "draft" && (isUpload
            ? (!uploaded ? "Upload the invoice PDF to continue"
              : canSubmit ? `Records it as ${nextNo} and posts it. The PDF's own number stays as a reference`
              : "Pick a customer and add at least one item to continue")
            : canSubmit
              ? `${template.name} template · downloading issues it as ${nextNo} and posts it`
              : "Pick a customer and add at least one item to continue")}
          {stage === "issued" && (isUpload ? `Recorded · ${invNo}` : `Issued · ${invNo}`)}
        </div>
        <div className="bd-actionbar-buttons">
          {stage === "draft" ? (
            <>
              <button className="drawer-btn ghost" onClick={() => navigate("/invoices")}>Cancel</button>
              <button className="drawer-btn ghost" onClick={onSaveDraft} disabled={!canSubmit}>
                <svg viewBox="0 0 24 24"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v14a2 2 0 01-2 2z" /></svg>
                Save Draft
              </button>
              {isUpload ? (
                <button className="drawer-btn primary" onClick={onRecord} disabled={!canSubmit}>
                  <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" /></svg>
                  Record Invoice
                </button>
              ) : (
                <button className="drawer-btn primary" onClick={onDownload} disabled={!canSubmit}>
                  <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                  Download PDF
                </button>
              )}
            </>
          ) : (
            <>
              {!isUpload && <button className="drawer-btn ghost" onClick={onDownload}>Download again</button>}
              <button className="drawer-btn primary" onClick={() => navigate("/invoices")}>Back to invoices</button>
            </>
          )}
        </div>
      </div>

      {/* ── Change template (opened from the form only) ──────────── */}
      {gate === "template" && (
        <>
          <div className="bd-overlay" />
          <div className="bd-modal itf-gate" role="dialog" aria-modal="true" aria-labelledby="itf-gate-title">
            <div className="bd-modal-head">
              <div>
                <div className="bd-modal-title" id="itf-gate-title">Choose an invoice template</div>
                <div className="bd-modal-sub">The template sets how the invoice PDF looks. You fill in the details, then download it as a PDF. Fields and labels come from Settings → Invoice Templates.</div>
              </div>
              <button className="bd-modal-close" onClick={closeTemplateGate} aria-label="Close"><XSvg /></button>
            </div>
            <div className="bd-modal-body">
              <div className="itf-tpl-grid" role="radiogroup" aria-label="Invoice templates">
                {INVOICE_TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={gateChoice === t.id}
                    className={`itf-tpl-card${gateChoice === t.id ? " selected" : ""}`}
                    onClick={() => setGateChoice(t.id)}
                    onDoubleClick={() => { setGateChoice(t.id); confirmGateTemplate(t.id); }}
                  >
                    <TemplateThumb template={t} setup={setups[t.id]} />
                    <div className="itf-tpl-meta">
                      <div className="itf-tpl-name">
                        {t.name}
                        <span className="itf-tpl-name-id">{t.nameId}</span>
                        {t.id === DEFAULT_TEMPLATE_ID && <span className="itf-tpl-default">Default</span>}
                      </div>
                      <div className="itf-tpl-desc">{t.description}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
            <div className="bd-modal-foot">
              <button className="bd-modal-btn ghost" onClick={closeTemplateGate}>Cancel</button>
              <button className="bd-modal-btn primary" onClick={() => confirmGateTemplate()}>Use {getTemplate(gateChoice).name}</button>
            </div>
          </div>
        </>
      )}

      {/* Product suggestions for the line description */}
      <datalist id="itf-products">
        {PRODS.map((p) => <option key={p.id} value={p.name}>{p.sku} · Rp {fmtNum(p.price)}</option>)}
      </datalist>

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
