import { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CUSTOMERS } from "../data/seed/customers";
import { useInvoices } from "../state/InvoicesContext";
import { shipToAddress } from "../state/CustomersContext";
import { formatDate, initials } from "../lib/format";
import { COA_BY_CODE } from "../data/seed/coa";
import { DEFAULT_ACCOUNTS } from "../data/seed/defaultAccounts";
import { PAYMENT_TERMS } from "../data/seed/moduleSettings";
import { COMPANY_BANK_ACCOUNTS } from "../data/seed/bankAccounts";
import {
  INVOICE_SECTIONS, INVOICE_FIELDS, INVOICE_TEMPLATES, DEFAULT_TEMPLATE_ID,
  INVOICE_LANGUAGES, DEFAULT_LANGUAGE,
  getTemplate, layoutFromTemplate, fieldLabel, layoutDiffers, sortFields, MATERAI_THRESHOLD,
} from "../data/seed/invoiceTemplates";
import { INVOICE_MAKER, INVOICE_APPROVER, newDraftId } from "../lib/invoiceApproval";
import InvoiceDocument, { invoiceTotals, lineNet } from "../components/InvoiceDocument";
import { terbilang } from "../lib/terbilang";
import "./modules.css";
import "./invoice-create.css";
import "./bill-detail.css";
import "./invoice-template.css";

// Create Invoice — Manual PDF Invoice Creation (Linear P-TRA-29).
//
// 1. The user picks a KLAY-built template first (gate modal).
// 2. Then the Bill-style page: fields on the left, the A4 PDF preview on the
//    right. On this invoice the user may remove or add fields (order stays
//    the template's); the edits are saved on the invoice (`pdf.layout`) and
//    never change the template itself.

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
const STAGE_LABEL = { draft: "Draft", pending: "Waiting approval", approved: "Approved", sent: "Sent" };
const TODAY_ISO = "2025-04-23";
const CUSTOMER_TERMS = PAYMENT_TERMS.filter((t) => t.customers);
const RECEIVING_BANKS = COMPANY_BANK_ACCOUNTS.filter((b) => b.active && b.currency === "IDR" && b.group === "operating");

// Sample invoice used to draw the template thumbnails in the picker, shown as
// an issued (approved) copy.
const SAMPLE = {
  status: "approved",
  approvals: {
    maker: { ...INVOICE_MAKER, at: "2025-04-23" },
    approver: { ...INVOICE_APPROVER, at: "2025-04-23" },
  },
  invNo: "INV-202504-001",
  date: TODAY_ISO,
  due: "2025-05-23",
  custPO: "PO-RUI-2025-118",
  deliveryNote: "SJ-2025-0412",
  reference: "KTR-RUI-2025-03",
  servicePeriod: "1–30 Apr 2025",
  terms: "NET 30",
  deliveryDate: "2025-04-25",
  customer: CUSTOMERS[0],
  items: [
    { desc: "Division A — Premium Retail Pack", sku: "DIV-A-PREM", qty: 12, unit: "pack", price: 2500000, discount: 5 },
    { desc: "Setup & Training Service", sku: "SVC-SETUP", qty: 1, unit: "service", price: 2000000, discount: 0 },
  ],
  bankAccount: RECEIVING_BANKS[0],
};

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
const LockSvg = () => <svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 018 0v4" /></svg>;
const PlusSvg = () => <svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>;

// One field of the invoice. Fields keep the template's order; the user can
// only remove them (unless locked) or add them back from the menu.
function FieldRow({ fieldKey, label, locked, onRemove, onHover, children }) {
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
      {locked ? (
        <span className="itf-lock" title="Required on every invoice — can't be removed"><LockSvg /></span>
      ) : (
        <button type="button" className="itf-remove" aria-label={`Remove ${label}`} title="Remove from this invoice" onClick={onRemove}>
          <XSvg />
        </button>
      )}
    </div>
  );
}

