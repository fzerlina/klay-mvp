import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useBills } from "../state/BillsContext";
import { useVendors } from "../state/VendorsContext";
import { useItems } from "../state/ItemsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { COA_BY_CODE } from "../data/seed/coa";
import PurchaseOrderDocument from "../components/PurchaseOrderDocument";
import { formatDate } from "../lib/format";
import {
  BILLING_LABEL, PO_STATUS_BADGE, PO_STATUS_LABEL, PO_TAX_BY_KEY, approvalContext, canSignPo, closedReason, poApproversLeft,
  effectiveStatus, lineNet, poBilling, poTotals,
} from "../lib/purchaseOrders";
import "./modules.css";
import "./invoices-ledger.css";
import "./journal-entry-detail.css";
import "./purchase-orders.css";

// One purchase order (prototype, 8 Dec 2026). Lines or the printable PO on
// the left; the record — billing, approval, details, audit — on the right.
// Actions depend on the record status and who is looking:
//   draft    → Edit · Submit · Cancel           (purchasing.transact)
//   pending  → Approve · Reject                 (purchasing.approve, not the person who raised it)
//   open     → Edit · Record a bill · Close · Cancel (cancel only if nothing is billed)
//   closed   → Reopen (a manual close only — a fully billed PO has nothing to reopen for)

const fmtRp = (n) => Math.round(n || 0).toLocaleString("id-ID");

