import { Fragment, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useVendors } from "../state/VendorsContext";
import { useItems } from "../state/ItemsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useBills } from "../state/BillsContext";
import { getActiveAccounts } from "../data/seed/coa";
import { COMPANY } from "../data/seed/company";
import AccountCombobox from "../components/AccountCombobox";
import PurchaseOrderDocument from "../components/PurchaseOrderDocument";
import { TODAY } from "../lib/clock";
import { formatDate } from "../lib/format";
import {
  PO_TAX_CHOICES, approvalContext, isoLocal, lineNet, linkedBills, nextPoNumber, poTotals, reapprovalReasons, requiredPoApprovals,
} from "../lib/purchaseOrders";
import "./modules.css";
import "./invoice-create.css";
import "./bill-detail.css";
import "./invoice-template.css";
import "./purchase-orders.css";

// New / edit purchase order (prototype, 8 Dec 2026). Same layout as New
// Invoice: the form on the left, the printable PO live on the right.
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
  const [lang, setLang] = useState("id");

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

  const vendorName = v?.name || "";
  const initials = (s) => s.split(/\s+/).filter((w) => !/^(PT|CV|UD|TBK)\.?$/i.test(w)).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "+";
  const previewStatus = isOpenEdit ? (reapproval.length ? "pending" : "open") : "draft";
  const previewPo = {
    ...draft, lines: filled, poNo, createdBy: editing?.createdBy || user.name,
    approvals: editing?.approvals || [], round: editing?.round || 0, approvedAt: editing?.approvedAt,
  };
  const statusLabel = isOpenEdit ? "Open · editing" : editing ? "Draft" : "New";
  const bad = (cond) => (showErrors && cond ? "pof-invalid" : "");

  return (
    <div className="bd-page bd-create pof-page">
      {/* ── Header (mirrors New Invoice) ───────────────────────────── */}
      <div className="bd-head">
        <button className="bd-back" onClick={leave}>← {editing ? editing.poNo : "Purchase orders"}</button>
        <div className="bd-head-main">
          <div className="drawer-av bill">{vendorName ? initials(vendorName) : "+"}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="bd-title">{vendorName || (editing ? `Edit ${editing.poNo}` : "New purchase order")}</div>
            <div className="bd-sub">
              <span>{statusLabel}</span>
              <span className="bd-sub-sep">·</span>
              <span className="bd-mono">{poNo}</span>
              <span className="bd-sub-sep">·</span>
              <span>Dated {formatDate(date)}</span>
            </div>
          </div>
          <div className="bd-head-total">
            <div className="bd-head-total-lbl">Total</div>
            <div className="bd-head-total-val">Rp {fmtRp(totals.total)}</div>
          </div>
        </div>
      </div>

      <div className="bd-main">
        {/* Form (left) */}
        <div className="bd-form">
          <div className="bd-form-body">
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

            <div className="itf-tplbar">
              <div className="itf-tplbar-main">
                <span className="itf-tplbar-lbl">Source</span>
                <span className="itf-tplbar-name">Raised directly</span>
                <span className="itf-tplbar-lbl">· not from a request</span>
              </div>
              <div className="itf-lang" role="radiogroup" aria-label="PDF language">
                <span className="itf-tplbar-lbl">PDF language</span>
                <div className="itf-seg">
                  {PDF_LANGS.map((l) => (
                    <button key={l.key} type="button" role="radio" aria-checked={lang === l.key} className={lang === l.key ? "active" : ""} onClick={() => setLang(l.key)}>{l.label}</button>
                  ))}
                </div>
              </div>
            </div>
            <div className="itf-hint">
              {isOpenEdit
                ? "Already approved — if the vendor has the PO, send them the updated copy after saving."
                : "The vendor gets this PO once it's approved — until then it prints as a draft."}
            </div>

            {/* ── PO details ───────────────────────────────────────── */}
            <div className="form-sec card">
              <div className="form-sec-title">PO details</div>
              <div className="itf-rows">
                <Row label="PO No.">
                  <div className="itf-static">
                    <span className="itf-mono">{poNo}</span>
                    {!editing && <span className="itf-static-note">Next in the PO/YYYY/MM series</span>}
                  </div>
                </Row>
                <Row label="PO date">
                  <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </Row>
                <Row label="Delivery date">
                  <input type="date" className={bad(deliveryDate < date)} value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} />
                </Row>
                <Row label="Payment terms">
                  <select value={terms} onChange={(e) => setTerms(e.target.value)}>
                    {TERMS.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </Row>
                <Row label="Memo (internal — not printed)">
                  <input type="text" placeholder="What this is for — e.g. Laptops for the new sales team" value={memo} onChange={(e) => setMemo(e.target.value)} />
                </Row>
              </div>
            </div>

            {/* ── Vendor & delivery ────────────────────────────────── */}
            <div className="form-sec card">
              <div className="form-sec-title">Vendor &amp; delivery</div>
              <div className="itf-rows">
                <Row label="Vendor">
                  <select className={bad(!vendor)} value={vendor} disabled={vendorLocked} title={vendorLocked ? "Locked — bills are already linked to this PO" : undefined} onChange={(e) => pickVendor(e.target.value)}>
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
                </Row>
                <Row label="Deliver to">
                  <select value={shipTo} onChange={(e) => setShipTo(e.target.value)}>
                    <option value="company">{COMPANY.legalName} — {COMPANY.address}</option>
                    <option value="other">Another address…</option>
                  </select>
                  {shipTo === "other" && (
                    <input type="text" style={{ marginTop: 6 }} placeholder="Gudang, site or branch address" value={shipToOther} onChange={(e) => setShipToOther(e.target.value)} />
                  )}
                </Row>
              </div>
            </div>

            {/* ── Line items ───────────────────────────────────────── */}
            <div className="form-sec card">
              <div className="form-sec-title">Line items</div>
              <div className="items-wrap pof-items">
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: 40 }}>No.</th>
                      <th>Description</th>
                      <th className="r" style={{ width: 128 }}>Amount</th>
                      <th style={{ width: 32 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l, i) => (
                      <Fragment key={l.id}>
                        <tr className="pof-tr-main">
                          <td><span className="itf-lineno">{String(i + 1).padStart(2, "0")}</span></td>
                          <td><input type="text" className={bad(!l.desc)} placeholder="What's being bought" value={l.desc} onChange={(e) => patchLine(l.id, { desc: e.target.value })} /></td>
                          <td><input type="text" readOnly tabIndex={-1} value={fmtRp(lineNet(l))} style={{ textAlign: "right", fontWeight: 700, fontFamily: "var(--font-mono)" }} /></td>
                          <td>
                            <button type="button" className="btn-del-row" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.id !== l.id))}><XSvg /></button>
                          </td>
                        </tr>
                        <tr className="pof-tr-mid">
                          <td />
                          <td colSpan={3}>
                            <div className="pof-qty-grid">
                              <label className="pof-mini">
                                <span>Qty</span>
                                <input type="text" inputMode="decimal" style={{ textAlign: "right" }} value={l.qty} onChange={(e) => patchLine(l.id, { qty: e.target.value.replace(/[^\d.]/g, "") })} />
                              </label>
                              <label className="pof-mini">
                                <span>Unit</span>
                                <input type="text" placeholder="pcs" value={l.unit} onChange={(e) => patchLine(l.id, { unit: e.target.value })} />
                              </label>
                              <label className="pof-mini">
                                <span>Unit price</span>
                                <input type="text" inputMode="numeric" className={bad(!(l.price > 0))} style={{ textAlign: "right", fontFamily: "var(--font-mono)" }} value={l.price ? Number(l.price).toLocaleString("id-ID") : ""} placeholder="0" onChange={(e) => patchLine(l.id, { price: digits(e.target.value) })} />
                              </label>
                              <label className="pof-mini">
                                <span>Disc %</span>
                                <input type="text" inputMode="decimal" style={{ textAlign: "right" }} value={l.discount || ""} placeholder="0" onChange={(e) => patchLine(l.id, { discount: Math.min(100, Number(e.target.value.replace(/[^\d.]/g, "")) || 0) })} />
                              </label>
                              <label className="pof-mini">
                                <span>Tax</span>
                                <select value={l.taxKey} onChange={(e) => patchLine(l.id, { taxKey: e.target.value })} title={PO_TAX_CHOICES.find((t) => t.key === l.taxKey)?.label}>
                                  {PO_TAX_CHOICES.map((t) => <option key={t.key} value={t.key}>{t.key === "ppn12dnl" ? "PPN 12% × 11/12" : t.label}</option>)}
                                </select>
                              </label>
                            </div>
                          </td>
                        </tr>
                        <tr className="pof-tr-sub">
                          <td />
                          <td colSpan={3}>
                            <div className="pof-line-book">
                              <span className="pof-kind" role="group" aria-label="Line type">
                                <button type="button" className={l.kind === "account" ? "on" : ""} onClick={() => patchLine(l.id, { kind: "account", itemId: "" })}>Service · account</button>
                                <button type="button" className={l.kind === "item" ? "on" : ""} onClick={() => patchLine(l.id, { kind: "item", account: "" })}>Item</button>
                              </span>
                              {l.kind === "account" ? (
                                <div className="pof-book-field">
                                  <AccountCombobox value={l.account} onChange={(code) => patchLine(l.id, { account: code || "" })} accounts={ACCOUNTS} placeholder="Expense or asset account…" invalid={showErrors && !l.account} />
                                </div>
                              ) : (
                                <select className={`pof-book-field ${bad(!l.itemId)}`} value={l.itemId} onChange={(e) => pickItem(l.id, e.target.value)}>
                                  <option value="">Choose an item…</option>
                                  {activeItems.map((it) => <option key={it.id} value={it.id}>{it.sku} · {it.name}</option>)}
                                </select>
                              )}
                            </div>
                          </td>
                        </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              <button type="button" className="btn-add-row" onClick={() => setLines((ls) => [...ls, blankLine()])}><PlusSvg /> Add row</button>
              <div className="itf-hint pof-hint-tight">A service books to an account; an item takes its price and unit from the catalogue.</div>
            </div>

            {/* ── Totals ───────────────────────────────────────────── */}
            <div className="form-sec card">
              <div className="form-sec-title">Totals</div>
              <div className="itf-rows">
                <Row label="Subtotal (DPP)"><div className="itf-static itf-mono">Rp {fmtRp(totals.dpp)}</div></Row>
                {totals.hasOtherBase && (
                  <Row label="DPP nilai lain (11/12)">
                    <div className="itf-static"><span className="itf-mono">Rp {fmtRp(totals.otherBase)}</span><span className="itf-static-note">PPN base · not added</span></div>
                  </Row>
                )}
                <Row label="PPN"><div className="itf-static itf-mono">Rp {fmtRp(totals.ppn)}</div></Row>
                <Row label="Total"><div className="itf-static itf-mono itf-strong">Rp {fmtRp(totals.total)}</div></Row>
              </div>
            </div>

            {/* ── Note to vendor ───────────────────────────────────── */}
            <div className="form-sec card">
              <div className="form-sec-title">Note to vendor</div>
              <div className="itf-rows">
                <Row label="Printed on the PO">
                  <textarea rows={3} placeholder="e.g. Kirim ke gudang Cikarang. Mohon sertakan surat jalan." value={noteToVendor} onChange={(e) => setNoteToVendor(e.target.value)} />
                </Row>
              </div>
            </div>

            {/* ── Attachments ──────────────────────────────────────── */}
            <div className="form-sec card">
              <div className="form-sec-title">Attachments</div>
              {attachments.length > 0 && (
                <div className="attach-list">
                  {attachments.map((a, i) => (
                    <div key={`${a.name}-${i}`} className="attach-item">
                      <div className="attach-icon"><svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /></svg></div>
                      <div style={{ flex: 1 }}>
                        <div className="attach-name">{a.url ? <a href={a.url} target="_blank" rel="noreferrer">{a.name}</a> : a.name}</div>
                        <div className="attach-size">{Math.max(1, Math.round((a.size || 0) / 1024))} KB</div>
                      </div>
                      <button type="button" className="attach-rm" aria-label={`Remove ${a.name}`} onClick={() => setAttachments((xs) => xs.filter((_, j) => j !== i))}><XSvg /></button>
                    </div>
                  ))}
                </div>
              )}
              <label className="btn-add-attach">
                <PlusSvg /> Add attachment
                <input type="file" multiple hidden onChange={(e) => {
                  const files = Array.from(e.target.files || []).map((f) => ({ name: f.name, size: f.size, url: URL.createObjectURL(f) }));
                  setAttachments((xs) => [...xs, ...files]);
                  e.target.value = "";
                }} />
              </label>
              <div className="itf-hint pof-hint-tight" style={{ marginTop: 8 }}>The vendor's quote (penawaran) — the approver sees it.</div>
            </div>

            {/* ── Approval preview ─────────────────────────────────── */}
            <div className="form-sec card">
              <div className="form-sec-title">Approval</div>
              <div className="pof-approval">
                {req.count === 0
                  ? <><strong>No approval needed</strong> — no approval workflow is set up for POs, so it's approved when you submit.</>
                  : <><strong>Needs {req.count} approval{req.count === 1 ? "" : "s"}</strong>{req.count > 1 ? (req.order === "in" ? ", one after another" : ", in any order") : ""} — set in <Link to="/approval/purchase_order">Approval Workflow</Link>. Whoever raised the PO never approves it.</>}
                <ul>
                  {req.reasons.map((r) => <li key={r.key}>{r.text}</li>)}
                </ul>
              </div>
            </div>
            <div style={{ height: 20 }} />
          </div>
        </div>

        {/* PO preview (right) */}
        <div className="bd-source">
          <div className="ap-doc-host">
            <div className="ap-prev-bar">
              <div className="ap-prev-lbl">
                <svg viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2" /><line x1="8" y1="21" x2="16" y2="21" /></svg>
                Purchase order preview (A4)
              </div>
              <button className="a4-download-btn" disabled title="Download the PDF from the PO once it's approved">
                <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                Download PDF
              </button>
            </div>
            <PurchaseOrderDocument po={previewPo} vendor={v} status={previewStatus} lang={lang} />
          </div>
        </div>
      </div>

      {/* ── Action bar ─────────────────────────────────────────────── */}
      <div className="bd-actionbar">
        <div className="bd-actionbar-note">
          {blocks[0] && (showErrors || filled.length > 0)
            ? blocks[0]
            : canSubmit
              ? (isOpenEdit
                ? (reapproval.length ? "Saving sends it back for approval" : "Changes apply straight away")
                : req.count === 0 ? "No approval workflow — approved when you submit" : `Needs ${req.count} approval${req.count === 1 ? "" : "s"} after you submit`)
              : "Pick a vendor and add at least one line to continue"}
        </div>
        <div className="bd-actionbar-buttons">
          <button className="drawer-btn ghost" onClick={leave}>Cancel</button>
          {isOpenEdit ? (
            <button className="drawer-btn primary" disabled={!canSubmit} title={blocks[0] || ""} onClick={() => save("open")}>
              {reapproval.length ? "Save & send for approval" : "Save changes"}
            </button>
          ) : (
            <>
              <button className="drawer-btn ghost" disabled={!canSaveDraft} title={canSaveDraft ? "Save without sending for approval" : "Pick a vendor first"} onClick={() => save("draft")}>Save draft</button>
              <button className="drawer-btn primary" disabled={!canSubmit} title={blocks[0] || ""} onClick={() => save("submit")}>
                {req.count === 0 ? "Submit — approved on submit" : "Submit for approval"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const PDF_LANGS = [{ key: "id", label: "Bahasa" }, { key: "en", label: "English" }];

// A labelled form row, as on New Invoice (label above the control).
function Row({ label, children }) {
  return (
    <div className="itf-row"><div className="itf-row-body form-fld"><label>{label}</label>{children}</div></div>
  );
}

const XSvg = () => <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>;
const PlusSvg = () => <svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>;
