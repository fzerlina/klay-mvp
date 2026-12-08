import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useVendors } from "../state/VendorsContext";
import { useItems } from "../state/ItemsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useBills } from "../state/BillsContext";
import { getActiveAccounts } from "../data/seed/coa";
import { COMPANY } from "../data/seed/company";
import AccountCombobox from "../components/AccountCombobox";
import { TODAY } from "../lib/clock";
import { formatDate } from "../lib/format";
import {
  PO_TAX_CHOICES, approvalContext, isoLocal, lineNet, linkedBills, nextPoNumber, poTotals, reapprovalReasons, requiredPoApprovals,
} from "../lib/purchaseOrders";
import "./modules.css";
import "./invoices-ledger.css";
import "./journal-entry-form.css";
import "./purchase-orders.css";

// New / edit purchase order (prototype, 8 Dec 2026).
//
// A PO is raised directly — the "From an approved request" route arrives with
// Purchase Requests. Lines are a SERVICE (an account) or a catalogue ITEM.
// The approval card shows, before submitting, how many approvals the PO will
// need and why — the same derivation the approver will read.
//
// Editing an OPEN (approved) PO applies directly unless the edit commits more
// money (higher total, other vendor, new lines); the card says which before
// saving.

const ACCOUNTS = getActiveAccounts().slice().sort((a, b) => a.code.localeCompare(b.code));
const TERMS = ["COD", "NET 7", "NET 14", "NET 15", "NET 30", "NET 45", "NET 60"];
const fmtRp = (n) => Math.round(n || 0).toLocaleString("id-ID");
const digits = (s) => Number(String(s).replace(/[^\d]/g, "")) || 0;
const iso = isoLocal;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

let lineSeq = 100;
const blankLine = () => ({ id: `n${++lineSeq}`, kind: "account", account: "", itemId: "", desc: "", qty: 1, unit: "", price: 0, discount: 0, taxKey: "ppn12dnl" });

