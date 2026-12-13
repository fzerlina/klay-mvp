import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useRequests } from "../state/RequestsContext";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { usePayments } from "../state/PaymentsContext";
import { bankAccountById } from "../data/seed/bankAccounts";
import { PAYMENT_METHOD_BY_KEY } from "../lib/paymentBreakdown";
import { useVendors } from "../state/VendorsContext";
import LineLinkTag from "../components/LineLinkTag";
import { useCurrentUser } from "../state/CurrentUserContext";
import { employeePayeeOf } from "../data/seed/requests";
import { formatDateEn } from "../lib/format";
import { poTotals } from "../lib/purchaseOrders";
import {
  PAID_BY_LABEL, PROGRESS_LABEL, PROGRESS_PILL, REQUEST_STATUS, STATUS_LABEL, STATUS_PILL, REQUEST_TYPE_LABEL, approversLeft, canSignRequest, duplicateLines,
  orderingState, purchaseLineTotal, requestHeadroom, requestProgress, requestTotal,
} from "../lib/requests";
import "./modules.css";
import "./bill-detail.css";
import "./bill-detail-prod.css";
import "./purchase-orders.css";
import "./requests.css";

// One request (12 Dec 2026 draft — docs/research/purchase-expense-request §7).
// Same layout as Bill / PO Detail: header with number, requester • total,
// tabs + stepper; Needs Your Attention; section cards; actions in the bar.
//
// Who does what:
//   requester   draft → Edit · Submit · Cancel;  pending → Withdraw
//   approver    pending (their turn) → Approve · Send back · Reject
//   purchasing  approved purchase → Create PO · Close
//   Finance     expense past the approval bands → Approve & Post · Send back
//               (Finance is the expense's last approval stage, 13 Dec 2026:
//               it stays Waiting approval until Finance's approval posts it)
// An approver never approves their own request; Finance never posts their own.