function ReasonDialog({ dlg, onClose }) {
  const [text, setText] = useState("");
  if (!dlg) return null;
  return (
    <div className="pod-dialog-back" onClick={onClose}>
      <div className="pod-dialog" role="dialog" aria-modal="true" aria-labelledby="pod-dlg-title" onClick={(e) => e.stopPropagation()}>
        <h3 id="pod-dlg-title">{dlg.title}</h3>
        <p>{dlg.body}</p>
        <textarea rows={3} autoFocus placeholder={dlg.placeholder} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="pod-dialog-actions">
          <button type="button" className="drawer-btn ghost" onClick={onClose}>Back</button>
          <button type="button" className={`drawer-btn ${dlg.danger ? "ghost danger-text" : "primary"}`} disabled={!text.trim()} onClick={() => { dlg.onConfirm(text.trim()); onClose(); }}>
            {dlg.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PurchaseOrderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { state: navState } = useLocation();
  const { pos, poById, submitPo, approvePo, rejectPo, closePo, reopenPo, cancelPo } = usePurchaseOrders();
  const { bills } = useBills();
  const { vendorById } = useVendors();
  const { itemById } = useItems();
  const { user, hasCapability } = useCurrentUser();
  const [view, setView] = useState("lines");
  const [lang, setLang] = useState("id");
  const [dlg, setDlg] = useState(null);
  const [toast, setToast] = useState(navState?.toast || "");

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(""), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const po = poById(id);
  const billing = useMemo(() => (po ? poBilling(po, bills) : null), [po, bills]);
  if (!po) {
    return (
      <div className="lg-page"><div className="lg-scroll-container jed">
        <button type="button" className="jed-back" onClick={() => navigate("/purchase-orders")}>← Purchase orders</button>
        <div className="lg-empty">That purchase order doesn't exist.</div>
      </div></div>
    );
  }

  const vendor = vendorById(po.vendor);
  const status = effectiveStatus(po, billing);
  const totals = poTotals(po);
  const signed = (po.approvals || []).filter((a) => a.round === po.round);
  const canTransact = hasCapability("purchasing.transact");
  const mySign = canSignPo(po, user, hasCapability);
  const left = poApproversLeft(po);
  const isCreator = po.createdBy === user.name;
  const by = user.name;
  const say = (m) => setToast(m);

  // ── Actions ──────────────────────────────────────────────────────────────
  const actions = [];
  if (status === "draft" && canTransact) {
    actions.push({ k: "cancel", label: "Cancel PO", kind: "danger", run: () => setDlg({ title: `Cancel ${po.poNo}?`, body: "Nothing has been billed against it. It stays on record as Cancelled.", placeholder: "Why it's no longer needed", confirm: "Cancel PO", danger: true, onConfirm: (r) => { cancelPo(po.id, by, r); say("Cancelled"); } }) });
    actions.push({ k: "edit", label: "Edit", kind: "ghost", run: () => navigate(`/purchase-orders/${po.id}/edit`) });
    actions.push({ k: "submit", label: "Submit for approval", kind: "primary", run: () => { submitPo(po.id, by, approvalContext(po, pos, vendor)); say("Submitted"); } });
  }
  if (status === "pending" && mySign) {
    actions.push({ k: "reject", label: "Reject", kind: "danger", run: () => setDlg({ title: `Reject ${po.poNo}?`, body: `It goes back to ${po.createdBy} as a draft with your note. They can change it and submit again.`, placeholder: "What needs to change — e.g. get a second quote", confirm: "Reject", danger: true, onConfirm: (r) => { rejectPo(po.id, by, r); say("Rejected — back to draft"); } }) });
    actions.push({ k: "approve", label: signed.length + 1 >= po.required ? "Approve" : `Approve (${signed.length + 1} of ${po.required})`, kind: "primary", run: () => { approvePo(po.id, by); say("Approved"); } });
  }
  if (status === "open") {
    if (canTransact && billing.billed === 0 && billing.awaiting === 0) {
      actions.push({ k: "cancel", label: "Cancel PO", kind: "danger", run: () => setDlg({ title: `Cancel ${po.poNo}?`, body: "Nothing has been billed against it, so it can be cancelled. Tell the vendor the order is off.", placeholder: "Why it's cancelled", confirm: "Cancel PO", danger: true, onConfirm: (r) => { cancelPo(po.id, by, r); say("Cancelled"); } }) });
    }
    if (canTransact && billing.billed > 0) {
      actions.push({ k: "close", label: "Close", kind: "ghost", run: () => setDlg({ title: `Close ${po.poNo}?`, body: `Rp ${fmtRp(billing.remaining)} is still unbilled. Closing says the rest won't be ordered — no more bills can be linked. You can reopen it.`, placeholder: "e.g. Vendor can only supply 9 of the 12 lots", confirm: "Close PO", onConfirm: (r) => { closePo(po.id, by, r); say("Closed"); } }) });
    }
    if (canTransact) actions.push({ k: "edit", label: "Edit", kind: "ghost", run: () => navigate(`/purchase-orders/${po.id}/edit`) });
    if (hasCapability("ap.transact")) actions.push({ k: "bill", label: "Record a bill", kind: "primary", run: () => navigate(`/bills/new?po=${encodeURIComponent(po.poNo)}`) });
  }
  if (status === "closed" && po.status === "closed" && canTransact) {
    actions.push({ k: "reopen", label: "Reopen", kind: "ghost", run: () => { reopenPo(po.id, by); say("Reopened"); } });
  }
  const download = () => say(`Downloaded ${po.poNo.replace(/\//g, "-")}.pdf`);

  const accountLabel = (l) => {
    if (l.itemId) { const it = itemById?.(l.itemId); return it ? `${it.sku} · item` : "Item"; }
    const a = COA_BY_CODE[l.account];
    return a ? `${a.code} ${a.name}` : l.account || "—";
  };

  return (
    <div className="lg-page">
      <div className="lg-scroll-container jed">
        <div className="jed-head">
          <button type="button" className="jed-back" onClick={() => navigate("/purchase-orders")}>← Purchase orders</button>
          <div className="jed-head-main">
            <div className="jed-head-text">
              <div className="jed-title-row">
                <h1 className="jed-title">{po.poNo}</h1>
                <span className={`badge badge-${PO_STATUS_BADGE[status]}`}>{PO_STATUS_LABEL[status]}</span>
                {["open", "closed"].includes(status) && <span className="je-sys-chip">{BILLING_LABEL[billing.state]}</span>}
              </div>
              <div className="jed-sub">{vendor?.name || po.vendor} · {po.memo || "No memo"}</div>
            </div>
            <div className="jed-actions">
              {actions.filter((a) => a.kind === "danger").map((a) => <button key={a.k} className="drawer-btn ghost danger-text" onClick={a.run}>{a.label}</button>)}
              {actions.filter((a) => a.kind === "ghost").map((a) => <button key={a.k} className="drawer-btn ghost" onClick={a.run}>{a.label}</button>)}
              {actions.filter((a) => a.kind === "primary").map((a) => <button key={a.k} className="drawer-btn primary" onClick={a.run}>{a.label}</button>)}
            </div>
          </div>
        </div>

        {/* ── What's going on, in one line ──────────────────────────────── */}
        {status === "pending" && (
          <div className={`pod-callout ${mySign ? "action" : ""}`}>
            {mySign
              ? <><strong>Waiting on your approval.</strong> {signed.length} of {po.required} approved{signed.length ? ` (${signed.map((s) => s.by).join(", ")})` : ""}.</>
              : isCreator
                ? <><strong>You raised this PO</strong>, so someone else approves it. {signed.length} of {po.required} approved so far.</>
              : po.previous && po.editedBy === user.name
                ? <><strong>You edited this PO</strong>, so someone else approves the change. {signed.length} of {po.required} approved so far.</>
                : <><strong>Waiting approval</strong> — {signed.length} of {po.required} approved. {left.length
                  ? (po.approvalOrder === "in" ? <>Next: <strong>{left[0]}</strong>{left.length > 1 ? `, then ${left.slice(1).join(", ")}` : ""}.</> : <>Waiting on {left.join(", ")}.</>)
                  : hasCapability("purchasing.approve") ? "You've already approved this round." : "Your role can't approve POs."}</>}
            {po.previous && (
              <span className="pod-callout-note">Edited after approval — was Rp {fmtRp(po.previous.total)}{po.previous.vendor !== po.vendor ? `, vendor ${vendorById(po.previous.vendor)?.name || po.previous.vendor}` : ""}. Approving accepts the change.</span>
            )}
          </div>
        )}
        {status === "draft" && po.rejection && (
          <div className="pod-callout danger">
            <strong>Rejected by {po.rejection.by} on {formatDate(po.rejection.at)}.</strong>
            <span className="pod-callout-note">“{po.rejection.note}”</span>
          </div>
        )}
        {status === "closed" && (
          <div className="pod-callout">
            <strong>Closed — {closedReason(po, billing) === "Fully billed" ? "fully billed" : "closed short"}.</strong>{" "}
            {closedReason(po, billing) === "Fully billed"
              ? "Every line has been billed, so the PO closed itself."
              : <>Rp {fmtRp(billing.remaining)} was never billed and won't be. <span className="pod-callout-note">“{po.closeReason}”</span></>}
          </div>
        )}
        {status === "cancelled" && (
          <div className="pod-callout"><strong>Cancelled.</strong> <span className="pod-callout-note">“{po.cancelReason}”</span></div>
        )}

        <div className="jed-body">
          <section className="jed-card jed-lines-card">
            <div className="pod-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={view === "lines"} className={`pod-tab${view === "lines" ? " on" : ""}`} onClick={() => setView("lines")}>Lines · {po.lines.length}</button>
              <button type="button" role="tab" aria-selected={view === "doc"} className={`pod-tab${view === "doc" ? " on" : ""}`} onClick={() => setView("doc")}>Printable PO</button>
            </div>

            {view === "lines" ? (
              <table className="jed-lines">
                <thead>
                  <tr><th className="jed-idx">#</th><th>Description</th><th>Account / item</th><th className="num">Qty</th><th className="num">Unit price</th><th>Tax</th><th className="num">Amount</th></tr>
                </thead>
                <tbody>
                  {po.lines.map((l, i) => (
                    <tr key={l.id || i}>
                      <td className="jed-idx">{i + 1}</td>
                      <td><div className="jed-desc">{l.desc}</div>{Number(l.discount) > 0 && <div className="jed-path">{l.discount}% discount</div>}</td>
                      <td><div className="jed-path">{accountLabel(l)}</div></td>
                      <td className="num">{Number(l.qty).toLocaleString("id-ID")} {l.unit}</td>
                      <td className="num">{fmtRp(l.price)}</td>
                      <td><span className="jed-path">{PO_TAX_BY_KEY[l.taxKey || "none"]?.short}</span></td>
                      <td className="num">{fmtRp(lineNet(l))}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><td /><td colSpan={5} className="jed-total-lbl">Subtotal (DPP)</td><td className="num">Rp {fmtRp(totals.dpp)}</td></tr>
                  {totals.ppn > 0 && <tr><td /><td colSpan={5} className="jed-total-lbl">PPN{totals.hasOtherBase ? ` (12% × DPP nilai lain Rp ${fmtRp(totals.otherBase)})` : ""}</td><td className="num">Rp {fmtRp(totals.ppn)}</td></tr>}
                  <tr><td /><td colSpan={5} className="jed-total-lbl">Total</td><td className="num">Rp {fmtRp(totals.total)}</td></tr>
                </tfoot>
              </table>
            ) : (
              <>
                <div className="pod-doc-bar">
                  <span className="pod-lang" role="radiogroup" aria-label="PO language">
                    <button type="button" role="radio" aria-checked={lang === "id"} className={lang === "id" ? "on" : ""} onClick={() => setLang("id")}>Bahasa</button>
                    <button type="button" role="radio" aria-checked={lang === "en"} className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>English</button>
                  </span>
                  <span>{["open", "closed"].includes(status) ? "Approvers are filled in from the approval log." : "Prints as a draft until it's approved."}</span>
                  <button type="button" className="drawer-btn ghost" onClick={download}>Download PDF</button>
                </div>
                <div className="pod-doc-wrap">
                  <PurchaseOrderDocument po={po} vendor={vendor} status={status} lang={lang} />
                </div>
              </>
            )}
          </section>

          <aside className="jed-side">
            {/* Billing — only once the PO commits anything */}
            {["open", "closed"].includes(status) && (
              <section className="jed-card">
                <div className="jed-card-title">Billing</div>
                <div className="pod-billing-top">
                  <span>Rp <strong>{fmtRp(billing.billed)}</strong> of {fmtRp(billing.ordered)} billed</span>
                  <span>{billing.pct}%</span>
                </div>
                <div className="po-bar"><span className={`po-bar-fill ${billing.state}`} style={{ width: `${billing.pct}%` }} /></div>
                <div className="jed-rec-meta" style={{ marginTop: 6 }}>
                  {status === "open" ? <>Rp {fmtRp(billing.remaining)} left to bill. </> : null}
                  Counts approved bills, on DPP. A draft bill counts for nothing yet.
                </div>
                {billing.linked.length === 0 && <div className="je-attach-empty" style={{ marginTop: 8 }}>No bills linked yet.</div>}
                <div style={{ marginTop: 8 }}>
                  {billing.linked.map((b) => (
                    <div key={b.id} className="pod-bill-row">
                      <button type="button" className="je-link" style={{ textAlign: "left" }} onClick={() => navigate(`/bills/${b.id}`)}>
                        <span className="mono">{b.invNo !== "—" ? b.invNo : b.id}</span> · {formatDate(b.date)}
                      </button>
                      <span className="pod-bill-amt">
                        <span className="mono">Rp {fmtRp(b.dpp)}</span>
                        <span className={`badge badge-${b.approval === "approved" ? "approved" : b.approval === "review" ? "review" : "draft"}`}>
                          {b.approval === "approved" ? "Approved" : b.approval === "review" ? "Awaiting approval" : "Draft — not counted"}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="jed-card">
              <div className="jed-card-title">Approval</div>
              {status === "draft" && !po.required && !po.requiredReasons ? (
                <div className="jed-rec-meta">Worked out when it's submitted — the form shows a preview.</div>
              ) : (
                <>
                  <div className="pod-appr-req">
                    <strong>{po.required ? `Needs ${po.required}` : "None needed"}</strong>
                    {(po.requiredReasons || []).map((r, i) => <div key={r.key} className={i > 0 ? "add" : ""}>{r.text}</div>)}
                  </div>
                  {po.required > 0 && (
                    <div className="pod-signers">
                      {Array.from({ length: po.required }).map((_, i) => {
                        const s = signed[i];
                        return (
                          <div key={i} className={`pod-signer${s ? " done" : ""}`}>
                            <span className="pod-signer-dot">{s ? "✓" : i + 1}</span>
                            {s ? <span><strong>{s.by}</strong> <span className="pod-signer-when">· {formatDate(s.at)}</span></span>
                              : <span className="pod-signer-when">{status === "pending" ? (left[i - signed.length] ? <>Waiting on <strong>{left[i - signed.length]}</strong></> : "Waiting") : "—"}</span>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </section>

            <section className="jed-card">
              <div className="jed-card-title">Details</div>
              <dl className="jed-dl">
                <div><dt>Vendor</dt><dd><button type="button" className="je-link" onClick={() => navigate(`/vendors/${po.vendor}`)}>{vendor?.name || po.vendor} →</button></dd></div>
                <div><dt>PO date</dt><dd>{formatDate(po.date)}</dd></div>
                <div><dt>Delivery</dt><dd>{po.deliveryDate ? formatDate(po.deliveryDate) : "—"}</dd></div>
                <div><dt>Payment terms</dt><dd>{po.terms || "—"}</dd></div>
                <div><dt>Raised by</dt><dd>{po.createdBy}</dd></div>
                <div><dt>Source</dt><dd>Raised directly <span className="jed-path">· requests come later</span></dd></div>
                {po.noteToVendor && <div><dt>Note to vendor</dt><dd>{po.noteToVendor}</dd></div>}
              </dl>
            </section>

            <section className="jed-card">
              <div className="jed-card-title">Attachments · {(po.attachments || []).length}</div>
              {(po.attachments || []).length === 0 && <div className="je-attach-empty">Nothing attached.</div>}
              {(po.attachments || []).map((a, i) => (
                <div key={`${a.name}-${i}`} className="je-attach-row">
                  <a href={a.url || undefined} target="_blank" rel="noreferrer">{a.name}</a>
                  <span>{Math.max(1, Math.round((a.size || 0) / 1024))} KB</span>
                </div>
              ))}
            </section>

            <section className="jed-card">
              <div className="jed-card-title">Audit trail</div>
              <div className="je-audit">
                {[...(po.audit || [])].reverse().map((e, i) => (
                  <div key={i} className="je-audit-item">
                    <span className="je-audit-dot" />
                    <div>
                      <div className="je-audit-head"><strong>{e.action}</strong> · {e.by}</div>
                      <div className="je-audit-date">{formatDate(e.at)}</div>
                      {e.note && <div className="je-audit-note">{e.note}</div>}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </aside>
        </div>
        <div style={{ height: 32 }} />
      </div>

      <ReasonDialog key={dlg?.title || "none"} dlg={dlg} onClose={() => setDlg(null)} />
      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