export default function PurchaseOrderFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { pos, poById, createPo, savePo, policy } = usePurchaseOrders();
  const { vendors, vendorById } = useVendors();
  const { items } = useItems();
  const { user } = useCurrentUser();
  const editing = id ? poById(id) : null;
  const isOpenEdit = editing?.status === "open";
  const { bills } = useBills();
  // Ramp's rule: once a bill is linked the vendor can't change.
  const vendorLocked = isOpenEdit && linkedBills(editing, bills).length > 0;

  const [vendor, setVendor] = useState(editing?.vendor || "");
  const [date, setDate] = useState(editing?.date || iso(TODAY));
  const [deliveryDate, setDeliveryDate] = useState(editing?.deliveryDate || iso(addDays(TODAY, 14)));
  const [terms, setTerms] = useState(editing?.terms || "NET 30");
  const [shipTo, setShipTo] = useState(editing?.shipTo || "company");
  const [shipToOther, setShipToOther] = useState(editing?.shipToOther || "");
  const [memo, setMemo] = useState(editing?.memo || "");
  const [noteToVendor, setNoteToVendor] = useState(editing?.noteToVendor || "");
  const [lines, setLines] = useState(() => (editing?.lines?.length
    ? editing.lines.map((l) => ({ kind: l.itemId ? "item" : "account", itemId: "", ...l }))
    : [blankLine()]));
  const [attachments, setAttachments] = useState(editing?.attachments || []);
  const [showErrors, setShowErrors] = useState(false);

  const activeVendors = useMemo(() => vendors.filter((v) => v.status === "active").sort((a, b) => a.name.localeCompare(b.name)), [vendors]);
  const activeItems = useMemo(() => items.filter((i) => i.status === "active"), [items]);
  const v = vendorById(vendor);
  const poNo = editing?.poNo || nextPoNumber(pos, date);

  const draft = { vendor, date, deliveryDate, terms, shipTo, shipToOther, memo, noteToVendor, lines, attachments };
  const totals = poTotals(draft);
  // Editing an approved PO: it was approved before, at its current vendor.
  const history = editing?.approvedAt ? { approvedAt: editing.approvedAt, previous: { vendor: editing.vendor } } : {};
  const ctx = approvalContext({ ...draft, id: editing?.id, ...history }, pos, v);
  const req = requiredPoApprovals(totals.total, ctx, policy);
  const reapproval = isOpenEdit ? reapprovalReasons(editing, { ...editing, ...draft }) : [];

  const patchLine = (lid, p) => setLines((ls) => ls.map((l) => (l.id === lid ? { ...l, ...p } : l)));
  const pickItem = (lid, itemId) => {
    const it = activeItems.find((i) => i.id === itemId);
    patchLine(lid, { itemId, desc: it?.name || "", unit: it?.primary_unit || "", price: it?.purchase_price || 0, account: "" });
  };
  const pickVendor = (vid) => {
    setVendor(vid);
    const nv = vendorById(vid);
    if (nv?.payment_terms && TERMS.includes(nv.payment_terms)) setTerms(nv.payment_terms);
  };

  // What still stops a save / submit — the first one shows in the bar.
  const filled = lines.filter((l) => l.desc || l.price || l.account || l.itemId);
  const blocks = [];
  if (!vendor) blocks.push("Pick a vendor");
  if (!filled.length) blocks.push("Add at least one line");
  filled.forEach((l, i) => {
    if (l.kind === "account" && !l.account) blocks.push(`Line ${i + 1}: pick an account`);
    if (l.kind === "item" && !l.itemId) blocks.push(`Line ${i + 1}: pick an item`);
    if (!(Number(l.qty) > 0)) blocks.push(`Line ${i + 1}: quantity must be more than 0`);
    if (!(Number(l.price) > 0)) blocks.push(`Line ${i + 1}: enter a unit price`);
  });
  if (deliveryDate && deliveryDate < date) blocks.push("Delivery date is before the PO date");
  const canSubmit = blocks.length === 0;
  const canSaveDraft = !!vendor;

  function payload() {
    return { ...draft, lines: filled.map(({ kind, ...l }) => (kind === "item" ? { ...l, account: "" } : { ...l, itemId: "" })) };
  }
  function save(mode) {
    if (mode !== "draft" && !canSubmit) { setShowErrors(true); return; }
    const by = user.name;
    if (editing) {
      const ctxNow = approvalContext({ ...editing, ...payload(), ...history }, pos, v);
      savePo(editing.id, payload(), { by, submit: mode === "submit", ctx: ctxNow });
      navigate(`/purchase-orders/${editing.id}`, { state: { toast: isOpenEdit ? (reapproval.length ? "Sent back for approval" : "Changes saved") : mode === "submit" ? "Submitted" : "Draft saved" } });
      return;
    }
    const created = createPo(payload(), { by, submit: mode === "submit", ctx });
    navigate(`/purchase-orders/${created.id}`, { state: { toast: mode === "submit" ? (created.status === "open" ? "Approved on submit" : "Submitted for approval") : "Draft saved" } });
  }
  const leave = () => navigate(editing ? `/purchase-orders/${editing.id}` : "/purchase-orders");

  return (
    <div className="lg-page jef-page">
      <div className="lg-scroll-container jef">
        <div className="jef-head">
          <button type="button" className="jef-back" onClick={leave}>← {editing ? editing.poNo : "Purchase orders"}</button>
          <div className="jef-head-main">
            <div>
              <h1 className="jef-title">{editing ? `Edit ${editing.poNo}` : "New purchase order"}</h1>
              <div className="jef-sub">
                <span className="jef-mono">{poNo}</span>
                <span className={`badge badge-${isOpenEdit ? "approved" : "draft"}`}>{isOpenEdit ? "Open" : "Draft"}</span>
                <span>Raised directly · not from a request</span>
              </div>
            </div>
            <div className="jef-head-totals">
              <div><span>DPP</span><strong>Rp {fmtRp(totals.dpp)}</strong></div>
              <div><span>Total</span><strong>Rp {fmtRp(totals.total)}</strong></div>
            </div>
          </div>
        </div>

        {editing?.rejection && editing.status === "draft" && (
          <div className="pod-callout danger">
            <strong>Rejected by {editing.rejection.by} on {formatDate(editing.rejection.at)}.</strong>
            <span className="pod-callout-note">“{editing.rejection.note}”</span>
          </div>
        )}
        {isOpenEdit && (
          <div className={`pof-reapproval${reapproval.length ? "" : " ok"}`}>
            {reapproval.length
              ? <><strong>Saving sends this PO back for approval:</strong> {reapproval.join(" · ")}. It stays usable for bills already linked; new bills wait until it's approved again.</>
              : <>This PO is approved. Edits that don't commit more money — notes, dates, a lower total — apply straight away and are logged. A higher total, another vendor or new lines send it back for approval.</>}
          </div>
        )}

        {/* ── Details ─────────────────────────────────────────────────── */}
        <section className="jef-card">
          <div className="jef-card-title">Details</div>
          <div className="pof-grid">
            <label className="jef-field">
              <span className="jef-lbl">Vendor <em>required</em></span>
              <select className={`jef-input${showErrors && !vendor ? " invalid" : ""}`} value={vendor} disabled={vendorLocked} title={vendorLocked ? "Locked — bills are already linked to this PO" : undefined} onChange={(e) => pickVendor(e.target.value)}>
                <option value="">Choose a vendor…</option>
                {activeVendors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              {v && (
                <span className="pof-vendor-meta">
                  {v.code} · {v.pkp === "PKP" ? "PKP" : "Non-PKP"}{v.tax_id ? ` · NPWP ${v.tax_id}` : ""}
                  {String(v.pph || "").startsWith("pph23") ? " · PPh 23 is withheld on the bill, not on the PO" : ""}
                  {v.approval === "pending_approval" ? " · vendor not yet approved" : ""}
                </span>
              )}
            </label>
            <label className="jef-field">
              <span className="jef-lbl">PO date</span>
              <input type="date" className="jef-input" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="jef-field">
              <span className="jef-lbl">Delivery date</span>
              <input type="date" className={`jef-input${showErrors && deliveryDate < date ? " invalid" : ""}`} value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} />
            </label>
            <label className="jef-field">
              <span className="jef-lbl">Payment terms</span>
              <select className="jef-input" value={terms} onChange={(e) => setTerms(e.target.value)}>
                {TERMS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>
          <div className="pof-grid2">
            <label className="jef-field">
              <span className="jef-lbl">Deliver to</span>
              <select className="jef-input" value={shipTo} onChange={(e) => setShipTo(e.target.value)}>
                <option value="company">{COMPANY.legalName} — {COMPANY.address}</option>
                <option value="other">Another address…</option>
              </select>
              {shipTo === "other" && (
                <input className="jef-input" style={{ marginTop: 6 }} placeholder="Gudang, site or branch address" value={shipToOther} onChange={(e) => setShipToOther(e.target.value)} />
              )}
            </label>
            <label className="jef-field">
              <span className="jef-lbl">Memo <em>internal</em></span>
              <input className="jef-input" placeholder="What this is for — e.g. Laptops for the new sales team" value={memo} onChange={(e) => setMemo(e.target.value)} />
            </label>
          </div>
        </section>

        {/* ── Lines ───────────────────────────────────────────────────── */}
        <section className="jef-card jef-card-lines">
          <div className="jef-card-head">
            <div className="jef-card-title">Lines</div>
            <span className="jef-hint">A service books to an account; an item takes its price and unit from the catalogue.</span>
          </div>
          <div className="pof-row pof-row-head">
            <span>#</span><span>Description</span><span className="num">Qty</span><span>Unit</span><span className="num">Unit price</span><span className="num">Disc %</span><span>Tax</span><span className="num">Amount</span><span />
          </div>
          {lines.map((l, i) => (
            <div key={l.id} className="pof-line">
              <div className="pof-row">
                <span className="jef-idx">{i + 1}</span>
                <input className={`jef-input${showErrors && !l.desc ? " invalid" : ""}`} placeholder="What's being bought" value={l.desc} onChange={(e) => patchLine(l.id, { desc: e.target.value })} />
                <input className="jef-input num" inputMode="decimal" value={l.qty} onChange={(e) => patchLine(l.id, { qty: e.target.value.replace(/[^\d.]/g, "") })} />
                <input className="jef-input" placeholder="pcs" value={l.unit} onChange={(e) => patchLine(l.id, { unit: e.target.value })} />
                <input className={`jef-input num${showErrors && !(l.price > 0) ? " invalid" : ""}`} inputMode="numeric" value={l.price ? Number(l.price).toLocaleString("id-ID") : ""} placeholder="0" onChange={(e) => patchLine(l.id, { price: digits(e.target.value) })} />
                <input className="jef-input num" inputMode="decimal" value={l.discount || ""} placeholder="0" onChange={(e) => patchLine(l.id, { discount: Math.min(100, Number(e.target.value.replace(/[^\d.]/g, "")) || 0) })} />
                <select className="jef-input" value={l.taxKey} onChange={(e) => patchLine(l.id, { taxKey: e.target.value })} title={PO_TAX_CHOICES.find((t) => t.key === l.taxKey)?.label}>
                  {PO_TAX_CHOICES.map((t) => <option key={t.key} value={t.key}>{t.key === "ppn12dnl" ? "PPN 12% × 11/12" : t.label}</option>)}
                </select>
                <span className="pof-amount">{fmtRp(lineNet(l))}</span>
                <button type="button" className="jef-del" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.id !== l.id))}>×</button>
              </div>
              <div className="pof-line-sub">
                <span />
                <div>
                  <span className="pof-kind" role="group" aria-label="Line type">
                    <button type="button" className={l.kind === "account" ? "on" : ""} onClick={() => patchLine(l.id, { kind: "account", itemId: "" })}>Service · account</button>
                    <button type="button" className={l.kind === "item" ? "on" : ""} onClick={() => patchLine(l.id, { kind: "item", account: "" })}>Item</button>
                  </span>
                  {l.kind === "account" ? (
                    <div style={{ minWidth: 300 }}>
                      <AccountCombobox value={l.account} onChange={(code) => patchLine(l.id, { account: code || "" })} accounts={ACCOUNTS} placeholder="Expense or asset account…" invalid={showErrors && !l.account} />
                    </div>
                  ) : (
                    <select className="pof-sel" value={l.itemId} onChange={(e) => pickItem(l.id, e.target.value)}>
                      <option value="">Choose an item…</option>
                      {activeItems.map((it) => <option key={it.id} value={it.id}>{it.sku} · {it.name}</option>)}
                    </select>
                  )}
                </div>
              </div>
            </div>
          ))}
          <button type="button" className="jef-add" onClick={() => setLines((ls) => [...ls, blankLine()])}>+ Add line</button>

          <div className="pof-totals">
            <div><span>Subtotal (DPP)</span><strong>{fmtRp(totals.dpp)}</strong></div>
            {totals.hasOtherBase && <div className="muted"><span>DPP nilai lain (11/12) — not added</span><span>{fmtRp(totals.otherBase)}</span></div>}
            <div><span>PPN</span><strong>{fmtRp(totals.ppn)}</strong></div>
            <div className="grand"><span>Total</span><strong>Rp {fmtRp(totals.total)}</strong></div>
          </div>
        </section>

        {/* ── Approval preview ────────────────────────────────────────── */}
        <section className="jef-card">
          <div className="jef-card-title">Approval</div>
          <div className="pof-approval">
            {req.count === 0
              ? <><strong>No approval needed</strong> — below the approval band, so it's approved when you submit.</>
              : <><strong>Needs {req.count} approval{req.count === 1 ? "" : "s"}</strong> from someone who can approve POs — never the person who raised it.</>}
            <ul>
              {req.reasons.map((r) => <li key={r.key}>{r.text}</li>)}
              {req.capped && <li>{req.uncapped} would be required — capped at 2.</li>}
            </ul>
          </div>
        </section>

        {/* ── For the vendor + attachments ───────────────────────────── */}
        <section className="jef-card">
          <div className="jef-card-title">For the vendor</div>
          <label className="jef-field">
            <span className="jef-lbl">Note to vendor <em>printed on the PO</em></span>
            <textarea className="jef-input" style={{ height: 64 }} placeholder="e.g. Kirim ke gudang Cikarang. Mohon sertakan surat jalan." value={noteToVendor} onChange={(e) => setNoteToVendor(e.target.value)} />
          </label>
          <div style={{ marginTop: 12 }}>
            <div className="jef-lbl">Attachments <span className="jef-hint">— the vendor's quote (penawaran)</span></div>
            {attachments.map((a, i) => (
              <div key={`${a.name}-${i}`} className="jef-attach">
                <a href={a.url || undefined} target="_blank" rel="noreferrer">{a.name}</a>
                <span>{Math.max(1, Math.round((a.size || 0) / 1024))} KB</span>
                <button type="button" className="jef-del" aria-label={`Remove ${a.name}`} onClick={() => setAttachments((xs) => xs.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <label className="jef-attach-add">
              + Attach file
              <input type="file" multiple onChange={(e) => {
                const files = Array.from(e.target.files || []).map((f) => ({ name: f.name, size: f.size, url: URL.createObjectURL(f) }));
                setAttachments((xs) => [...xs, ...files]);
                e.target.value = "";
              }} />
            </label>
          </div>
        </section>
        <div style={{ height: 24 }} />
      </div>

      <div className="jef-bar">
        <div className="jef-bar-totals">
          <span>Total <strong>Rp {fmtRp(totals.total)}</strong></span>
          {(showErrors || filled.length > 0) && blocks[0] && <span className="jef-bar-why">{blocks[0]}</span>}
        </div>
        <div className="jef-bar-actions">
          <button type="button" className="jef-btn" onClick={leave}>Cancel</button>
          {isOpenEdit ? (
            <button type="button" className="jef-btn primary" disabled={!canSubmit} title={blocks[0] || ""} onClick={() => save("open")}>
              {reapproval.length ? "Save & send for approval" : "Save changes"}
            </button>
          ) : (
            <>
              <button type="button" className="jef-btn" disabled={!canSaveDraft} title={canSaveDraft ? "Save without sending for approval" : "Pick a vendor first"} onClick={() => save("draft")}>Save draft</button>
              <button type="button" className="jef-btn primary" disabled={!canSubmit} title={blocks[0] || ""} onClick={() => save("submit")}>
                {req.count === 0 ? "Submit — approved on submit" : "Submit for approval"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