const fmt2 = (n) => Number(n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtQty = (n) => Number(n || 0).toLocaleString("id-ID", { maximumFractionDigits: 2 });
const fmtDate = (d) => (d ? formatDateEn(d) : "-");

const Ico = {
  back: <svg viewBox="0 0 16 16" aria-hidden><path d="M13 8H3M7 4L3 8l4 4"/></svg>,
  edit: <svg viewBox="0 0 16 16" aria-hidden><path d="M11 2.5l2.5 2.5L6 12.5H3.5V10z"/></svg>,
  check: <svg viewBox="0 0 16 16" aria-hidden><path d="M3 8.5l3 3 7-7"/></svg>,
  x: <svg viewBox="0 0 16 16" aria-hidden><path d="M4 4l8 8M12 4l-8 8"/></svg>,
  send: <svg viewBox="0 0 16 16" aria-hidden><path d="M14 2L7 9M14 2l-4.5 12L7 9 2 6.5z"/></svg>,
  back2: <svg viewBox="0 0 16 16" aria-hidden><path d="M6 4L2 8l4 4M2 8h8a4 4 0 010 8"/></svg>,
  po: <svg viewBox="0 0 16 16" aria-hidden><path d="M4 2h8v12H4z"/><path d="M6 5.5h4M6 8h4M6 10.5h2"/></svg>,
  lock: <svg viewBox="0 0 16 16" aria-hidden><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2"/></svg>,
  reopen: <svg viewBox="0 0 16 16" aria-hidden><path d="M3 8a5 5 0 109-3M12 2v3H9"/></svg>,
  post: <svg viewBox="0 0 16 16" aria-hidden><path d="M3 3h10v10H3z"/><path d="M5.5 8l2 2 3-4"/></svg>,
  file: <svg viewBox="0 0 16 16" aria-hidden><path d="M9.5 2H4.5A1.5 1.5 0 003 3.5v9A1.5 1.5 0 004.5 14h7a1.5 1.5 0 001.5-1.5V5.5z"/><path d="M9.5 2v3.5H13"/></svg>,
};

function ReasonDialog({ dlg, onClose }) {
  const [text, setText] = useState("");
  if (!dlg) return null;
  return (
    <div className="pod-dialog-back" onClick={onClose}>
      <div className="pod-dialog" role="dialog" aria-modal="true" aria-labelledby="rq-dlg-title" onClick={(e) => e.stopPropagation()}>
        <h3 id="rq-dlg-title">{dlg.title}</h3>
        <p>{dlg.body}</p>
        <textarea rows={3} autoFocus placeholder={dlg.placeholder} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="pod-dialog-actions">
          <button type="button" className="bdx-btn outline sm" onClick={onClose}>Back</button>
          <button type="button" className={`bdx-btn sm ${dlg.danger ? "outline danger" : "primary"}`} disabled={!text.trim()} onClick={() => { dlg.onConfirm(text.trim()); onClose(); }}>{dlg.confirm}</button>
        </div>
      </div>
    </div>
  );
}

// Purchase: Draft → Waiting Approval → Approved → Ordered.
// Expense:  Draft → Waiting Approval → Booked → Paid.
function Stepper({ req, progress }) {
  const last = req.type === "purchase" ? (progress === "closed" ? "Closed" : "Ordered") : "Paid";
  const third = req.type === "purchase" ? "Approved" : "Booked";
  const ended = progress === "rejected" ? "Rejected" : progress === "cancelled" ? "Cancelled" : null;
  const steps = ended ? ["Draft", "Waiting Approval", ended] : ["Draft", "Waiting Approval", third, last];
  const idx = ended ? 3
    : { draft: 0, sentBack: 0, pending: 1, toOrder: 2, partial: 2, toPost: 1, posted: 3, ordered: 4, closed: 4, paid: 4 }[progress] ?? 0;
  return (
    <div className="bd-stepper-wrap">
      <ol className="bd-stepper">
        {steps.map((label, i) => {
          const state = i < idx ? "done" : i === idx ? "active" : "pending";
          return (
            <li key={label} className={`bd-step bd-step-${state}${ended && i === 2 ? " pod-step-cancel" : ""}`}>
              <div className="bd-step-dot">
                {state === "done"
                  ? <svg viewBox="0 0 12 12" aria-hidden><polyline points="2 6 5 9 10 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  : <span className="bd-step-num">{i + 1}</span>}
              </div>
              <div className="bd-step-lbl">{label}</div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Kv({ label, value, mono }) {
  return (
    <div className="bdx-kv">
      <div className="bdx-kv-lbl">{label}</div>
      <div className={`bdx-kv-val${mono ? " mono" : ""}`}>{value}</div>
    </div>
  );
}

export default function RequestDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const fromPayments = new URLSearchParams(location.search).get("from") === "payments";
  const {
    requests, requestById, jeFor, categories, submitRequest, approveRequest, sendBackRequest, rejectRequest, cancelRequest,
    closeRequest, reopenRequest, postExpenseJournal, returnExpense,
  } = useRequests();
  const { pos } = usePurchaseOrders();
  const { payments } = usePayments();
  const { vendorById } = useVendors();
  const { user, hasCapability } = useCurrentUser();
  const [tab, setTab] = useState("detail");
  const [dlg, setDlg] = useState(null);
  const [toast, setToast] = useState(location.state?.toast || "");
  const [attnOpen, setAttnOpen] = useState(true);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(""), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const req = requestById(id);
  if (!req) {
    return (
      <div className="bd-page bdx">
        <div className="bdx-head" style={{ paddingBottom: 16 }}>
          <button type="button" className="bdx-back" onClick={() => navigate(fromPayments ? "/payments" : "/requests")}>{Ico.back}{fromPayments ? "Back to payments" : "Back to requests"}</button>
        </div>
        <div className="bdx-form"><div className="bdx-card">That request doesn't exist.</div></div>
      </div>
    );
  }

  const isExpense = req.type === "expense";
  const by = user.name;
  const je = jeFor(req);
  const paidSoFar = je ? payments[je.je_number]?.paidSoFar || 0 : 0;
  // Payments recorded against the booking journal (one payable line, so it's
  // keyed by the JE number — lib/journalPayables).
  const payHistory = je ? payments[je.je_number]?.history || [] : [];
  const progress = requestProgress(req, { pos, je, paidSoFar });
  const total = requestTotal(req);
  const mine = req.requester?.id === user.id;
  const myTurn = canSignRequest(req, user);
  const signed = (req.approvals || []).filter((a) => a.round === req.round);
  const left = approversLeft(req);
  const canOrder = hasCapability("purchasing.transact") && !isExpense && req.status === "approved" && progress !== "ordered";
  const canPostHere = hasCapability("gl.post") && isExpense && progress === "toPost" && je && !mine;
  const ordering = !isExpense ? orderingState(req, pos) : null;
  const headroom = !isExpense && req.status === "approved" ? requestHeadroom(req, pos) : 0;
  const vendor = req.vendor ? vendorById(req.vendor) : null;
  const payee = isExpense ? employeePayeeOf(req.requester.id) : null;
  const dupes = isExpense ? duplicateLines(req, requests) : [];
  const catOf = (k) => categories.find((c) => c.key === k) || { name: k || "-" };
  const say = (t) => setToast(t);

  // ── Needs your attention ──
  const attn = [];
  if (myTurn) attn.push({ k: "approve", sev: "review", label: "Your approval", msg: `${req.requester.name} asks for IDR ${fmt2(total)}. ${signed.length ? `${signed.map((s) => s.by).join(", ")} approved already.` : ""}`, act: { label: "Approve", run: () => { approveRequest(req.id, by); say("Approved"); } } });
  if (req.sentBack && req.status === "draft") attn.push({ k: "sentBack", sev: "blocking", label: `Sent back by ${req.sentBack.by}`, msg: `“${req.sentBack.note}”${mine ? " Change it and submit again." : ""}`, act: mine ? { label: "Edit", run: () => navigate(`/requests/${req.id}/edit`) } : null });
  if (canOrder) attn.push({ k: "order", sev: "review", label: ordering.state === "partial" ? "Part ordered" : "Ready to order", msg: `IDR ${fmt2(headroom)} of the approved total is left. A PO within it — same vendor${req.vendor ? "" : " (any, none suggested)"} — is approved on submit.`, act: { label: "Create PO", run: () => navigate(`/purchase-orders/new?request=${req.id}`) } });
  if (canPostHere) attn.push({ k: "post", sev: "review", label: "Your approval · Finance", msg: `${signed.map((s) => s.by).join(", ") || "The approvers"} approved it. Check the categories, receipts and tax — approving posts journal ${je.je_number}.`, act: { label: "Approve & Post", run: () => { postExpenseJournal(req.id, by); say(`Approved — ${je.je_number} posted`); } } });
  if (isExpense && req.status !== "rejected" && req.status !== "cancelled") {
    const noReceipt = (req.lines || []).filter((l) => !l.receipt);
    if (noReceipt.length) attn.push({ k: "receipt", sev: "advisory", label: "No receipt", msg: `${noReceipt.length} line${noReceipt.length === 1 ? " has" : "s have"} no receipt attached.` });
    const p21 = (req.lines || []).filter((l) => catOf(l.category).pph21);
    if (p21.length) attn.push({ k: "pph21", sev: "advisory", label: "PPh 21", msg: `${p21.map((l) => catOf(l.category).name).join(", ")} may count as the employee's income. Check before posting.` });
    dupes.forEach((d) => attn.push({ k: `dup-${d.lineId}`, sev: "review", label: "Possible duplicate", msg: `A line has the same date, merchant and amount as ${d.other}.` }));
    const faktur = (req.lines || []).filter((l) => l.faktur);
    if (faktur.length && (canPostHere || progress === "pending")) attn.push({ k: "faktur", sev: "advisory", label: "Faktur pajak", msg: `${faktur.length} line${faktur.length === 1 ? " has" : "s have"} a faktur in the company's name — PPN masukan can be claimed. The journal books the gross amount; split the PPN before posting if you claim it.` });
  }
  const attnTitle = attn.length ? "Needs Your Attention" : null;

  // ── Actions ──
  const actions = [];
  if (req.status === "draft" && mine) {
    actions.push({ k: "cancel", label: "Cancel", kind: "danger", run: () => setDlg({ title: `Cancel ${req.no}?`, body: "It stays in the list as cancelled.", placeholder: "Why it's no longer needed", confirm: "Cancel request", danger: true, onConfirm: (t) => { cancelRequest(req.id, by, t); say("Cancelled"); } }) });
    actions.push({ k: "edit", label: "Edit", kind: "outline", run: () => navigate(`/requests/${req.id}/edit`) });
    actions.push({ k: "submit", label: "Submit for Approval", kind: "primary", run: () => { submitRequest(req.id, by); say("Submitted"); } });
  }
  if (req.status === "pending" && mine) {
    actions.push({ k: "cancel", label: "Withdraw", kind: "danger", run: () => setDlg({ title: `Withdraw ${req.no}?`, body: "Approvers stop seeing it. It stays in the list as cancelled.", placeholder: "Why", confirm: "Withdraw", danger: true, onConfirm: (t) => { cancelRequest(req.id, by, t); say("Withdrawn"); } }) });
  }
  if (myTurn) {
    actions.push({ k: "reject", label: "Reject", kind: "danger", run: () => setDlg({ title: `Reject ${req.no}?`, body: "Rejecting ends it. To ask for a change instead, send it back.", placeholder: "Why it's rejected — the requester sees this", confirm: "Reject", danger: true, onConfirm: (t) => { rejectRequest(req.id, by, t); say("Rejected"); } }) });
    actions.push({ k: "sendBack", label: "Send Back", kind: "outline", run: () => setDlg({ title: `Send ${req.no} back?`, body: `${req.requester.name} changes it and submits again; approval starts from the beginning.`, placeholder: "What to change", confirm: "Send back", onConfirm: (t) => { sendBackRequest(req.id, by, t); say("Sent back"); } }) });
    actions.push({ k: "approve", label: "Approve", kind: "primary", run: () => { approveRequest(req.id, by); say("Approved"); } });
  }
  if (canOrder) {
    actions.push({ k: "close", label: ordering.state === "partial" ? "Close, Nothing More to Order" : "Close, Not Needed", kind: "outline", run: () => setDlg({ title: `Close ${req.no}?`, body: "Nothing more is ordered from it. POs already raised stay as they are.", placeholder: "Why — e.g. the rest isn't needed any more", confirm: "Close", onConfirm: (t) => { closeRequest(req.id, by, t); say("Closed"); } }) });
    actions.push({ k: "po", label: "Create PO", kind: "primary", run: () => navigate(`/purchase-orders/new?request=${req.id}`) });
  }
  if (req.status === "closed" && hasCapability("purchasing.transact")) {
    actions.push({ k: "reopen", label: "Reopen", kind: "outline", run: () => { reopenRequest(req.id, by); say("Reopened"); } });
  }
  if (canPostHere) {
    actions.push({ k: "sendBack", label: "Send Back", kind: "outline", run: () => setDlg({ title: `Send ${req.no} back?`, body: `The journal ${je.je_number} is voided and ${req.requester.name} gets the request back as a draft. It goes through approval again.`, placeholder: "What to fix — e.g. the receipt is unreadable", confirm: "Send back", onConfirm: (t) => { returnExpense(req.id, by, t); say("Sent back — journal voided"); } }) });
    actions.push({ k: "post", label: "Approve & Post", kind: "primary", run: () => { postExpenseJournal(req.id, by); say(`Approved — ${je.je_number} posted`); } });
  }
  const ICON = { cancel: Ico.x, reject: Ico.x, edit: Ico.edit, submit: Ico.send, approve: Ico.check, sendBack: Ico.back2, po: Ico.po, close: Ico.lock, reopen: Ico.reopen, post: Ico.post };

  const barNote = req.status === "pending" && !myTurn
    ? `${signed.length} of ${req.required} approved${left[0] ? ` · waiting on ${req.approvalOrder === "in" ? left[0] : left.join(", ")}` : ""}`
    : isExpense && progress === "toPost" && !canPostHere ? (mine && hasCapability("gl.post") ? "You raised it — another person in Finance approves it" : `${signed.length} of ${req.required} approved · waiting on Finance`) : "";

  const receipts = isExpense ? (req.lines || []).filter((l) => l.receipt).map((l) => l.receipt) : [];
  const docs = isExpense ? receipts : req.attachments || [];

  return (
    <div className="bd-page bdx pod-page rq-detail">
      <div className="bdx-head">
        <button type="button" className="bdx-back" onClick={() => navigate(fromPayments ? "/payments" : "/requests")}>{Ico.back}{fromPayments ? "Back to payments" : "Back to requests"}</button>
        <div className="bdx-id">{req.no} <span className={`rq-type ${req.type}`}>{REQUEST_TYPE_LABEL[req.type]}</span></div>
        <div className="bdx-title-row">
          <h1 className="bdx-vendor">{req.purpose || "(no purpose yet)"}</h1>
          <span className="bdx-sep" aria-hidden />
          <span className="bdx-amt">IDR {fmt2(total)}</span>
        </div>
        <div className="bdx-nav">
          <div className="bdx-tabs" role="tablist">
            {[["detail", "Details"], ["audit", "Audit Trail"]].map(([t, label]) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} className={`bdx-tab${tab === t ? " active" : ""}`} onClick={() => setTab(t)}>{label}</button>
            ))}
          </div>
          <Stepper req={req} progress={progress} />
        </div>
      </div>

      <div className="bdx-main no-preview">
        <div className="bdx-form">
          {tab === "detail" && (
            <>
              {attnTitle && (
                <section className="bdx-attn" aria-label={attnTitle}>
                  <button type="button" className="bdx-attn-head" onClick={() => setAttnOpen(!attnOpen)} aria-expanded={attnOpen}>
                    <svg className="bdx-attn-ico" viewBox="0 0 20 20" aria-hidden><path d="M10 3l7.5 13h-15z"/><path d="M10 8.5v3.5M10 14.3v.2"/></svg>
                    <span className="bdx-attn-title">{attnTitle}</span>
                    <span className="bdx-attn-count">{attn.length} open</span>
                    <svg className={`bdx-attn-chev${attnOpen ? "" : " folded"}`} viewBox="0 0 16 16" aria-hidden><path d="M4 10l4-4 4 4"/></svg>
                  </button>
                  {attnOpen && (
                    <div className="bdx-attn-list">
                      {attn.map((a) => (
                        <div key={a.k} className={`bdx-attn-item ${a.sev}`}>
                          <div className="bdx-attn-body">
                            <div className="bdx-attn-line">
                              <span className={`bdx-sev ${a.sev}`}>{a.sev === "blocking" ? "Blocking" : a.sev === "review" ? "Need Review" : "Advisory"}</span>
                              <span className="bdx-attn-label">{a.label}</span>
                            </div>
                            <div className="bdx-attn-msg">{a.msg}</div>
                          </div>
                          {a.act && <div className="bdx-attn-acts"><button type="button" className="bdx-btn outline sm" onClick={a.act.run}>{a.act.label}</button></div>}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {req.rejection && req.status === "rejected" && (
                <section className="bdx-card">
                  <h2 className="bdx-card-title">Rejected by {req.rejection.by}</h2>
                  <div className="bdx-note">“{req.rejection.note}”</div>
                  <div className="rq-muted">{fmtDate(req.rejection.at)}</div>
                </section>
              )}

              {/* Request information */}
              <section className="bdx-card">
                <h2 className="bdx-card-title">{isExpense ? "Expense Information" : "Request Information"}</h2>
                <div className="bdx-kv-grid">
                  <div>
                    <Kv label="Requested by" value={<>{req.requester.name}{mine ? " (you)" : ""}</>} />
                    <Kv label="Department" value={req.dept || "-"} />
                    <Kv label="Date" value={fmtDate(req.date)} />
                  </div>
                  <div>
                    <Kv label="Status" value={<>
                      <span className={`bdx-pill ${STATUS_PILL[REQUEST_STATUS[progress]]}`}>{STATUS_LABEL[REQUEST_STATUS[progress]]}</span>
                      {PROGRESS_LABEL[progress] !== STATUS_LABEL[REQUEST_STATUS[progress]] && !["pending", "toPost", "rejected", "cancelled"].includes(progress) && <span className="rq-status-detail">{PROGRESS_LABEL[progress]}</span>}
                    </>} />
                    {isExpense ? (
                      <>
                        <Kv label="Paid by" value={PAID_BY_LABEL[req.paidBy] || "-"} />
                        <Kv label="Pay to" value={req.paidBy === "petty" ? "Nothing to pay back" : payee ? <button type="button" className="pod-link" onClick={() => navigate(`/vendors/${payee.id}`)}>{payee.name}</button> : "Not set up as a payee yet"} />
                      </>
                    ) : (
                      <>
                        <Kv label="Needed by" value={fmtDate(req.neededBy)} />
                        <Kv label="Suggested vendor" value={vendor ? <button type="button" className="pod-link" onClick={() => navigate(`/vendors/${vendor.id}`)}>{vendor.name}</button> : "No preference"} />
                      </>
                    )}
                  </div>
                </div>
              </section>

              {/* Lines */}
              <section className="bdx-card">
                <h2 className="bdx-card-title">{isExpense ? "What Was Paid" : "What's Needed"}</h2>
                <div className="bdx-table-box">
                  <div className="bdx-table-scroll">
                    {isExpense ? (
                      <table className="bdx-table bdx-items">
                        <thead><tr><th>Date</th><th>Paid to</th><th>Category</th><th>Receipt</th><th className="r">Amount (IDR)</th></tr></thead>
                        <tbody>
                          {(req.lines || []).map((l) => (
                            <tr key={l.id}>
                              <td className="mono">{fmtDate(l.date)}</td>
                              <td><div className="bdx-item-name">{l.merchant}</div><div className="bdx-item-sub">{l.desc}</div></td>
                              <td>{catOf(l.category).name}{l.faktur && <div className="bdx-item-sub">Faktur in the company's name</div>}</td>
                              <td>{l.receipt ? (l.receipt.url ? <a className="rq-receipt" href={l.receipt.url} target="_blank" rel="noreferrer">{Ico.file}{l.receipt.name}</a> : <span className="rq-receipt" title={l.receipt.name}>{Ico.file}{l.receipt.name}</span>) : <span className="rq-receipt missing">No receipt</span>}</td>
                              <td className="r mono">{fmt2(l.amount)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <table className="bdx-table bdx-items">
                        <thead><tr><th>Item or service</th><th className="r">Qty</th><th className="r">Est. Price</th><th className="r">Est. Subtotal (IDR)</th>{req.status !== "draft" && req.status !== "pending" && <th className="r">On POs</th>}</tr></thead>
                        <tbody>
                          {(req.lines || []).map((l) => {
                            const o = ordering?.rows.find((r) => r.line.id === l.id);
                            return (
                              <tr key={l.id}>
                                <td><div className="bdx-item-name">{l.desc}</div><div className="bdx-item-sub"><span className={`pod-type-tag ${l.lineType === "service" ? "service" : "goods"}`}>{l.lineType === "service" ? "Service" : "Goods"}</span></div><LineLinkTag line={l} /></td>
                                <td className="r mono">{fmtQty(l.qty)} {l.unit}</td>
                                <td className="r mono">{fmt2(l.price)}</td>
                                <td className="r mono">{fmt2(purchaseLineTotal(l))}</td>
                                {req.status !== "draft" && req.status !== "pending" && <td className="r mono">{o ? `${fmtQty(o.qty)} of ${fmtQty(o.reqQty)}` : "-"}</td>}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                  <div className="bdx-totals">
                    <div className="bdx-tot strong net bdx-tot-group"><span className="bdx-tot-lbl">{isExpense ? "Total (IDR)" : "Estimated Total (IDR)"}</span><span className="bdx-tot-val">{fmt2(total)}</span></div>
                  </div>
                </div>
              </section>

              {/* Purchase: purchase orders */}
              {!isExpense && (req.status === "approved" || req.status === "closed") && (
                <section className="bdx-card">
                  <div className="bdx-card-head">
                    <div>
                      <h2 className="bdx-card-title">Purchase Orders</h2>
                      <div className="bdx-card-sub">A PO from this request, within what's left of it{req.vendor ? " and to the suggested vendor" : ""}, needs no approval of its own. One request can become several POs.</div>
                    </div>
                    <span className={`bdx-pill ${PROGRESS_PILL[progress]}`}>{PROGRESS_LABEL[progress]}</span>
                  </div>
                  {ordering.pos.length === 0 ? <div className="pod-empty">No PO raised yet.</div> : (
                    <div className="bdx-table-box" style={{ marginTop: 12 }}>
                      <table className="bdx-table">
                        <thead><tr><th>PO</th><th>Vendor</th><th>Status</th><th className="r">DPP (IDR)</th></tr></thead>
                        <tbody>
                          {ordering.pos.map((p) => (
                            <tr key={p.id}>
                              <td><button type="button" className="pod-link mono" onClick={() => navigate(`/purchase-orders/${p.id}`)}>{p.poNo}</button></td>
                              <td>{vendorById(p.vendor)?.name || p.vendor}</td>
                              <td>{p.status === "pending" ? "Waiting approval" : p.status === "draft" ? "Draft" : p.status === "cancelled" ? "Cancelled" : p.status === "closed" ? "Closed" : "Open"}</td>
                              <td className="r mono">{fmt2(poTotals(p).dpp)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {req.status === "approved" && <div className="rq-muted" style={{ marginTop: 8 }}>IDR {fmt2(headroom)} of the approved IDR {fmt2(total)} is left to order.</div>}
                  {req.status === "closed" && req.closeReason && <div className="rq-muted" style={{ marginTop: 8 }}>Closed: “{req.closeReason}”</div>}
                </section>
              )}

              {/* Expense: journal */}
              {isExpense && je && (
                <section className="bdx-card">
                  <div className="bdx-card-head">
                    <div>
                      <h2 className="bdx-card-title">Journal</h2>
                      <div className="bdx-card-sub">Written when it was approved. {je.status === "posted" ? `Posted by ${je.posted_by} on ${fmtDate(je.posted_date)}.` : "Finance's approval posts it; a change goes back to the request."}</div>
                    </div>
                    <button type="button" className="pod-link mono" onClick={() => navigate(`/journal-entry/${je.je_number}`)}>{je.je_number}</button>
                  </div>
                  <div className="bdx-table-box" style={{ marginTop: 12 }}>
                    <table className="bdx-table rq-je-lines">
                      <thead><tr><th>Account</th><th>Description</th><th>Department</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
                      <tbody>
                        {je.lines.map((l, i) => (
                          <tr key={i}>
                            <td><span className="mono">{l.account_code}</span> {l.account_name}</td>
                            <td>{l.description}{l.payee && <div className="bdx-item-sub">Payee: {l.payee.name}</div>}</td>
                            <td>{l.dimensions?.dept || "-"}</td>
                            <td className="r mono">{l.debit ? fmt2(l.debit) : "-"}</td>
                            <td className="r mono">{l.credit ? fmt2(l.credit) : "-"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Expense: payment (13 Dec 2026). One table, like the Journal
                  card: a row per payment recorded on the Payment list (each
                  wrote its own journal, Dr 2-4600 / Cr bank), and while some is
                  left, a row for it with its payment-request status. Petty cash
                  is one row — the booking journal already credits petty cash. */}
              {isExpense && je?.status === "posted" && (() => {
                const left = Math.max(0, total - paidSoFar);
                const payee_ = payee?.name || req.requester.name;
                const reqState = payments[je.je_number] || {};
                const REQ = {
                  notyet: { label: "Not requested", pill: "draft", by: "AP requests it on the Payment list" },
                  requested: { label: "Requested", pill: "review", by: reqState.requestedBy ? `by ${reqState.requestedBy}` : "" },
                  approved: { label: "Approved to pay", pill: "approved", by: reqState.approvedBy ? `by ${reqState.approvedBy}` : "" },
                }[reqState.request || "notyet"] || { label: "Not requested", pill: "draft", by: "" };
                const jeLink = (n) => <button type="button" className="pod-link mono" onClick={() => navigate(`/journal-entry/${n}`)}>{n}</button>;
                return (
                  <section className="bdx-card">
                    <div className="bdx-card-head">
                      <div>
                        <h2 className="bdx-card-title">Payment</h2>
                        <div className="bdx-card-sub">
                          {req.paidBy === "petty" ? "Paid from petty cash — nothing to pay back."
                            : progress === "paid" ? `Paid to ${payee_}.`
                            : <>To {payee_}, through the <button type="button" className="pod-link" onClick={() => navigate("/payments")}>Payment</button> list. Each payment writes its own journal.</>}
                        </div>
                      </div>
                      {req.paidBy !== "petty" && <span className={`bdx-pill ${progress === "paid" ? "posted" : paidSoFar > 0 ? "review" : "draft"}`}>{progress === "paid" ? "Paid" : paidSoFar > 0 ? "Part paid" : "Unpaid"}</span>}
                    </div>
                    <div className="bdx-table-box" style={{ marginTop: 12 }}>
                      <table className="bdx-table rq-pay-table">
                        <thead><tr><th>Journal</th><th>Date</th><th>Paid from</th><th>Status</th><th className="r">Amount (IDR)</th></tr></thead>
                        <tbody>
                          {req.paidBy === "petty" ? (
                            <tr>
                              <td>{jeLink(je.je_number)}</td>
                              <td className="mono">{fmtDate(je.posted_date)}</td>
                              <td>Petty cash</td>
                              <td><span className="bdx-pill posted">Paid</span></td>
                              <td className="r mono">{fmt2(total)}</td>
                            </tr>
                          ) : (
                            <>
                              {payHistory.map((h, i) => (
                                <tr key={`${h.je_number || "p"}-${i}`}>
                                  <td>{h.je_number ? jeLink(h.je_number) : "-"}</td>
                                  <td className="mono">{fmtDate(h.at)}</td>
                                  <td>{bankAccountById(h.breakdown?.sourceAccountId)?.name || PAYMENT_METHOD_BY_KEY[h.breakdown?.method]?.label || "-"}</td>
                                  <td><span className="bdx-pill posted">Paid</span>{h.by && <div className="bdx-item-sub">by {h.by}</div>}</td>
                                  <td className="r mono">{fmt2(h.cleared)}</td>
                                </tr>
                              ))}
                              {left > 0.5 && (
                                <tr className="rq-pay-left">
                                  <td className="rq-muted">Written when paid</td>
                                  <td>-</td>
                                  <td>-</td>
                                  <td><span className={`bdx-pill ${REQ.pill}`}>{REQ.label}</span>{REQ.by && <div className="bdx-item-sub">{REQ.by}</div>}</td>
                                  <td className="r mono">{fmt2(left)}</td>
                                </tr>
                              )}
                            </>
                          )}
                        </tbody>
                      </table>
                      {req.paidBy !== "petty" && (
                        <div className="bdx-totals">
                          <div className="bdx-tot"><span className="bdx-tot-lbl">Paid (IDR)</span><span className="bdx-tot-val">{fmt2(paidSoFar)}</span></div>
                          <div className="bdx-tot strong net bdx-tot-group"><span className="bdx-tot-lbl">Left to pay (IDR)</span><span className="bdx-tot-val">{fmt2(left)}</span></div>
                        </div>
                      )}
                    </div>
                  </section>
                );
              })()}

              {/* Approval */}
              <section className="bdx-card">
                <h2 className="bdx-card-title">Approval</h2>
                {req.status === "draft" && !req.round ? (
                  <div className="pod-muted">Worked out when it's submitted — the form shows a preview.</div>
                ) : (
                  <>
                    <div className="pod-appr-req">{(req.requiredReasons || []).map((r) => <div key={r.key}>{r.text}</div>)}</div>
                    <div className="pod-signers">
                      {(req.approverNames || []).map((n, i) => {
                        const s = signed.find((a) => a.by === n);
                        return (
                          <div key={n} className={`pod-signer${s ? " done" : ""}`}>
                            <span className="pod-signer-dot">{s ? "✓" : i + 1}</span>
                            {s ? <span><strong>{s.by}</strong> <span className="pod-signer-when">• {fmtDate(s.at)}</span></span>
                              : <span className="pod-signer-when">{req.status === "pending" ? <>{req.approvalOrder === "in" && left[0] !== n ? "Then " : "Waiting on "}<strong>{n}</strong></> : n}</span>}
                          </div>
                        );
                      })}
                      {isExpense && req.status !== "rejected" && req.status !== "cancelled" && (() => {
                        const posted = je?.status === "posted";
                        const reached = posted || progress === "toPost";
                        return (
                          <div className={`pod-signer${posted ? " done" : ""}`}>
                            <span className="pod-signer-dot">{posted ? "✓" : (req.approverNames || []).length + 1}</span>
                            {posted
                              ? <span><strong>{je.posted_by}</strong> · Finance, posted <span className="pod-signer-when">• {fmtDate(je.posted_date)}</span></span>
                              : <span className="pod-signer-when">{reached ? <>Waiting on <strong>Finance</strong> — approving posts the journal</> : <>Then <strong>Finance</strong> — approving posts the journal</>}</span>}
                          </div>
                        );
                      })()}
                    </div>
                  </>
                )}
              </section>

              {/* Documents */}
              <section className="bdx-card">
                <h2 className="bdx-card-title">{isExpense ? "Receipts" : "Attachment"}</h2>
                {docs.length === 0 ? <div className="pod-muted">Nothing attached.</div> : (
                  <div className="bdx-attach-group">
                    {docs.map((a, i) => (
                      a.url
                        ? <a key={`${a.name}-${i}`} className="bdx-attach" href={a.url} target="_blank" rel="noreferrer">{Ico.file}<span>{a.name}</span><span className="bdx-attach-size">• {Math.max(1, Math.round((a.size || 0) / 1024))} KB</span></a>
                        : <div key={`${a.name}-${i}`} className="bdx-attach">{Ico.file}<span>{a.name}</span><span className="bdx-attach-size">• {Math.max(1, Math.round((a.size || 0) / 1024))} KB</span></div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}

          {tab === "audit" && (
            <section className="bdx-card">
              <h2 className="bdx-card-title">Audit Trail</h2>
              <ol className="bdx-audit">
                {[...(req.audit || [])].reverse().map((e, i) => (
                  <li key={i} className="bdx-audit-item">
                    <div className="bdx-audit-action">{e.action}</div>
                    {e.note && <div className="bdx-audit-note">“{e.note}”</div>}
                    <div className="bdx-audit-meta">by {e.by} • {fmtDate(e.at)}</div>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      </div>

      <div className="bdx-bar">
        <div className="bdx-bar-left">
          <span>Raised by {req.requester.name}</span>
          {barNote && <span className="pod-bar-note">{barNote}</span>}
        </div>
        <div className="bdx-bar-right">
          {actions.map((a) => (
            <button key={a.k} type="button" className={`bdx-btn ${a.kind === "primary" ? "primary" : a.kind === "danger" ? "outline danger" : "outline"}`} onClick={a.run}>
              {ICON[a.k]}{a.label}
            </button>
          ))}
        </div>
      </div>

      <ReasonDialog key={dlg?.title || "none"} dlg={dlg} onClose={() => setDlg(null)} />
      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
