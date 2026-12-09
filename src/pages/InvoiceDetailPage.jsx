import { useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useInvoices } from "../state/InvoicesContext";
import { useCustomers } from "../state/CustomersContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useJournalEntries } from "../state/JournalEntriesContext";
import { useClosePeriod } from "../state/ClosePeriodContext";
import { CUSTOMERS } from "../data/seed/customers";
import { COMPANY_BANK_ACCOUNTS, bankAccountById } from "../data/seed/bankAccounts";
import { COMPANY } from "../data/seed/company";
import { COA_BY_CODE } from "../data/seed/coa";
import { withholdingLabel } from "../data/labels";
import { termLabel } from "../lib/format";
import {
  workflowStatus,
  STATUS_LABEL,
  displayNo,
  netReceivable,
  buildFlagContext,
  invoiceFlags,
  SEVERITY,
  SEVERITY_LABEL,
} from "../lib/invoiceStatus";
import { previewInvoiceJournal, buildInvoiceJournalEntry, lineDpp } from "../lib/invoiceJournal";
import "./modules.css";
import "./invoice-create.css";
import "./bill-detail.css";
import "./bill-detail-prod.css";
import "./invoice-detail.css";

// Invoice Detail — production AR design (Figma "Account-Receivable", section
// "Invoice Detail Page", adopted 9 Dec 2026). Mirrors BillDetailPage's
// production layout (the `bdx-` classes) for AR: customer in place of vendor,
// Net Receivable in place of Net Payable, and PPh 23 booked at posting.
//
//   Draft → Pending Review → Approved → Posted   (+ On Hold, Canceled)
//
// Approve and Post stay separate steps, as on Bills. Every transition goes
// through updateInvoice(id, patch, auditEntry) so the Audit Trail records it.

// ─── Formatting ─────────────────────────────────────────────────────────────