function AddFieldMenu({ options, onAdd, labelFor, noun = "field" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  if (!options.length) return null;
  return (
    <div className="itf-add" ref={ref}>
      <button type="button" className="itf-add-btn" onClick={() => setOpen((o) => !o)}>
        <PlusSvg /> Add {noun}
      </button>
      {open && (
        <div className="itf-add-pop" role="menu">
          {options.map((k) => (
            <button key={k} type="button" role="menuitem" className="itf-add-item" onClick={() => { onAdd(k); setOpen(false); }}>
              {labelFor(k)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function TemplateThumb({ template }) {
  return (
    <div className="itf-thumb" aria-hidden>
      <div className="itf-thumb-scale">
        <InvoiceDocument template={template} layout={template.layout} data={SAMPLE} lang={DEFAULT_LANGUAGE} />
      </div>
    </div>
  );
}

export default function InvoiceCreatePage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const mode = params.get("mode") === "upload" ? "upload" : "manual";
  const { invoices, addInvoice, updateInvoice, approveInvoice, withdrawInvoice, sendInvoice } = useInvoices();

  // Lifecycle (Document Engine): draft → waiting approval → approved (issued).
  // A draft never uses a number; the number and the PDF come at approval.
  const [draftId] = useState(newDraftId);
  const [recordId, setRecordId] = useState(null);
  const record = invoices.find((i) => i.id === recordId);
  const stage = record?.approval || "draft"; // "draft" | "pending" | "approved" | "sent"
  const locked = stage !== "draft";
  const [submitOpen, setSubmitOpen] = useState(false);

  // Entry gates: pick a template first (skipped when KLAY ships only one),
  // then — for "Upload PO Customer" — the upload gate.
  const firstGate = INVOICE_TEMPLATES.length > 1 ? "template" : mode === "upload" ? "upload" : null;
  const [gate, setGate] = useState(firstGate);
  const [gateChoice, setGateChoice] = useState(DEFAULT_TEMPLATE_ID);
  // Until a template is chosen, closing the picker leaves the page; after
  // that ("Change template"), closing just returns to the invoice.
  const [templateChosen, setTemplateChosen] = useState(firstGate !== "template");

  const [templateId, setTemplateId] = useState(DEFAULT_TEMPLATE_ID);
  const template = getTemplate(templateId);
  const [layout, setLayout] = useState(() => layoutFromTemplate(getTemplate(DEFAULT_TEMPLATE_ID)));
  const [pendingTemplate, setPendingTemplate] = useState(null);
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

  // Send modal
  const [sendOpen, setSendOpen] = useState(false);
  const [sendEmail, setSendEmail] = useState("");
  const [sendCC, setSendCC] = useState("");
  const [sendMsg, setSendMsg] = useState("Our invoice is attached — please arrange payment.");
  const [sendSuccess, setSendSuccess] = useState(false);

  const customer = useMemo(() => CUSTOMERS.find((c) => c.id === custId), [custId]);
  const bankAccount = RECEIVING_BANKS.find((b) => b.id === bankId);
  const filledItems = items.filter((it) => it.desc);
  const totals = invoiceTotals(filledItems);
  const edited = layoutDiffers(template, layout);

  // The draft id until approval gives the real number.
  const invNo = record && record.invNo !== "—" ? record.invNo : draftId;
  const numbered = invNo !== draftId;
  const approvals = record?.approvals || {
    maker: { ...INVOICE_MAKER, at: null },
    approver: { ...INVOICE_APPROVER, at: null },
  };
  const showMaterai = !!template.materai && totals.total > MATERAI_THRESHOLD;

  useEffect(() => {
    if (customer) setSendEmail(customer.contacts?.[0]?.email || "");
  }, [customer]);

  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 2400);
  }

  // ── Customer, dates, terms ────────────────────────────────────────
  function pickCustomer(id) {
    setCustId(id);
    const c = CUSTOMERS.find((x) => x.id === id);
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
  function applyTemplate(id) {
    const t = getTemplate(id);
    setTemplateId(id);
    setLayout(layoutFromTemplate(t));
    if (!t.layout.lines.includes("discount")) setItems((p) => p.map((it) => ({ ...it, discount: 0 })));
  }
  function confirmGateTemplate(id = gateChoice) {
    if (!templateChosen) {
      applyTemplate(id);
      setTemplateChosen(true);
      setGate(mode === "upload" ? "upload" : null);
      return;
    }
    setGate(null);
    requestTemplateSwitch(id);
  }
  function closeTemplateGate() {
    if (templateChosen) setGate(null);
    else navigate("/invoices");
  }
  function requestTemplateSwitch(id) {
    if (id === templateId) return;
    if (edited) setPendingTemplate(id);
    else { applyTemplate(id); showToast(`Switched to the ${getTemplate(id).name} template`); }
  }
  function resetToTemplate() {
    applyTemplate(templateId);
    showToast("Fields reset to the template");
  }

  // ── Layout edits (this invoice only) ─────────────────────────────
  function removeField(section, key) {
    if (INVOICE_FIELDS[key]?.locked) return;
    setLayout((l) => ({ ...l, [section]: l[section].filter((k) => k !== key) }));
    if (key === "discount" && items.some((it) => Number(it.discount))) {
      setItems((p) => p.map((it) => ({ ...it, discount: 0 })));
      showToast("Discount column removed — line discounts cleared");
    }
    setHoverField(null);
  }
  // An added field goes into its fixed place, not at the end.
  function addField(section, key) {
    setLayout((l) => ({ ...l, [section]: sortFields([...l[section], key]) }));
  }
  function availableFields(section) {
    return Object.keys(INVOICE_FIELDS).filter((k) => INVOICE_FIELDS[k].section === section && !layout[section].includes(k));
  }

  // ── Upload customer PO → AI prefill ──────────────────────────────
  function simulateScan() {
    setGate(null);
    setScanning(true);
    setScanPhase(0);
    setTimeout(() => setScanPhase(1), 1300);
    setTimeout(() => setScanPhase(2), 2600);
    setTimeout(() => {
      const c = CUSTOMERS.find((x) => x.id === "C004");
      setCustId("C004");
      setCustPO("PO-HMS-2025-007");
      setDate("2025-04-20");
      setTerms(c.top);
      setDue(addDays("2025-04-20", termDays(c.top)));
      setDeliveryDate("2025-04-24");
      setMemo("Regular Q2 order — thank you for your business.");
      setItems([{ desc: "Division A — Standard Retail Pack", sku: "DIV-A-STD", qty: 20, unit: "pack", price: 2200000, discount: 0 }]);
      setAttachments([{ name: "PO-HMS-2025-007.pdf", size: "PDF · 2.4 MB", fromPO: true }]);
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

  // ── Save / send ──────────────────────────────────────────────────
  function buildDraft(submit = false) {
    if (!customer) return null;
    return {
      customer: customer.id,
      customerName: customer.name,
      custCode: customer.code,
      custEmail: customer.contacts?.[0]?.email || "",
      custPO: custPO || "—",
      draftId,
      approval: submit ? "pending" : "draft",
      approvals: {
        maker: { ...INVOICE_MAKER, at: submit ? TODAY_ISO : null },
        approver: { ...INVOICE_APPROVER, at: null },
      },
      date,
      due,
      dpp: totals.total,
      total: totals.total,
      items: filledItems.map((it) => ({ ...it, subtotal: lineNet(it) })),
      fromAI: aiFilled,
      memo,
      pdf: {
        templateId,
        layout,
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
  // Add the invoice the first time; after "Withdraw" it already exists.
  function persist(submit) {
    const draft = buildDraft(submit);
    if (recordId) updateInvoice(recordId, draft);
    else setRecordId(addInvoice(draft).id);
  }
  function onSaveDraft() {
    if (!checkReady()) return;
    persist(false);
    showToast("Draft saved");
    setTimeout(() => navigate("/invoices"), 600);
  }
  function onOpenSubmit() {
    if (!checkReady()) return;
    setSubmitOpen(true);
  }
  function onConfirmSubmit() {
    persist(true);
    setSubmitOpen(false);
    showToast(`Submitted to ${INVOICE_APPROVER.name} for approval`);
  }
  function onWithdraw() {
    withdrawInvoice(recordId);
    showToast("Withdrawn — the invoice is a draft again");
  }
  function onApprove() {
    approveInvoice(recordId, { at: TODAY_ISO });
    showToast("Approved — invoice numbered and PDF issued");
  }
  function onOpenSend() {
    setSendOpen(true);
    setSendSuccess(false);
  }
  function onConfirmSend() {
    sendInvoice(recordId, { channel: "email" });
    setSendSuccess(true);
    setTimeout(() => { setSendOpen(false); navigate("/invoices"); }, 1400);
  }

  const canSubmit = !!customer && filledItems.length > 0 && totals.total > 0;
  // The form speaks the app's language; the PDF follows `lang`.
  const L = (key) => fieldLabel(key, "en");

  // ── Field controls (left form) ───────────────────────────────────
  function control(key) {
    switch (key) {
      case "invNo":
        return numbered ? (
          <div className="itf-static itf-mono itf-strong">{invNo}</div>
        ) : (
          <div className="itf-static">
            <span className="itf-mono">{draftId}</span>
            <span className="itf-static-note">Number given on approval</span>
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
        return <CustomerCombobox value={custId} onChange={pickCustomer} customers={CUSTOMERS} />;
      case "shipTo":
        return <div className="itf-static">{customer ? shipToAddress(customer) : "From the customer record"}</div>;
      case "attention": {
        const ct = customer?.contacts?.[0];
        return <div className="itf-static">{ct ? `${ct.name}${ct.title && ct.title !== "—" ? `, ${ct.title}` : ""}` : "The customer's primary contact"}</div>;
      }
      case "subtotal":
        return <div className="itf-static itf-mono">Rp {fmtNum(totals.subtotal)}</div>;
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
      case "sigMaker":
        return (
          <div className="itf-static">
            <span>{INVOICE_MAKER.name} · {INVOICE_MAKER.title}</span>
            <span className="itf-static-note">{approvals.maker.at ? "Signed when submitted" : "Signed when you submit"}</span>
          </div>
        );
      case "sigApprover":
        return (
          <div className="itf-static itf-static-col">
            <div className="itf-static-line">
              <span>{INVOICE_APPROVER.name} · {INVOICE_APPROVER.title}</span>
              <span className="itf-static-note">Signed when approved</span>
            </div>
            {showMaterai && (
              <span className="itf-static-sub">Meterai box added: the total is above Rp {fmtNum(MATERAI_THRESHOLD)}</span>
            )}
          </div>
        );
      case "sigReceiver":
        return <div className="itf-static">A blank box for the customer to sign and date</div>;
      default:
        return null;
    }
  }

  // Line-table cell editors, in the PDF's column order
  function lineCell(key, it, i) {
    switch (key) {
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
    const keys = layout[section.key];
    if (section.key === "lines") {
      return (
        <div key={section.key} className="form-sec card">
          <div className="form-sec-title">Line items</div>
          <div className="itf-cols">
            <span className="itf-cols-lbl">Columns on the PDF</span>
            <div className="itf-chips">
              {keys.map((k) => {
                const locked = INVOICE_FIELDS[k].locked;
                return (
                  <span
                    key={k}
                    className={`itf-chip${locked ? " locked" : ""}`}
                    data-col-chip={k}
                    onMouseEnter={() => setHoverField(k)}
                    onMouseLeave={() => setHoverField(null)}
                    onFocus={() => setHoverField(k)}
                    onBlur={() => setHoverField(null)}
                  >
                    {L(k)}
                    {locked ? (
                      <span className="itf-chip-lock" title="Required column"><LockSvg /></span>
                    ) : (
                      <button type="button" className="itf-chip-x" aria-label={`Remove ${L(k)} column`} onClick={() => removeField("lines", k)}><XSvg /></button>
                    )}
                  </span>
                );
              })}
              <AddFieldMenu options={availableFields("lines")} onAdd={(k) => addField("lines", k)} labelFor={L} noun="column" />
            </div>
          </div>

          <div className="items-wrap">
            <table>
              <thead>
                <tr>
                  {keys.map((k) => (
                    <th key={k} className={`${colNumeric[k] ? "r" : ""}${hoverField === k ? " itf-col-hl" : ""}`} style={k === "desc" ? { width: "34%" } : k === "lineNo" ? { width: 40 } : undefined}>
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
        {keys.length === 0 && <div className="itf-empty">Not shown on this invoice.</div>}
        <div className="itf-rows">
          {keys.map((k) => (
            <FieldRow
              key={k}
              fieldKey={k}
              label={L(k)}
              locked={INVOICE_FIELDS[k].locked}
              onRemove={() => removeField(section.key, k)}
              onHover={setHoverField}
            >
              {control(k)}
            </FieldRow>
          ))}
        </div>
        <AddFieldMenu options={availableFields(section.key)} onAdd={(k) => addField(section.key, k)} labelFor={L} />
      </div>
    );
  }

  const docData = {
    invNo, date, due, custPO, terms, deliveryDate, salesperson, reference, deliveryNote, servicePeriod,
    customer, items, bankAccount, notes: memo,
    approvals, status: stage === "sent" ? "approved" : stage,
  };
  const approverLabel = `${INVOICE_APPROVER.name} (${INVOICE_APPROVER.title})`;

  return (
    <div className={`bd-page bd-create${gate ? " gate-only" : ""}`}>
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
            {stage === "pending" && (
              <div className="itf-stage pending" role="status">
                <div className="itf-stage-title">Waiting for approval</div>
                <div className="itf-stage-sub">
                  Submitted to {approverLabel}. The invoice gets its number and the PDF is issued once it's approved. Withdraw it to make changes.
                </div>
              </div>
            )}
            {(stage === "approved" || stage === "sent") && (
              <div className="itf-stage approved" role="status">
                <div className="itf-stage-title">{stage === "sent" ? "Sent" : "Approved"} · {invNo}</div>
                <div className="itf-stage-sub">
                  Approved by {approverLabel}. The PDF is issued and saved; any change now needs a revision.
                </div>
              </div>
            )}
            <fieldset className="itf-lockable" disabled={locked}>
            <div className="itf-tplbar">
              <div className="itf-tplbar-main">
                <span className="itf-tplbar-lbl">Template</span>
                <span className="itf-tplbar-name">{template.name}</span>
                {edited && <span className="itf-tplbar-edited">Edited for this invoice</span>}
              </div>
              <div className="itf-tplbar-actions">
                {edited && <button type="button" className="itf-link" onClick={resetToTemplate}>Reset to template</button>}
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
              Removing or adding fields changes this invoice only. The {template.name} template stays the same.
            </div>

            {!aiFilled && (
              <button type="button" className="upload-reopen" onClick={() => setGate("upload")}>
                <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>
                Upload a customer PO to auto-fill fields
              </button>
            )}
            {aiFilled && (
              <div className="ai-fill-banner">
                <div className="ai-fill-banner-title">
                  <svg viewBox="0 0 24 24" style={{ width: 14, height: 14, fill: "currentColor" }}><path d="M12 2L2 7l10 5 10-5-10-5z" /></svg>
                  Auto-filled from the customer PO
                </div>
                <div className="ai-fill-banner-sub">Check each field before sending.</div>
              </div>
            )}

            {INVOICE_SECTIONS.map(renderSection)}

            <div className="form-sec card">
              <div className="form-sec-title">Attachments</div>
              {attachments.length > 0 && (
                <div className="attach-list">
                  {attachments.map((a, i) => (
                    <div key={i} className="attach-item">
                      <div className="attach-icon"><svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /></svg></div>
                      <div style={{ flex: 1 }}>
                        <div className="attach-name">{a.name}</div>
                        <div className="attach-size">{a.size}{a.fromPO ? " · from PO upload" : ""}</div>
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
                  What this invoice writes to the General Ledger when it's approved, under the same number. Read-only — edit the fields above to change.
                </div>
                <table className="bd-je-table">
                  <thead><tr><th>Account</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
                  <tbody>
                    {[
                      { code: DEFAULT_ACCOUNTS.ar, dr: totals.total },
                      { code: DEFAULT_ACCOUNTS.revenue, cr: totals.total },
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
            <div className="ap-prev-bar">
              <div className="ap-prev-lbl">
                <svg viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2" /><line x1="8" y1="21" x2="16" y2="21" /></svg>
                Invoice preview (A4)
              </div>
              <label className="itf-prev-tpl">
                <span>Template</span>
                <select value={templateId} onChange={(e) => requestTemplateSwitch(e.target.value)} disabled={locked}>
                  {INVOICE_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
              <button
                className="a4-download-btn"
                disabled={!numbered}
                title={numbered ? "Download the issued PDF" : "The PDF is issued after approval"}
                onClick={() => showToast(`Downloaded ${invNo}.pdf — the issued copy`)}
              >
                <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                Download PDF
              </button>
            </div>
            <InvoiceDocument template={template} layout={layout} data={docData} lang={lang} highlight={hoverField} />
          </div>
        </div>
      </div>

      {/* ── Scanning overlay ─────────────────────────────────────── */}
      {scanning && (
        <div className="scan-overlay">
          <div className="scan-loading-card">
            <div className="scan-spinner" />
            <div className="scan-loading-title">Reading the customer PO</div>
            <div className="scan-loading-status">
              {scanPhase === 0 && "Checking the file is safe…"}
              {scanPhase === 1 && "Extracting order details…"}
              {scanPhase >= 2 && "Matching customer & items…"}
            </div>
            <div className="scan-progress">
              <div className="scan-progress-fill" style={{ width: scanPhase === 0 ? "33%" : scanPhase === 1 ? "70%" : "100%" }} />
            </div>
            <div className="scan-loading-file">PO-HMS-2025-007.pdf · 2.4 MB</div>
          </div>
        </div>
      )}

      {/* ── Action bar ────────────────────────────────────────────── */}
      <div className="bd-actionbar">
        <div className="bd-actionbar-note">
          {stage === "draft" && (canSubmit
            ? `Ready to submit · ${template.name} template${edited ? " (edited)" : ""} · approver ${approverLabel}`
            : "Pick a customer and add at least one item to continue")}
          {stage === "pending" && `Waiting for ${approverLabel} to approve`}
          {stage === "approved" && `Issued as ${invNo} · ready to send`}
          {stage === "sent" && `Sent · ${invNo}`}
        </div>
        <div className="bd-actionbar-buttons">
          {stage === "draft" && (
            <>
              <button className="drawer-btn ghost" onClick={() => navigate("/invoices")}>Cancel</button>
              <button className="drawer-btn ghost" onClick={onSaveDraft} disabled={!canSubmit}>
                <svg viewBox="0 0 24 24"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v14a2 2 0 01-2 2z" /></svg>
                Save Draft
              </button>
              <button className="drawer-btn primary" onClick={onOpenSubmit} disabled={!canSubmit}>
                <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" /></svg>
                Submit for approval
              </button>
            </>
          )}
          {stage === "pending" && (
            <>
              <button className="drawer-btn ghost" onClick={() => navigate("/invoices")}>Back to invoices</button>
              <button className="drawer-btn ghost" onClick={onWithdraw}>Withdraw</button>
              <button className="drawer-btn primary" onClick={onApprove} title="Prototype only: approve as the approver to see the issued invoice">
                <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" /></svg>
                Approve as {INVOICE_APPROVER.name}
                <span className="itf-demo-tag">Demo</span>
              </button>
            </>
          )}
          {(stage === "approved" || stage === "sent") && (
            <>
              <button className="drawer-btn ghost" onClick={() => navigate("/invoices")}>Back to invoices</button>
              {stage === "approved" && (
                <button className="drawer-btn primary" onClick={onOpenSend}>
                  <svg viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
                  Send Invoice
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* ── Gate 1: pick a template ──────────────────────────────── */}
      {gate === "template" && (
        <>
          <div className="bd-overlay" />
          <div className="bd-modal itf-gate" role="dialog" aria-modal="true" aria-labelledby="itf-gate-title">
            <div className="bd-modal-head">
              <div>
                <div className="bd-modal-title" id="itf-gate-title">Choose an invoice template</div>
                <div className="bd-modal-sub">The template sets which fields the PDF shows. You can still remove or add fields on this invoice.</div>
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
                    <TemplateThumb template={t} />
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

      {/* ── Gate 2: upload the customer PO (Upload mode) ────────────── */}
      {gate === "upload" && (
        <>
          <div className="bd-overlay" onClick={() => setGate(null)} />
          <div className="bd-modal upload-gate-modal">
            <div className="bd-modal-head">
              <div>
                <div className="bd-modal-title">Upload the customer PO</div>
                <div className="bd-modal-sub">We'll read the PO and fill in the invoice for you. You review every field before sending.</div>
              </div>
              <button className="bd-modal-close" onClick={() => setGate(null)} aria-label="Close"><XSvg /></button>
            </div>
            <div className="bd-modal-body">
              <div className="upload-gate-drop" onClick={simulateScan}>
                <div className="upload-zone-icon">
                  <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>
                </div>
                <div className="upload-zone-title">Drag &amp; drop or click to upload</div>
                <div className="upload-zone-sub">PDF, PNG, JPG, HEIC up to 20 MB</div>
                <div style={{ marginTop: 14 }}>
                  <button type="button" className="upload-zone-cta" onClick={(e) => { e.stopPropagation(); simulateScan(); }}>Choose file</button>
                </div>
              </div>
              <button type="button" className="upload-gate-skip" onClick={() => setGate(null)}>Fill in manually →</button>
            </div>
          </div>
        </>
      )}

      {/* ── Confirm template switch when fields were edited ────────── */}
      {pendingTemplate && (
        <>
          <div className="bd-overlay" onClick={() => setPendingTemplate(null)} />
          <div className="bd-modal" role="dialog" aria-modal="true">
            <div className="bd-modal-head">
              <div>
                <div className="bd-modal-title">Switch to {getTemplate(pendingTemplate).name}?</div>
                <div className="bd-modal-sub">You changed the fields on this invoice. Switching template replaces them with the {getTemplate(pendingTemplate).name} layout. The values you typed stay.</div>
              </div>
              <button className="bd-modal-close" onClick={() => setPendingTemplate(null)} aria-label="Close"><XSvg /></button>
            </div>
            <div className="bd-modal-foot">
              <button className="bd-modal-btn ghost" onClick={() => setPendingTemplate(null)}>Keep my fields</button>
              <button
                className="bd-modal-btn primary"
                onClick={() => { applyTemplate(pendingTemplate); showToast(`Switched to the ${getTemplate(pendingTemplate).name} template`); setPendingTemplate(null); }}
              >
                Switch template
              </button>
            </div>
          </div>
        </>
      )}

      {/* Product suggestions for the line description */}
      <datalist id="itf-products">
        {PRODS.map((p) => <option key={p.id} value={p.name}>{p.sku} · Rp {fmtNum(p.price)}</option>)}
      </datalist>

      {/* ── Submit for approval ─────────────────────────────────── */}
      {submitOpen && (
        <div className="modal-overlay open" onClick={() => setSubmitOpen(false)}>
          <div className="modal-box" role="dialog" aria-modal="true" aria-labelledby="itf-submit-title" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title" id="itf-submit-title">Submit for approval</div>
            <div className="modal-sub">
              {customer?.name} · Rp {fmtNum(totals.total)}
            </div>
            <ol className="itf-steps">
              <li className="done">
                <span className="itf-step-who">{INVOICE_MAKER.name} · {INVOICE_MAKER.title}</span>
                <span className="itf-step-what">Prepared by you. Your signature box is filled when you submit.</span>
              </li>
              <li>
                <span className="itf-step-who">{INVOICE_APPROVER.name} · {INVOICE_APPROVER.title}</span>
                <span className="itf-step-what">Approves. That gives the invoice its number, posts it, and issues the PDF.</span>
              </li>
            </ol>
            <div className="itf-send-note">
              Until then it stays {draftId}: no number is used, and you can withdraw it to make changes.
              {showMaterai && " The PDF has a meterai box because the total is above Rp 5.000.000."}
            </div>
            <div className="modal-footer">
              <button className="modal-cancel" onClick={() => setSubmitOpen(false)}>Cancel</button>
              <button className="modal-confirm" onClick={onConfirmSubmit}>
                <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" /></svg>
                Submit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Send modal ───────────────────────────────────────────── */}
      {sendOpen && (
        <div className="modal-overlay open" onClick={() => !sendSuccess && setSendOpen(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            {sendSuccess ? (
              <div className="send-success">
                <div className="send-success-icon"><svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" /></svg></div>
                <div className="send-success-title">Invoice sent</div>
                <div className="send-success-sub">Going back to the invoice list…</div>
              </div>
            ) : (
              <>
                <div className="modal-title">Send Invoice</div>
                <div className="modal-sub">The invoice will be emailed to the customer with the PDF attached.</div>
                <div className="fld">
                  <label>Send to</label>
                  <input type="email" value={sendEmail} onChange={(e) => setSendEmail(e.target.value)} placeholder="email@customer.id" />
                </div>
                <div className="fld">
                  <label>CC (optional)</label>
                  <input type="email" value={sendCC} onChange={(e) => setSendCC(e.target.value)} placeholder="cc@yourcompany.id" />
                </div>
                <div className="fld">
                  <label>Message</label>
                  <textarea value={sendMsg} onChange={(e) => setSendMsg(e.target.value)} />
                </div>
                <div className="itf-send-note">
                  Attached: {invNo}.pdf, the copy issued at approval.
                </div>
                <div className="modal-footer">
                  <button className="modal-cancel" onClick={() => setSendOpen(false)}>Cancel</button>
                  <button className="modal-confirm" onClick={onConfirmSend}>
                    <svg viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
                    Send now
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