const fmt2 = (n) => Number(n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTH_LABEL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function formatDateLong(input) {
  if (!input) return "-";
  const d = new Date(input);
  if (isNaN(d.getTime())) return "-";
  return `${String(d.getDate()).padStart(2, "0")} ${MONTH_LABEL[d.getMonth()]} ${d.getFullYear()}`;
}
function periodLabel(yyyymm) {
  if (!yyyymm) return "-";
  const [y, m] = yyyymm.split("-").map((n) => parseInt(n, 10));
  return `${MONTH_LABEL[m - 1] || ""} ${y}`;
}
const pct = (rate) => `${+((rate || 0) * 100).toFixed(2)}%`;
const has = (v) => v != null && v !== "" && v !== "—";
const todayIso = () => new Date().toISOString().slice(0, 10);

// ─── Record helpers (local; see report) ─────────────────────────────────────

// Effective tax rates: the stored rate, else derived from the amounts.
function ppnRateOf(inv) {
  if (inv.ppnRate != null) return inv.ppnRate;
  return inv.dpp > 0 && inv.ppn ? inv.ppn / inv.dpp : 0;
}
function pph23RateOf(inv) {
  if (inv.pph23Rate != null) return inv.pph23Rate;
  return inv.dpp > 0 && inv.pph23 ? inv.pph23 / inv.dpp : 0;
}

// Per-line figures. Seed lines carry only {desc, qty, unit, price, subtotal}:
// no discount, no per-line tax and no category. Taxes then spread over the
// lines at the invoice's effective rate; a line that names its own taxes
// (`taxes: ["ppn","pph23"]`) or amounts (`ppn`, `pph23`) keeps them.
function lineRows(inv, round) {
  const ppnRate = ppnRateOf(inv);
  const pphRate = pph23RateOf(inv);
  return (inv.items || []).map((it) => {
    const qty = Number(it.qty) || 0;
    const price = Number(it.price) || 0;
    const discount = Number(it.discount) || 0;
    const dpp = lineDpp(it);
    const taxes = Array.isArray(it.taxes) ? it.taxes : null;
    const ppn = it.ppn != null ? it.ppn : taxes && !taxes.includes("ppn") ? 0 : round(dpp * ppnRate);
    const pph23 = it.pph23 != null ? it.pph23 : taxes && !taxes.includes("pph23") ? 0 : round(dpp * pphRate);
    const category = it.category || (it.acct && COA_BY_CODE[it.acct]?.name) || null;
    return { desc: it.desc || "-", category, qty, unit: it.unit, price, discount, dpp, ppn, pph23, ppnRate: it.ppnRate ?? ppnRate, pphRate: it.pph23Rate ?? pphRate, subtotal: dpp + ppn };
  });
}

// Amounts are stored in IDR, the entity's functional currency (as on Bills):
// dpp / ppn / pph23 / total and each line's dpp & subtotal. Only a line's
// unit price and discount stay in the invoice's own currency, with fcyTotal
// the foreign total (InvoiceUploadPage).
//
// idrView — the copy the JE reads: lines without a stored IDR dpp get their
// price and discount scaled to IDR. fcyView — the copy the page shows on a
// non-IDR invoice: IDR amounts divided back to the invoice's currency.
function fxOf(inv) {
  return inv.currency && inv.currency !== "IDR" && inv.fxRate ? Number(inv.fxRate) : 1;
}
function idrView(inv) {
  const fx = fxOf(inv);
  if (fx === 1) return inv;
  return {
    ...inv,
    items: (inv.items || []).map((it) => (it.dpp != null ? it : {
      ...it, price: Math.round((Number(it.price) || 0) * fx), discount: Math.round((Number(it.discount) || 0) * fx),
    })),
  };
}
function fcyView(inv) {
  const fx = fxOf(inv);
  if (fx === 1) return inv;
  const d = (n) => (n == null ? n : Math.round((n / fx) * 100) / 100);
  return {
    ...inv,
    dpp: d(inv.dpp), ppn: d(inv.ppn), pph23: d(inv.pph23), total: inv.fcyTotal ?? d(inv.total),
    items: (inv.items || []).map((it) => ({
      ...it, dpp: d(it.dpp), subtotal: d(it.subtotal),
      ...(it.ppn != null ? { ppn: d(it.ppn) } : {}), ...(it.pph != null ? { pph: d(it.pph) } : {}),
      ...(it.pph23 != null ? { pph23: d(it.pph23) } : {}),
    })),
  };
}

// The company account the customer pays into: inv.bankAccount (an id or an
// object), else the first active IDR account.
function companyBankOf(inv) {
  const b = inv.bankAccount;
  if (b && typeof b === "object") return b;
  if (typeof b === "string") return bankAccountById(b) || COMPANY_BANK_ACCOUNTS.find((a) => a.number === b) || null;
  return COMPANY_BANK_ACCOUNTS.find((a) => a.currency === "IDR" && a.active !== false) || COMPANY_BANK_ACCOUNTS[0] || null;
}
const last4 = (n) => String(n || "").replace(/\D/g, "").slice(-4);

// Attachments, grouped by type. Falls back to what the record implies: the
// invoice PDF, plus the Faktur Pajak / Sales Order when their numbers exist.
const ATTACH_KEY = {
  invoice: "invoice", faktur: "faktur", fakturPajak: "faktur", faktur_pajak: "faktur", tax: "faktur",
  salesOrder: "salesOrder", sales_order: "salesOrder", so: "salesOrder",
  deliveryOrder: "deliveryOrder", delivery_order: "deliveryOrder", do: "deliveryOrder",
  contract: "contract",
};
const ATTACH_GROUP = { invoice: "Invoice", faktur: "Faktur Pajak", salesOrder: "Sales Order", deliveryOrder: "Delivery Order", contract: "Contract", others: "Others" };
function attachmentsOf(inv) {
  const raw = Array.isArray(inv.attachments) && inv.attachments.length ? inv.attachments : null;
  if (raw) {
    return raw.map((a) => (typeof a === "string"
      ? { type: "others", name: a }
      : { ...a, type: ATTACH_KEY[a.type] || "others", name: a.name || a.file || a.fileName || "file.pdf" }));
  }
  return [
    { type: "invoice", name: inv.pdf?.uploadedFile || "invoice.pdf" },
    ...(has(inv.fakturPajak) ? [{ type: "faktur", name: "Faktur Pajak.pdf" }] : []),
    ...(has(inv.salesOrder) ? [{ type: "salesOrder", name: "sales-order.pdf" }] : []),
  ];
}
// Preview-able document kinds (a rendered mock each).
const PREVIEWABLE = ["invoice", "faktur", "salesOrder"];

// ─── Stepper ────────────────────────────────────────────────────────────────
// Draft — Pending Review — Approved — Posted. On Hold sits on the Pending Review
// step (an approver holds a submitted invoice); Canceled on Draft (only a draft
// can be deleted). Same markup as Bills so bill-detail-prod.css skins it.

const STEPS = [
  { key: "DRAFT", label: "Draft" },
  { key: "PENDING_REVIEW", label: "Pending Review" },
  { key: "APPROVED", label: "Approved" },
  { key: "POSTED", label: "Posted" },
];
function StatusStepper({ ws }) {
  const branch = ws === "ON_HOLD" ? { at: 1, cls: "hold", label: STATUS_LABEL.ON_HOLD }
    : ws === "CANCELED" ? { at: 0, cls: "canceled", label: STATUS_LABEL.CANCELED }
    : null;
  const activeIdx = branch ? branch.at : ws === "POSTED" ? STEPS.length : STEPS.findIndex((s) => s.key === ws);
  return (
    <div className="bd-stepper-wrap">
      <ol className="bd-stepper">
        {STEPS.map((s, i) => {
          const state = i < activeIdx ? "done" : i === activeIdx ? "active" : "pending";
          const isBranch = branch && i === branch.at;
          return (
            <li key={s.key} className={`bd-step bd-step-${state}${isBranch ? ` ivd-step-${branch.cls}` : ""}`}>
              <div className="bd-step-dot">
                {state === "done" ? (
                  <svg viewBox="0 0 12 12" aria-hidden><polyline points="2 6 5 9 10 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                ) : isBranch && branch.cls === "canceled" ? (
                  <svg viewBox="0 0 12 12" aria-hidden><path d="M3.5 3.5l5 5M8.5 3.5l-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
                ) : (
                  <span className="bd-step-num">{i + 1}</span>
                )}
              </div>
              <div className="bd-step-lbl">{isBranch ? branch.label : s.label}</div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ─── Small pieces ───────────────────────────────────────────────────────────

function KvRow({ label, value, mono, field, className = "", children }) {
  return (
    <div className={`bdx-kv${className ? " " + className : ""}`} data-fx={field}>
      <div className="bdx-kv-lbl">{label}</div>
      <div className={`bdx-kv-val${mono ? " mono" : ""}`}>{value}</div>
      {children}
    </div>
  );
}

// Invoice Number row. When the upload's number couldn't be read the row turns
// red with an inline Edit that writes pdf.uploadedNo (clears the Blocking flag).
function InvoiceNoRow({ inv, posted, unread, canEdit, editing, setEditing, onSave }) {
  const [draft, setDraft] = useState("");
  const value = posted || has(inv.invNo) ? inv.invNo : inv.pdf?.uploadedNo || "-";
  const start = () => { setDraft(inv.pdf?.uploadedNo || ""); setEditing(true); };
  const commit = () => {
    const v = draft.trim();
    if (v) onSave(v);
    setEditing(false);
  };
  return (
    <KvRow label="Invoice Number" field="invNo" mono value={value} className={unread ? "bd-field-red" : ""}>
      {(unread || editing) && (
        <div className="bd-field-flag">
          {unread && <div className="bd-rule-note">Invoice number couldn't be read</div>}
          {canEdit && (editing ? (
            <div className="bd-field-edit">
              <input
                className="bd-field-input"
                value={draft}
                autoFocus
                placeholder="Number printed on the invoice"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEditing(false); }}
              />
              <button type="button" className="bd-field-edit-btn save" onClick={commit}>Save</button>
              <button type="button" className="bd-field-edit-btn cancel" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          ) : (
            <div className="bd-field-actions">
              <button type="button" className="bd-field-action edit" onClick={start}>
                <svg viewBox="0 0 12 12" aria-hidden><path d="M2 10h2l5.5-5.5-2-2L2 8v2zM8.5 2L10 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                Edit
              </button>
            </div>
          ))}
        </div>
      )}
      {posted && inv.pdf?.uploadedNo && inv.pdf.uploadedNo !== inv.invNo && (
        <div className="ivd-kv-note">printed no. {inv.pdf.uploadedNo}</div>
      )}
    </KvRow>
  );
}

function RefRow({ label, value, onClick }) {
  return (
    <KvRow
      label={label}
      mono
      value={has(value)
        ? (onClick ? <button type="button" className="bd-ref-link" onClick={onClick}>{value}</button> : value)
        : <span className="bd-ref-empty">-</span>}
    />
  );
}

function ItemTax({ row }) {
  const parts = [];
  if (row.ppn > 0) parts.push({ k: "ppn", amt: row.ppn, lbl: `PPN (${pct(row.ppnRate)})` });
  if (row.pph23 > 0) parts.push({ k: "pph", amt: row.pph23, lbl: `PPh 23 (${pct(row.pphRate)})` });
  if (!parts.length) return <span className="bd-item-notax">-</span>;
  return (
    <span className="bdx-taxes">
      {parts.map((p) => (
        <span className="bdx-tax" key={p.k}>
          <span className="mono">{fmt2(p.amt)}</span>
          <span className={`bdx-tax-chip ${p.k}`}>{p.lbl}</span>
        </span>
      ))}
    </span>
  );
}

// ─── Needs Your Attention ───────────────────────────────────────────────────

const TIERS = [
  { key: SEVERITY.BLOCKING, cls: "blocking" },
  { key: SEVERITY.REVIEW, cls: "review" },
  { key: SEVERITY.ADVISORY, cls: "advisory" },
];
const TIER_CLS = Object.fromEntries(TIERS.map((t) => [t.key, t.cls]));
const RESOLVE_HOW = { correct: "This is Correct", fixed: "Already Fixed" };
// Where an exception points on the page.
const FLAG_TARGET = { invNo: "invNo", customer: "customer", total: "total" };

function Attention({ items, canResolve, onOpen, onLocate }) {
  const [collapsed, setCollapsed] = useState(false);
  if (!items.length) return null;
  const sorted = [...items].sort((a, b) => TIERS.findIndex((t) => t.key === a.severity) - TIERS.findIndex((t) => t.key === b.severity));
  const openCount = sorted.filter((f) => f.status === "open").length;
  return (
    <section className="bdx-attn" aria-label="Needs your attention">
      <button type="button" className="bdx-attn-head" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>
        <svg className="bdx-attn-ico" viewBox="0 0 20 20" aria-hidden><path d="M10 3l7.5 13h-15z" /><path d="M10 8.5v3.5M10 14.3v.2" /></svg>
        <span className="bdx-attn-title">Needs Your Attention</span>
        <span className="bdx-attn-count">{openCount} open</span>
        <svg className={`bdx-attn-chev${collapsed ? " folded" : ""}`} viewBox="0 0 16 16" aria-hidden><path d="M4 10l4-4 4 4" /></svg>
      </button>
      {!collapsed && (
        <div className="bdx-attn-list">
          {sorted.map((f) => {
            const cls = TIER_CLS[f.severity] || "review";
            const resolved = f.status !== "open";
            const target = FLAG_TARGET[f.field] || null;
            // A Blocking exception needs a fix on the record, so its card
            // takes you to the field; the others open the resolve modal.
            const clickable = !resolved && f.source !== "status" && (f.severity === SEVERITY.BLOCKING ? !!target : canResolve);
            const activate = () => (f.severity === SEVERITY.BLOCKING ? onLocate(target, f) : onOpen(f));
            return (
              <div
                key={f.id}
                className={`bdx-attn-item ${cls}${resolved ? " resolved" : ""}${clickable ? " ivd-attn-click" : ""}`}
                role={clickable ? "button" : undefined}
                tabIndex={clickable ? 0 : undefined}
                onClick={clickable ? activate : undefined}
                onKeyDown={clickable ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } } : undefined}
              >
                <div className="bdx-attn-body">
                  <div className="bdx-attn-line">
                    <span className={`bdx-sev ${cls}`}>{SEVERITY_LABEL[f.severity]}</span>
                    <span className="bdx-attn-label">{f.label}</span>
                  </div>
                  <div className="bdx-attn-msg">{f.detail}</div>
                  {resolved && f.resolution && (
                    <div className="ivd-attn-res">
                      Resolved · {RESOLVE_HOW[f.resolution.how] || f.resolution.how} · {f.resolution.by}{f.resolution.at ? ` · ${formatDateLong(f.resolution.at)}` : ""}
                    </div>
                  )}
                </div>
                <div className="bdx-attn-acts" onClick={(e) => e.stopPropagation()}>
                  {resolved ? (
                    <span className="bdx-attn-done">Resolved</span>
                  ) : f.source !== "status" && f.severity !== SEVERITY.BLOCKING && canResolve ? (
                    <button type="button" className="bdx-btn outline sm" onClick={() => onOpen(f)}>
                      <svg viewBox="0 0 16 16" aria-hidden><path d="M3.5 8.5l3 3 6-7" /></svg>Resolve
                    </button>
                  ) : null}
                  {target && !resolved && (
                    <button type="button" className="bdx-locate" onClick={() => onLocate(target, f)} aria-label={`Show ${f.label} on the page`} title="Show on the page">
                      <svg viewBox="0 0 16 16" aria-hidden><circle cx="7" cy="7" r="4.25" /><path d="M10.2 10.2L13 13" /></svg>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ─── Modals ─────────────────────────────────────────────────────────────────

function ModalShell({ title, sub, onClose, children, footer, tone = "info" }) {
  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="modal-box ivd-modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="ivd-modal-x" aria-label="Close" onClick={onClose}>
          <svg viewBox="0 0 16 16" aria-hidden><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
        <div className={`ivd-modal-ico ${tone}`} aria-hidden>
          <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7.5" /><path d="M10 6v5M10 13.6v.2" /></svg>
        </div>
        <div className="ivd-modal-title">{title}</div>
        {sub && <div className="modal-sub">{sub}</div>}
        {children}
        <div className="modal-footer">{footer}</div>
      </div>
    </div>
  );
}

function ResolveModal({ flag, onClose, onResolve }) {
  const [how, setHow] = useState("correct");
  return (
    <ModalShell
      title="Resolve this exception?"
      sub="Choose how you're resolving it."
      onClose={onClose}
      footer={<>
        <button type="button" className="modal-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className="modal-confirm" onClick={() => onResolve(flag, how)}>Resolve</button>
      </>}
    >
      <div className="ivd-modal-flag">{flag.label}</div>
      <div className="ivd-choices" role="radiogroup" aria-label="How it was resolved">
        {Object.entries(RESOLVE_HOW).map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={how === k} className={`ivd-choice${how === k ? " on" : ""}`} onClick={() => setHow(k)}>
            {label}
          </button>
        ))}
      </div>
    </ModalShell>
  );
}

// Return / Put on Hold (reason required) and Delete (no reason).
function ReasonModal({ cfg, onClose, onConfirm }) {
  const [reason, setReason] = useState("");
  const ok = !cfg.needsReason || reason.trim().length > 0;
  return (
    <ModalShell
      title={cfg.title}
      sub={cfg.sub}
      tone={cfg.tone}
      onClose={onClose}
      footer={<>
        <button type="button" className="modal-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className={`modal-confirm${cfg.tone === "danger" ? " ivd-danger" : ""}`} disabled={!ok} onClick={() => ok && onConfirm(reason.trim())}>
          {cfg.confirm}
        </button>
      </>}
    >
      {cfg.needsReason && (
        <div className="fld">
          <label htmlFor="ivd-reason">Reason</label>
          <textarea id="ivd-reason" autoFocus value={reason} placeholder={cfg.placeholder} onChange={(e) => setReason(e.target.value)} />
        </div>
      )}
    </ModalShell>
  );
}

// ─── Document preview ───────────────────────────────────────────────────────

function InvoiceDoc({ inv, customer, bank, rows, cur }) {
  const net = netReceivable(inv);
  const printedNo = inv.pdf?.uploadedNo || displayNo(inv);
  const paid = inv.payStatus === "paid";
  return (
    <div className="a4-doc">
      <div className="a4-head2">
        <div className="a4-brand">
          <div className="a4-brand-name">{COMPANY.legalName}</div>
          <div className="a4-brand-tag">{COMPANY.industry}</div>
        </div>
        <div className="a4-head-meta">
          <div className="ivd-doc-title">INVOICE</div>
          <div className="a4-head-row"><span className="a4-head-lbl">No.</span><span className="a4-head-val">{printedNo}</span></div>
          <span className={`ivd-doc-chip${paid ? " paid" : ""}`}>{paid ? "Lunas" : "Belum dibayar"}</span>
        </div>
      </div>

      <div className="a4-addr-grid">
        <div className="a4-addr">
          <div className="a4-addr-lbl">DITAGIHKAN KEPADA</div>
          <div className="a4-addr-name">{customer?.legalName || customer?.name || inv.customerName}</div>
          {customer?.address && <div className="a4-addr-line">{customer.address}</div>}
          {customer?.npwp && <div className="a4-addr-line">NPWP: {customer.npwp}</div>}
        </div>
        <div className="a4-addr" />
        <div className="a4-addr ivd-doc-meta">
          <div><span>Tanggal</span><span>{formatDateLong(inv.date)}</span></div>
          <div><span>Jatuh tempo</span><span>{formatDateLong(inv.due)}</span></div>
          {has(inv.custPO) && <div><span>No. PO</span><span>{inv.custPO}</span></div>}
          <div><span>Termin</span><span>{termLabel(customer?.top)}</span></div>
        </div>
      </div>

      <div className="a4-items2">
        <table>
          <thead>
            <tr>
              <th>DESKRIPSI</th>
              <th className="r">QTY</th>
              <th className="r">HARGA SATUAN</th>
              <th className="r">DPP</th>
              <th className="r">PPN</th>
              <th className="r">JUMLAH</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td><div className="a4-item-name">{r.desc}</div></td>
                <td className="r mono">{r.qty.toLocaleString("id-ID")}</td>
                <td className="r mono">{fmt2(r.price)}</td>
                <td className="r mono">{fmt2(r.dpp)}</td>
                <td className="r mono">{r.ppn ? fmt2(r.ppn) : "-"}</td>
                <td className="r mono">{fmt2(r.subtotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="a4-total">
        <div className="a4-tb">
          <div className="a4-tr"><span className="lbl">Subtotal (DPP)</span><span className="val">{fmt2(inv.dpp)}</span></div>
          {inv.ppn > 0 && <div className="a4-tr"><span className="lbl">PPN {pct(ppnRateOf(inv))}</span><span className="val">{fmt2(inv.ppn)}</span></div>}
          <div className="a4-tr grand"><span className="lbl">TOTAL ({cur})</span><span className="val">{fmt2(inv.total)}</span></div>
          {inv.pph23 > 0 && (
            <div className="ivd-doc-pph">Dipotong PPh 23 ({pct(pph23RateOf(inv))}) atas jasa: {cur} {fmt2(inv.pph23)} — dibayar {cur} {fmt2(net)}</div>
          )}
        </div>
      </div>

      <div className="a4-addr-grid ivd-doc-foot">
        <div className="a4-addr">
          <div className="a4-addr-lbl">PEMBAYARAN KE</div>
          {bank ? (
            <>
              <div className="a4-addr-line">Bank {bank.bank || bank.name}</div>
              <div className="a4-addr-line">No. Rek: {bank.number || bank.acc}</div>
              <div className="a4-addr-line">a.n. {bank.holder || COMPANY.legalName}</div>
            </>
          ) : <div className="a4-addr-line">-</div>}
        </div>
        <div className="a4-addr">
          <div className="a4-addr-lbl">FAKTUR PAJAK</div>
          <div className="a4-addr-line">{has(inv.fakturPajak) ? inv.fakturPajak : "-"}</div>
        </div>
        <div className="a4-addr">
          <div className="a4-addr-lbl">HORMAT KAMI</div>
          <div className="a4-addr-line">Finance Dept.</div>
        </div>
      </div>

      {inv.memo && (
        <div className="a4-notes">
          <div className="a4-notes-lbl">CATATAN</div>
          <div className="a4-notes-body">{inv.memo}</div>
        </div>
      )}
      <div className="a4-footer">{COMPANY.email} · {COMPANY.phone}</div>
    </div>
  );
}

// Faktur Pajak and Sales Order: a plain rendering of the record, enough to
// compare against the form.
function SupportDoc({ kind, inv, customer, rows, cur }) {
  const isFaktur = kind === "faktur";
  return (
    <div className="a4-doc">
      <div className="a4-head2">
        <div className="a4-brand">
          <div className="a4-brand-name">{isFaktur ? "Faktur Pajak" : "Sales Order"}</div>
          <div className="a4-brand-tag">{COMPANY.legalName} · NPWP {COMPANY.npwp}</div>
        </div>
        <div className="a4-head-meta">
          <div className="a4-head-row"><span className="a4-head-lbl">{isFaktur ? "Kode & No. Seri" : "SO No."}</span><span className="a4-head-val">{isFaktur ? inv.fakturPajak : inv.salesOrder}</span></div>
          <div className="a4-head-row"><span className="a4-head-lbl">Date</span><span className="a4-head-val">{formatDateLong(inv.date)}</span></div>
        </div>
      </div>
      <div className="a4-addr-grid">
        <div className="a4-addr">
          <div className="a4-addr-lbl">{isFaktur ? "PEMBELI BKP/JKP" : "CUSTOMER"}</div>
          <div className="a4-addr-name">{customer?.legalName || inv.customerName}</div>
          {customer?.address && <div className="a4-addr-line">{customer.address}</div>}
          {customer?.npwp && <div className="a4-addr-line">NPWP {customer.npwp}</div>}
        </div>
      </div>
      <div className="a4-items2">
        <table>
          <thead><tr><th>DESCRIPTION</th><th className="r">QTY</th><th className="r">{isFaktur ? "DPP" : "AMOUNT"}</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}><td><div className="a4-item-name">{r.desc}</div></td><td className="r mono">{r.qty.toLocaleString("id-ID")}</td><td className="r mono">{fmt2(r.dpp)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="a4-total">
        <div className="a4-tb">
          <div className="a4-tr"><span className="lbl">DPP</span><span className="val">{fmt2(inv.dpp)}</span></div>
          {isFaktur && <div className="a4-tr"><span className="lbl">PPN</span><span className="val">{fmt2(inv.ppn || 0)}</span></div>}
          <div className="a4-tr grand"><span className="lbl">Total ({cur})</span><span className="val">{fmt2(isFaktur ? inv.total : inv.dpp)}</span></div>
        </div>
      </div>
    </div>
  );
}

function PreviewPanel({ docs, active, setActive, onClose, onDownload, render }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const current = docs.find((d) => d.type === active) || docs[0];
  return (
    <div className="bdx-preview-inner">
      <div className="bdx-preview-head">
        <h2 className="bdx-preview-title">Document Preview</h2>
        <div className="bdx-preview-tools">
          <div className="bdx-preview-menu-wrap">
            <button type="button" className="bdx-icon-btn" aria-label="Document actions" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
              <svg viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="3.5" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="8" cy="12.5" r="1.2" /></svg>
            </button>
            {menuOpen && (
              <div className="bdx-preview-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onDownload(current); }}>Download PDF</button>
              </div>
            )}
          </div>
          <button type="button" className="bdx-icon-btn" aria-label="Close document preview" onClick={onClose}>
            <svg viewBox="0 0 16 16" aria-hidden><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
      </div>
      <div className="bdx-preview-tabs" role="tablist">
        {docs.map((d) => (
          <button key={d.type} type="button" role="tab" aria-selected={current?.type === d.type} className={`bdx-preview-tab${current?.type === d.type ? " active" : ""}`} onClick={() => setActive(d.type)}>
            {d.name}
          </button>
        ))}
      </div>
      <div className="ap-doc-host bdx-preview-doc">{current && render(current.type)}</div>
    </div>
  );
}

// ─── Footer ─────────────────────────────────────────────────────────────────

const ico = (d) => <svg viewBox="0 0 16 16" aria-hidden>{d}</svg>;
const ICON = {
  delete: ico(<><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /><path d="M7 7v4M9 7v4" /></>),
  edit: ico(<><path d="M3 13h2.5L12.5 6 10 3.5 3 10.5z" /><path d="M8.8 4.7l2.5 2.5" /></>),
  submit: ico(<path d="M14 2L7 9M14 2l-4.5 12-2.5-5-5-2.5z" />),
  back: ico(<path d="M6 4L3 7l3 3M3 7h6.5a3.5 3.5 0 010 7H8" />),
  hold: ico(<><rect x="3.5" y="3" width="3" height="10" rx="1" /><rect x="9.5" y="3" width="3" height="10" rx="1" /></>),
  check: ico(<path d="M3.5 8.5l3 3 6-7" />),
  book: ico(<><path d="M2.5 3.5h4a1.5 1.5 0 011.5 1.5v8a1.5 1.5 0 00-1.5-1.5h-4z" /><path d="M13.5 3.5h-4A1.5 1.5 0 008 5v8a1.5 1.5 0 011.5-1.5h4z" /></>),
  play: ico(<path d="M5 3.5l7 4.5-7 4.5z" />),
};

// ─── Page ───────────────────────────────────────────────────────────────────

export default function InvoiceDetailPage() {
  const navigate = useNavigate();
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const { invoices, updateInvoice, postInvoice } = useInvoices();
  const { customerById } = useCustomers();
  const { user, hasCapability } = useCurrentUser();
  const { addJournalEntry, peekNextJeNumber } = useJournalEntries();
  const { closedThrough } = useClosePeriod();

  const [tab, setTab] = useState(() => {
    const t = searchParams.get("tab");
    return ["detail", "posting", "audit"].includes(t) ? t : "detail";
  });
  const [docView, setDocView] = useState("invoice");
  const [previewOpen, setPreviewOpen] = useState(true);
  const [previewW, setPreviewW] = useState(null);
  const [editingNo, setEditingNo] = useState(false);
  const [resolving, setResolving] = useState(null);
  const [reasonCfg, setReasonCfg] = useState(null);
  const [toast, setToast] = useState("");
  const toastTmr = useRef(null);
  const mainRef = useRef(null);

  const flagCtx = useMemo(() => buildFlagContext(invoices), [invoices]);
  const inv = invoices.find((i) => i.id === id);

  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 2400);
  }
  const goBack = () => {
    if (typeof window !== "undefined" && window.history.state && window.history.state.idx > 0) navigate(-1);
    else navigate("/invoices");
  };

  if (!inv) {
    return (
      <div className="bd-page">
        <div className="bd-notfound">
          <div className="bd-notfound-title">Invoice not found</div>
          <div className="bd-notfound-sub">
            No invoice with ID <span className="bd-mono">{id}</span> exists in the current dataset.
          </div>
          <button type="button" className="bdx-btn outline" onClick={() => navigate("/invoices")}>← Back to invoices</button>
        </div>
      </div>
    );
  }

  const by = user?.name || "Unknown user";
  const ws = workflowStatus(inv);
  const posted = ws === "POSTED";
  const canTransact = hasCapability("ar.transact");
  const canApprove = hasCapability("ar.approve");
  const canPost = hasCapability("ar.post");
  const preApproval = ws === "DRAFT" || ws === "PENDING_REVIEW" || ws === "ON_HOLD";

  const customer = customerById?.(inv.customer) || CUSTOMERS.find((c) => c.id === inv.customer) || null;
  const bank = companyBankOf(inv);
  const cur = inv.currency || "IDR";
  const fx = cur !== "IDR" && inv.fxRate ? Number(inv.fxRate) : null;
  const round = fx ? (n) => Math.round(n * 100) / 100 : Math.round;
  const shown = fcyView(inv);
  const rows = lineRows(shown, round);
  const net = netReceivable(shown);
  const discountTotal = rows.reduce((s, r) => s + r.discount, 0) || Number(inv.discount) || 0;
  const grossSubtotal = (shown.dpp || 0) + discountTotal;
  const idr = (n) => (fx ? <div className="ivd-fx">(≈ IDR {fmt2(n * fx)})</div> : null);

  // ── Exceptions ──────────────────────────────────────────────────────────
  const flags = invoiceFlags(inv, flagCtx).map((f) => ({ ...f, source: "rule" }));
  const statusItems = ws === "ON_HOLD" ? [{
    id: "status:hold", source: "status", severity: SEVERITY.REVIEW, status: "open", field: null,
    label: "On hold",
    detail: `${inv.hold?.reason || "Held by the approver"}${inv.hold?.by ? ` — ${inv.hold.by}` : ""}${inv.hold?.since ? `, since ${formatDateLong(inv.hold.since)}` : ""}`,
  }] : [];
  const attention = [...statusItems, ...flags];
  const openBlocking = flags.filter((f) => f.status === "open" && f.severity === SEVERITY.BLOCKING);
  const openFlag = (fid) => flags.some((f) => f.id === fid && f.status === "open");
  const unreadNo = openFlag("inv_no_unread");
  const totalFlagged = flags.some((f) => f.status === "open" && f.field === "total" && f.severity === SEVERITY.REVIEW);
  const customerFlagged = flags.some((f) => f.status === "open" && f.field === "customer");

  function locate(target, f) {
    if (tab !== "detail") setTab("detail");
    if (target === "invNo" && f?.id === "inv_no_unread" && (canTransact || canApprove) && preApproval) setEditingNo(true);
    setTimeout(() => {
      const el = document.querySelector(`.bdx-form [data-fx="${target}"]`);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("bdx-flash");
      void el.offsetWidth;
      el.classList.add("bdx-flash");
    }, 30);
  }

  function resolveFlag(f, how) {
    updateInvoice(inv.id, {
      flagResolutions: { ...(inv.flagResolutions || {}), [f.id]: { how, by, at: todayIso() } },
    }, { type: "reviewed", action: `Resolved "${f.label}" — ${RESOLVE_HOW[how]}`, by });
    setResolving(null);
    showToast(`Resolved "${f.label}"`);
  }

  function saveInvoiceNo(v) {
    const before = inv.pdf?.uploadedNo || "—";
    updateInvoice(inv.id, { pdf: { ...(inv.pdf || {}), uploadedNo: v } }, {
      type: "edited", action: `Invoice number entered: ${before} → ${v}`, by,
    });
    showToast("Invoice number saved");
  }

  // ── Transitions ─────────────────────────────────────────────────────────
  function act(key) {
    switch (key) {
      case "delete":
        setReasonCfg({
          key, tone: "danger", title: "Delete this draft?", confirm: "Delete",
          sub: "The invoice moves to Canceled. It stays in the list and the audit trail, and can't be submitted again.",
        });
        break;
      case "edit":
        navigate(`/invoices/new?edit=${encodeURIComponent(inv.id)}`);
        break;
      case "submit":
        updateInvoice(inv.id, { approval: "review", returned: null }, { type: "submitted", action: "Submitted for review", by });
        showToast(`${displayNo(inv)} submitted for review`);
        break;
      case "unsubmit":
        updateInvoice(inv.id, { approval: "draft" }, { type: "unsubmitted", action: "Submission canceled — back to Draft", by });
        showToast("Submission canceled");
        break;
      case "return":
        setReasonCfg({
          key, tone: "info", title: "Return to AR staff?", confirm: "Return", needsReason: true,
          sub: "The invoice goes back to Draft with your reason, for the preparer to fix and resubmit.",
          placeholder: "What needs to change?",
        });
        break;
      case "hold":
        setReasonCfg({
          key, tone: "info", title: "Put this invoice on hold?", confirm: "Put on Hold", needsReason: true,
          sub: "It stays out of Approved until you release it.",
          placeholder: "Why is it on hold?",
        });
        break;
      case "approve":
        updateInvoice(inv.id, { approval: "approved" }, { type: "approved", action: "Approved — ready to post", by });
        showToast(`${displayNo(inv)} approved — ready to post`);
        break;
      case "release":
        updateInvoice(inv.id, { approval: "review", hold: null }, { type: "released", action: "Released from hold — back to Pending Review", by });
        showToast("Released — back to Pending Review");
        break;
      case "post": {
        const jeNumber = peekNextJeNumber();
        addJournalEntry(buildInvoiceJournalEntry(idrView(inv), jeNumber, by));
        postInvoice(inv.id, { jeNumber, by });
        setTab("posting");
        showToast(`Posted to GL · ${jeNumber}`);
        break;
      }
      case "viewJe":
        navigate(`/journal-entry?je=${encodeURIComponent(inv.je_number)}`);
        break;
      default:
    }
  }

  function confirmReason(reason) {
    const cfg = reasonCfg;
    setReasonCfg(null);
    if (cfg.key === "delete") {
      updateInvoice(inv.id, { approval: "canceled" }, { type: "canceled", action: "Draft deleted — invoice canceled", by });
      showToast("Draft deleted");
    } else if (cfg.key === "return") {
      updateInvoice(inv.id, { approval: "draft", returned: { reason, by } }, { type: "returned", action: "Returned to AR staff", note: reason, by });
      showToast("Returned to AR staff");
    } else if (cfg.key === "hold") {
      updateInvoice(inv.id, { approval: "hold", hold: { reason, by, since: todayIso() } }, { type: "hold", action: "Put on hold", note: reason, by });
      showToast("Put on hold");
    }
  }

  // Footer actions by status × role. Permission-blocked actions are hidden;
  // state blocks (open Blocking exceptions) stay visible but disabled.
  const blocked = openBlocking.length > 0;
  let actions = [];
  let barNote = null;
  let blockMsg = null;
  switch (ws) {
    case "DRAFT":
      if (canTransact) {
        actions = [
          { key: "delete", label: "Delete", icon: ICON.delete, danger: true },
          { key: "edit", label: "Edit", icon: ICON.edit },
          { key: "submit", label: "Submit for Review", icon: ICON.submit, primary: true, disabled: blocked },
        ];
        if (blocked) blockMsg = "Resolve blocking exceptions to submit for review";
      } else barNote = "Draft — being prepared by AR staff";
      break;
    case "PENDING_REVIEW":
      if (canApprove) {
        actions = [
          { key: "return", label: "Return", icon: ICON.back },
          { key: "hold", label: "Put on Hold", icon: ICON.hold },
          { key: "approve", label: "Approve", icon: ICON.check, primary: true, disabled: blocked },
        ];
        if (blocked) blockMsg = "Resolve blocking exceptions to approve";
      } else {
        if (canTransact) actions = [{ key: "unsubmit", label: "Cancel Submission", icon: ICON.back }];
        barNote = "Waiting for an approver";
      }
      break;
    case "ON_HOLD":
      barNote = `On hold — ${inv.hold?.reason || "held by the approver"}${inv.hold?.by ? ` (${inv.hold.by})` : ""}`;
      if (canApprove) actions = [{ key: "release", label: "Release Hold", icon: ICON.play, primary: true }];
      break;
    case "APPROVED":
      if (canPost) {
        actions = [{ key: "post", label: "Post", icon: ICON.check, primary: true, disabled: blocked }];
        if (blocked) blockMsg = "Resolve blocking exceptions to post";
      } else barNote = "Approved — waiting for someone with posting rights to post it";
      break;
    case "POSTED":
      if (inv.je_number) actions = [{ key: "viewJe", label: "View Journal Entry", icon: ICON.book }];
      break;
    case "CANCELED":
      barNote = "This invoice was canceled.";
      break;
    default:
  }

  // ── Derived display values ─────────────────────────────────────────────
  const createdBy = (inv.audit || []).find((a) => a.type === "created")?.by || (inv.audit || [])[0]?.by;
  const period = (inv.postingDate || inv.date || "").slice(0, 7);
  const periodClosed = !!period && !!closedThrough && period <= closedThrough;
  const attachments = attachmentsOf(inv);
  const attachGroups = Object.keys(ATTACH_GROUP)
    .map((k) => ({ k, label: ATTACH_GROUP[k], files: attachments.filter((a) => a.type === k) }))
    .filter((g) => g.files.length);
  const previewDocs = PREVIEWABLE
    .map((t) => {
      const file = attachments.find((a) => a.type === t);
      if (!file) return null;
      if (t === "faktur" && !has(inv.fakturPajak)) return null;
      if (t === "salesOrder" && !has(inv.salesOrder)) return null;
      return { type: t, name: file.name };
    })
    .filter(Boolean);
  if (!previewDocs.some((d) => d.type === "invoice")) previewDocs.unshift({ type: "invoice", name: "invoice.pdf" });
  const openDoc = (type) => {
    if (previewDocs.some((d) => d.type === type)) { setDocView(type); setPreviewOpen(true); }
    else showToast("No preview for this file");
  };

  const receipts = inv.receipts || [];
  const lastReceipt = receipts[receipts.length - 1];
  const paidAudit = [...(inv.audit || [])].reverse().find((a) => a.type === "paid");
  const payDate = lastReceipt?.date || (inv.payStatus !== "unpaid" ? paidAudit?.date : null);
  const payTime = !lastReceipt && paidAudit?.time ? paidAudit.time : null;
  const payPill = inv.payStatus === "paid" ? ["posted", "Paid"] : inv.payStatus === "partial" ? ["review", "Partial Paid"] : ["draft", "Unpaid"];
  const reconciled = receipts.some((r) => r.lineId);
  const pphDefault = customer
    ? (customer.pph === "pph21" ? "PPh 21" : withholdingLabel(customer.pph || "none", !!customer.npwp))
    : "-";

  const je = previewInvoiceJournal(idrView(inv));
  const auditNewestFirst = [...(inv.audit || [])].reverse();
  const TABS = [["detail", "Details"], ["posting", "Journal Posting"], ["audit", "Audit Trail"]];

  // Drag the divider to resize the preview.
  function startResize(e) {
    e.preventDefault();
    const rect = mainRef.current?.getBoundingClientRect();
    if (!rect) return;
    const move = (ev) => setPreviewW(Math.min(Math.max(rect.right - ev.clientX, 320), Math.max(rect.width - 420, 320)));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  return (
    <div className="bd-page bdx ivd">
      {/* ── Header ───────────────────────────────────────────────────── */}
      <div className="bdx-head">
        <button type="button" className="bdx-back" onClick={goBack}>
          <svg viewBox="0 0 16 16" aria-hidden><path d="M13 8H3M7 4L3 8l4 4" /></svg>
          Back to invoices
        </button>
        <div className="bdx-id">{displayNo(inv)}</div>
        <div className="bdx-title-row">
          <h1 className="bdx-vendor">{inv.customerName || "No customer"}</h1>
          <span className="bdx-sep" aria-hidden />
          <span className="bdx-amt">IDR {fmt2(fx ? net * fx : net)}</span>
        </div>
        <div className="bdx-nav">
          <div className="bdx-tabs" role="tablist">
            {TABS.map(([t, label]) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} className={`bdx-tab${tab === t ? " active" : ""}`} onClick={() => setTab(t)}>
                {label}
              </button>
            ))}
          </div>
          <StatusStepper ws={ws} />
        </div>
      </div>

      <div className={`bdx-main${previewOpen ? "" : " no-preview"}`} ref={mainRef}>
        <div className="bdx-form">
          {tab === "detail" && (
            <>
              <Attention
                items={attention}
                canResolve={(canTransact || canApprove) && !posted}
                onOpen={setResolving}
                onLocate={locate}
              />

              {/* Invoice Information */}
              <section className="bdx-card" data-fx="info">
                <h2 className="bdx-card-title">Invoice Information</h2>
                <div className="bdx-kv-grid">
                  <div>
                    <InvoiceNoRow
                      inv={inv}
                      posted={posted}
                      unread={unreadNo}
                      canEdit={(canTransact || canApprove) && preApproval && inv.source === "upload"}
                      editing={editingNo}
                      setEditing={setEditingNo}
                      onSave={saveInvoiceNo}
                    />
                    <KvRow label="Invoice Date" value={formatDateLong(inv.date)} />
                    <KvRow label="Payment Due Date" value={formatDateLong(inv.due)} />
                    <KvRow label="Posting Date" value={inv.postingDate ? formatDateLong(inv.postingDate) : "-"} />
                    <KvRow label="Currency" value={cur} />
                    {fx && <KvRow label="Exchange Rate" mono value={`1 ${cur} = IDR ${fmt2(fx)}`} />}
                    <KvRow
                      label="Accounting Period"
                      value={<><span>{periodLabel(period)}</span><span className={`bdx-pill ${periodClosed ? "hold" : "posted"}`}>{periodClosed ? "Closed" : "Open"}</span></>}
                    />
                  </div>
                  <div>
                    <RefRow label="Sales Order" value={inv.salesOrder} onClick={has(inv.salesOrder) ? () => openDoc("salesOrder") : undefined} />
                    <RefRow label="Delivery Order" value={inv.deliveryOrder} />
                    <RefRow label="Contract" value={inv.contract} />
                    <RefRow label="Faktur Pajak" value={inv.fakturPajak} onClick={has(inv.fakturPajak) ? () => openDoc("faktur") : undefined} />
                    {has(inv.custPO) && <RefRow label="Customer PO" value={inv.custPO} />}
                  </div>
                </div>
              </section>

              {/* Item Details */}
              <section className="bdx-card" data-fx="items">
                <h2 className="bdx-card-title">Item Details</h2>
                <div className="bdx-table-box">
                  <div className="bdx-table-scroll">
                    <table className="bdx-table bdx-items">
                      <thead>
                        <tr>
                          <th>Description</th>
                          <th className="r">Qty</th>
                          <th className="r">Unit Price ({cur})</th>
                          <th className="r">DPP ({cur})</th>
                          <th className="r">Discount ({cur})</th>
                          <th className="r">Tax ({cur})</th>
                          <th className="r">Subtotal ({cur})</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.length === 0 && (
                          <tr><td colSpan={7} className="ivd-empty">No line items.</td></tr>
                        )}
                        {rows.map((r, i) => (
                          <tr key={i}>
                            <td className="bdx-item-desc">
                              <div className="bdx-item-name" title={r.desc}>{r.desc}</div>
                              {(r.category || r.unit) && <div className="bdx-item-sub">{r.category || r.unit}</div>}
                            </td>
                            <td className="r">{r.qty.toLocaleString("id-ID")}</td>
                            <td className="r mono">{fmt2(r.price)}</td>
                            <td className="r mono">{fmt2(r.dpp)}</td>
                            <td className={`r mono${r.discount > 0 ? " bdx-minus" : ""}`}>{r.discount > 0 ? `-(${fmt2(r.discount)})` : "-"}</td>
                            <td className="r"><ItemTax row={r} /></td>
                            <td className="r mono">{fmt2(r.subtotal)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="bdx-totals">
                    <div className="bdx-tot">
                      <div className="bdx-tot-lbl">Subtotal (Tax Base / DPP)</div>
                      <div className="bdx-tot-val">{fmt2(grossSubtotal)}</div>
                    </div>
                    <div className="bdx-tot">
                      <div className="bdx-tot-lbl">Discount</div>
                      <div className={`bdx-tot-val${discountTotal > 0 ? " plus" : ""}`}>{discountTotal > 0 ? `− (${fmt2(discountTotal)})` : "-"}</div>
                    </div>
                    {inv.ppn > 0 && (
                      <div className="bdx-tot">
                        <div className="bdx-tot-lbl">PPN ({pct(ppnRateOf(inv))})</div>
                        <div className="bdx-tot-val minus">+ {fmt2(shown.ppn)}</div>
                      </div>
                    )}
                    <div className={`bdx-tot strong${totalFlagged ? " bd-field-yellow" : ""}`} data-fx="total">
                      <div className="bdx-tot-lbl">Total (Invoice)</div>
                      <div className="bdx-tot-val">{fmt2(shown.total)}{idr(shown.total)}</div>
                    </div>
                    {inv.pph23 > 0 && (
                      <div className="bdx-tot-group">
                        <div className="bdx-tot">
                          <div className="bdx-tot-lbl">PPh 23 ({pct(pph23RateOf(inv))})</div>
                          <div className="bdx-tot-val plus">− ({fmt2(shown.pph23)})</div>
                        </div>
                      </div>
                    )}
                    <div className={`bdx-tot strong net${inv.pph23 > 0 ? "" : " ivd-net-rule"}`}>
                      <div className="bdx-tot-lbl">Net Receivable ({cur})</div>
                      <div className="bdx-tot-val">{fmt2(net)}{idr(net)}</div>
                    </div>
                  </div>
                </div>
              </section>

              {/* Customer */}
              <section className={`bdx-card${customerFlagged ? " ivd-card-flag" : ""}`} data-fx="customer">
                <h2 className="bdx-card-title">Customer</h2>
                {customer ? (
                  <div className="bdx-kv-grid">
                    <div>
                      <KvRow label="Legal Name" value={customer.legalName || customer.name} />
                      <KvRow
                        label="Customer Version"
                        mono
                        value={<button type="button" className="bd-ref-link ivd-link" onClick={() => navigate(`/customers/${customer.id}`)}>v{customer.current_version || 1}</button>}
                      />
                      <KvRow label="NPWP/NIK" mono value={customer.npwp || "-"} />
                    </div>
                    <div>
                      <KvRow label="Payment Terms" value={termLabel(customer.top)} />
                      <KvRow label="PPh Default" value={pphDefault} />
                    </div>
                  </div>
                ) : (
                  <div className="ivd-empty">No customer on this invoice yet.</div>
                )}
              </section>

              {/* Company Bank Account */}
              <section className="bdx-card">
                <h2 className="bdx-card-title ivd-title-help">
                  Company Bank Account
                  <span className="ivd-help" title="The company account this customer pays into. Printed on the invoice.">?</span>
                </h2>
                <KvRow label="Bank" value={bank ? (bank.bank || bank.name) : "-"} />
                <KvRow label="Account Number" mono value={bank && last4(bank.number || bank.acc) ? `····${last4(bank.number || bank.acc)}` : "-"} />
                <KvRow label="Account Holder" value={bank ? (bank.holder || COMPANY.legalName) : "-"} />
              </section>

              {/* Tax & Payment */}
              <section className="bdx-card">
                <h2 className="bdx-card-title">Tax &amp; Payment</h2>
                <div className="bdx-kv-grid">
                  <div>
                    <KvRow label="Tax Reporting Period" value={periodLabel((inv.date || "").slice(0, 7))} />
                    <KvRow label="Tax Reporting Status" value={<span className={`bdx-pill ${inv.taxReported ? "posted" : "review"}`}>{inv.taxReported ? "Reported" : "Pending"}</span>} />
                  </div>
                  <div>
                    <KvRow label="Payment Status" value={<span className={`bdx-pill ${payPill[0]}`}>{payPill[1]}</span>} />
                    <KvRow label="Bank Reconciliation Status" value={reconciled ? "Reconciled" : "-"} />
                    <KvRow label="Payment Date & Time" value={payDate ? `${formatDateLong(payDate)}${payTime ? ` (${payTime})` : ""}` : "-"} />
                  </div>
                </div>
              </section>

              {/* Attachment */}
              <section className="bdx-card" data-fx="attachments">
                <h2 className="bdx-card-title">Attachment</h2>
                {attachGroups.map((g) => (
                  <div key={g.k} className="bdx-attach-group">
                    <div className="bdx-attach-lbl">{g.label}</div>
                    {g.files.map((a, i) => (
                      <button type="button" key={i} className="bdx-attach" onClick={() => openDoc(g.k)}>
                        <svg viewBox="0 0 16 16" aria-hidden><path d="M9.5 2H4.5A1.5 1.5 0 003 3.5v9A1.5 1.5 0 004.5 14h7a1.5 1.5 0 001.5-1.5V5.5z" /><path d="M9.5 2v3.5H13M6 8.5h4M6 11h4" /></svg>
                        <span className="bdx-attach-name">{a.name}</span>
                        {a.size ? <span className="bdx-attach-size">• {a.size >= 1e6 ? `${Math.round(a.size / 1e6)} MB` : `${Math.max(1, Math.round(a.size / 1e3))} KB`}</span> : null}
                      </button>
                    ))}
                  </div>
                ))}
              </section>

              {/* Note */}
              <section className="bdx-card">
                <h2 className="bdx-card-title">Note</h2>
                <div className="bdx-note">{inv.memo || "-"}</div>
              </section>
            </>
          )}

          {tab === "posting" && (
            <section className="bdx-card">
              <div className="bdx-card-head">
                <div>
                  <h2 className="bdx-card-title">{posted ? "Posted to General Ledger" : "Journal Entry Preview"}</h2>
                  <div className="bdx-card-sub">
                    {posted && inv.je_number
                      ? <><span className="bd-mono">{inv.je_number}</span>{inv.postingDate ? <> · posted {formatDateLong(inv.postingDate)}</> : null}</>
                      : "What this invoice writes to the ledger when it posts. PPh 23 is booked at posting."}
                    {fx && <> · amounts in IDR at 1 {cur} = IDR {fmt2(fx)}</>}
                  </div>
                </div>
                <div className="bdx-card-head-acts">
                  <span className={`bdx-pill ${je.balanced ? "posted" : "hold"} lg`}>{je.balanced ? "Balanced" : "Out of balance"}</span>
                  {posted && inv.je_number && <button type="button" className="bdx-btn outline sm" onClick={() => act("viewJe")}>View in GL</button>}
                </div>
              </div>
              <div className="bdx-table-box">
                <table className="bdx-table">
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th className="r">Debit (IDR)</th>
                      <th className="r">Credit (IDR)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {je.lines.map((l, i) => (
                      <tr key={i}>
                        <td>
                          <span className="mono">{l.account_code}</span>
                          <span className="bdx-je-dot" aria-hidden>•</span>
                          {l.account_name}
                          <div className="bdx-item-sub">{l.description}</div>
                        </td>
                        <td className="r mono">{l.side === "DR" ? fmt2(l.amount) : "-"}</td>
                        <td className="r mono">{l.side === "CR" ? fmt2(l.amount) : "-"}</td>
                      </tr>
                    ))}
                    <tr className="bdx-table-total">
                      <td>TOTAL</td>
                      <td className="r mono">{fmt2(je.totalDr)}</td>
                      <td className="r mono">{fmt2(je.totalCr)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {tab === "audit" && (
            <section className="bdx-card">
              <h2 className="bdx-card-title">Audit Trail</h2>
              {auditNewestFirst.length === 0 ? (
                <div className="ivd-empty">No activity recorded yet.</div>
              ) : (
                <ol className="bdx-audit">
                  {auditNewestFirst.map((a, i) => (
                    <li key={i} className="bdx-audit-item">
                      <div className="bdx-audit-action">{a.action}</div>
                      {a.note && <div className="bdx-audit-note"><span>Note:</span> {a.note}</div>}
                      <div className="bdx-audit-meta">by {a.by || "—"}<span aria-hidden> • </span>{formatDateLong(a.date)}{a.time ? ` (${a.time})` : ""}</div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </div>

        {previewOpen ? (
          <>
            <div className="ivd-resizer" role="separator" aria-orientation="vertical" aria-label="Resize document preview" onMouseDown={startResize}>
              <span aria-hidden />
            </div>
            <aside className="bdx-preview" style={previewW ? { flexBasis: previewW, maxWidth: "none" } : undefined}>
              <PreviewPanel
                docs={previewDocs}
                active={docView}
                setActive={setDocView}
                onClose={() => setPreviewOpen(false)}
                onDownload={(d) => showToast(`Preparing ${d?.name || "PDF"}…`)}
                render={(type) => (type === "invoice"
                  ? <InvoiceDoc inv={shown} customer={customer} bank={bank} rows={rows} cur={cur} />
                  : <SupportDoc kind={type} inv={shown} customer={customer} rows={rows} cur={cur} />)}
              />
            </aside>
          </>
        ) : (
          <button type="button" className="bdx-preview-open" onClick={() => setPreviewOpen(true)}>
            <svg viewBox="0 0 16 16" aria-hidden><path d="M9.5 2H4.5A1.5 1.5 0 003 3.5v9A1.5 1.5 0 004.5 14h7a1.5 1.5 0 001.5-1.5V5.5z" /><path d="M9.5 2v3.5H13" /></svg>
            Show document
          </button>
        )}
      </div>

      {/* ── Footer ───────────────────────────────────────────────────── */}
      <div className="bdx-bar">
        <div className="bdx-bar-left">
          <span>Created by {createdBy || "—"}</span>
          {barNote && <span className={`ivd-bar-note${ws === "ON_HOLD" ? " hold" : ""}`}>{barNote}</span>}
          {blockMsg && (
            <span className="bdx-bar-block">
              <svg viewBox="0 0 16 16" aria-hidden><path d="M8 2.5l6 10.5H2z" /><path d="M8 6.8v2.8M8 11.4v.1" /></svg>
              {blockMsg}
            </span>
          )}
        </div>
        <div className="bdx-bar-right">
          {actions.map((a) => (
            <button
              key={a.key}
              type="button"
              className={`bdx-btn ${a.primary ? "primary" : "outline"}${a.danger ? " danger" : ""}`}
              disabled={a.disabled}
              title={a.disabled ? blockMsg || undefined : undefined}
              onClick={() => !a.disabled && act(a.key)}
            >
              {a.icon}
              {a.label}
            </button>
          ))}
        </div>
      </div>

      {resolving && <ResolveModal flag={resolving} onClose={() => setResolving(null)} onResolve={resolveFlag} />}
      {reasonCfg && <ReasonModal cfg={reasonCfg} onClose={() => setReasonCfg(null)} onConfirm={confirmReason} />}
      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
