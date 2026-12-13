// Payment request dialogs — production design (Figma "Payment - Bank Recon",
// Requester / Approver flows). Shared by the Payment list and the bill's
// Payment tab so a request reads the same wherever it is raised.

import { useEffect, useState } from "react";
import { avatarColor, initialsOf, ORDER_LABEL } from "../lib/approvalWorkflow";
import { approversFor } from "../lib/paymentRequests";
import RelationshipTierControl from "./RelationshipTier";
import "./payment-requests.css";

export const fmt2 = (n) => Number(n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmt0 = (n) => Number(n || 0).toLocaleString("id-ID");
export const parseAmt = (s) => Number(String(s || "").replace(/[^\d]/g, "")) || 0;

const X = <svg viewBox="0 0 16 16" aria-hidden><path d="M4 4l8 8M12 4l-8 8" /></svg>;
const ALERT = <svg viewBox="0 0 24 24" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.2v.1" /></svg>;
const TRASH = <svg viewBox="0 0 16 16" aria-hidden><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4" /></svg>;
const CAL = <svg viewBox="0 0 16 16" aria-hidden><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" /></svg>;
const CHECK = <svg viewBox="0 0 16 16" aria-hidden><path d="M3.5 8.5l3 3 6-7" /></svg>;
const HELP = <span className="pr-help" title="Full amount = everything not requested yet. Custom amount = part of it; the rest can be requested later.">?</span>;

export function Avatar({ id, name, size = 28 }) {
  return (
    <span className="pr-avatar" style={{ background: avatarColor(id || name), width: size, height: size, fontSize: size < 26 ? 9 : 11 }}>
      {initialsOf(name)}
    </span>
  );
}

function Modal({ children, onClose, width = 480, tone = "action" }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="pr-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pr-modal" style={{ width }} role="dialog" aria-modal="true">
        <button type="button" className="pr-x" onClick={onClose} aria-label="Close">{X}</button>
        <div className={`pr-ico ${tone}`}>{ALERT}</div>
        {children}
      </div>
    </div>
  );
}

// The approval chain a request will follow, from the payment workflow.
export function ApprovalChain({ order, approvers, compact = false }) {
  if (!approvers.length) {
    return (
      <div className="pr-chain pr-chain-empty">
        <div className="pr-chain-hd"><b>Approval</b></div>
        <p>No approval workflow is set up for payments of this amount yet, so the request is approved as soon as you send it. Your admin can set approvers in Settings → Approval Workflow.</p>
      </div>
    );
  }
  return (
    <div className={`pr-chain${compact ? " compact" : ""}`}>
      <div className="pr-chain-hd"><b>Approval</b><span className="pr-chip">{ORDER_LABEL[order] || "In order"}</span></div>
      <p>This request goes to the approvers below, based on your approval workflow.</p>
      <ol className={`pr-steps ${order}`}>
        {approvers.map((p, i) => (
          <li key={p.id || p.name}>
            {order === "in" && <span className="pr-step-n">{i + 1}</span>}
            <Avatar id={p.id} name={p.name} />
            <span className="pr-step-who"><b>{p.name}</b><small>{p.role}</small></span>
          </li>
        ))}
        <li className="pr-step-done">
          {order === "in" && <span className="pr-step-n done">{CHECK}</span>}
          <span>Approved</span>
        </li>
      </ol>
    </div>
  );
}

// ── Send request (one bill) ────────────────────────────────────────────────
export function SendRequestModal({ amounts, policy, requester, onSend, onClose }) {
  const max = amounts.notRequested;
  const [mode, setMode] = useState("full");
  const [custom, setCustom] = useState("");
  const amount = mode === "full" ? max : parseAmt(custom);
  const over = amount > max;
  const chain = approversFor(policy, amount || max, requester);
  const valid = amount > 0 && !over;
  return (
    <Modal onClose={onClose}>
      <h2 className="pr-title">Send request?</h2>
      <p className="pr-sub">Send payment request. It goes to the approvers below for review.</p>
      <div className="pr-lbl">Request Amount {HELP}</div>
      <div className="pr-seg">
        <button type="button" className={mode === "full" ? "on" : ""} onClick={() => setMode("full")}>Full Amount</button>
        <button type="button" className={mode === "custom" ? "on" : ""} onClick={() => setMode("custom")}>Custom Amount</button>
      </div>
      <div className="pr-lbl">Amount</div>
      {mode === "full" ? (
        <div className="pr-input readonly mono">{fmt0(max)}</div>
      ) : (
        <div className={`pr-input mono${over ? " err" : ""}`}>
          <span className="pr-cur">IDR</span>
          <input autoFocus inputMode="numeric" placeholder="000" value={custom ? fmt0(parseAmt(custom)) : ""} onChange={(e) => setCustom(e.target.value)} />
        </div>
      )}
      {mode === "custom" && (
        <div className={`pr-hint${over ? " err" : ""}`}>
          {over ? `More than the IDR ${fmt2(max)} not requested yet.` : `Up to IDR ${fmt2(max)} not requested yet.`}
        </div>
      )}
      <ApprovalChain order={chain.order} approvers={chain.approvers} />
      <div className="pr-ft">
        <button type="button" className="pr-btn outline" onClick={onClose}>Cancel</button>
        <button type="button" className="pr-btn primary" disabled={!valid} onClick={() => onSend(amount)}>Send Request</button>
      </div>
    </Modal>
  );
}

// ── Bulk request ───────────────────────────────────────────────────────────
// Bulk always requests the full amount not requested yet; a part amount is a
// one-bill decision.
export function BulkRequestModal({ lines, onSend, onClose }) {
  const total = lines.reduce((s, l) => s + l.notRequested, 0);
  return (
    <Modal onClose={onClose} width={500}>
      <h2 className="pr-title">Request {lines.length} payment{lines.length === 1 ? "" : "s"}?</h2>
      <p className="pr-sub">Bulk requests always use the <b>full amount not requested yet</b> for each bill. To request a partial amount, open the bill and request it on its own.</p>
      <BillMiniTable lines={lines} amountKey="notRequested" amountLabel="Outstanding (IDR)" total={total} />
      <div className="pr-ft">
        <button type="button" className="pr-btn outline" onClick={onClose}>Cancel</button>
        <button type="button" className="pr-btn primary" onClick={onSend}>Send Request</button>
      </div>
    </Modal>
  );
}

function BillMiniTable({ lines, amountKey, amountLabel, total }) {
  return (
    <div className="pr-mini">
      <div className="pr-mini-row hd"><span>Bill ID</span><span>Vendor</span><span className="r">{amountLabel}</span></div>
      <div className="pr-mini-body">
        {lines.map((l) => (
          <div className="pr-mini-row" key={l.id}>
            <span className="mono">{l.billNo}</span>
            <span className="pr-mini-vendor">{l.vendorName}<RelationshipTierControl vendorId={l.vendorId} editable={false} /></span>
            <span className="r mono">{fmt2(l[amountKey])}</span>
          </div>
        ))}
      </div>
      <div className="pr-mini-row tot"><span>TOTAL</span><span /><span className="r mono">{fmt2(total)}</span></div>
    </div>
  );
}

// ── Approve ────────────────────────────────────────────────────────────────
// The last approver of a part request may suggest the amount and date of the
// next request; it shows on the bill as a suggestion.
export function ApproveModal({ vendorName, amount, left, isLast, onApprove, onClose }) {
  const offerSuggestion = isLast && left > 0;
  const [suggest, setSuggest] = useState(offerSuggestion);
  const [sAmt, setSAmt] = useState(String(left || ""));
  const [sDate, setSDate] = useState("");
  const sValid = !suggest || (parseAmt(sAmt) > 0 && parseAmt(sAmt) <= left && sDate);
  return (
    <Modal onClose={onClose} width={480}>
      <h2 className="pr-title">Approve this payment?</h2>
      <p className="pr-sub">You're approving payment of <b className="mono">IDR {fmt2(amount)}</b> to {vendorName}.</p>
      {suggest && (
        <div className="pr-suggest">
          <div className="pr-suggest-hd">
            <b>Suggestion for the next request</b>
            <button type="button" className="pr-icon-btn danger" onClick={() => setSuggest(false)} aria-label="Remove suggestion">{TRASH}</button>
          </div>
          <p>Suggest the amount and date for the next request. It shows up on the bill as a suggestion.</p>
          <div className="pr-left mono">IDR {fmt2(left)} left</div>
          <div className="pr-suggest-grid">
            <label>
              <span className="pr-lbl">Amount</span>
              <span className="pr-input mono">
                <span className="pr-cur">IDR</span>
                <input inputMode="numeric" value={sAmt ? fmt0(parseAmt(sAmt)) : ""} onChange={(e) => setSAmt(e.target.value)} />
              </span>
            </label>
            <label>
              <span className="pr-lbl">Date</span>
              <span className="pr-input">
                <input type="date" value={sDate} onChange={(e) => setSDate(e.target.value)} />
                <span className="pr-cal">{CAL}</span>
              </span>
            </label>
          </div>
        </div>
      )}
      <div className="pr-ft">
        <button type="button" className="pr-btn outline" onClick={onClose}>Cancel</button>
        <button
          type="button"
          className="pr-btn primary"
          disabled={!sValid}
          onClick={() => onApprove(suggest ? { amount: parseAmt(sAmt), date: sDate } : null)}
        >
          {suggest ? "Save & Approve" : "Approve"}
        </button>
      </div>
    </Modal>
  );
}

export function BulkApproveModal({ lines, onApprove, onClose }) {
  const total = lines.reduce((s, l) => s + l.pending, 0);
  return (
    <Modal onClose={onClose} width={500}>
      <h2 className="pr-title">Approve {lines.length} payment{lines.length === 1 ? "" : "s"}?</h2>
      <p className="pr-sub">You're approving the amounts waiting for your approval on each bill. Suggestions for a next request are made on the bill itself.</p>
      <BillMiniTable lines={lines} amountKey="pending" amountLabel="Request (IDR)" total={total} />
      <div className="pr-ft">
        <button type="button" className="pr-btn outline" onClick={onClose}>Cancel</button>
        <button type="button" className="pr-btn primary" onClick={onApprove}>Approve</button>
      </div>
    </Modal>
  );
}

// ── Reject ─────────────────────────────────────────────────────────────────
export function RejectModal({ count = 1, vendorName, amount, onReject, onClose }) {
  const [reason, setReason] = useState("");
  return (
    <Modal onClose={onClose} tone="danger">
      <h2 className="pr-title">Reject {count > 1 ? `${count} payments` : "this payment"}?</h2>
      <p className="pr-sub">
        {count > 1 ? "The requests close and the bills go back to Not Requested." : <>The request for <b className="mono">IDR {fmt2(amount)}</b> to {vendorName} closes and the bill goes back to Not Requested.</>}
        {" "}The requester sees your reason.
      </p>
      <div className="pr-lbl">Reason</div>
      <textarea className="pr-textarea" rows={3} maxLength={300} autoFocus placeholder="e.g. Hold until the vendor sends the corrected invoice" value={reason} onChange={(e) => setReason(e.target.value)} />
      <div className="pr-count">{reason.length}/300</div>
      <div className="pr-ft">
        <button type="button" className="pr-btn outline" onClick={onClose}>Cancel</button>
        <button type="button" className="pr-btn danger" disabled={!reason.trim()} onClick={() => onReject(reason.trim())}>Reject</button>
      </div>
    </Modal>
  );
}

export function CancelRequestModal({ amount, onConfirm, onClose }) {
  return (
    <Modal onClose={onClose} tone="danger">
      <h2 className="pr-title">Cancel this request?</h2>
      <p className="pr-sub">The request for <b className="mono">IDR {fmt2(amount)}</b> is withdrawn from its approvers. You can send a new one afterwards.</p>
      <div className="pr-ft">
        <button type="button" className="pr-btn outline" onClick={onClose}>Keep Request</button>
        <button type="button" className="pr-btn danger" onClick={onConfirm}>Cancel Request</button>
      </div>
    </Modal>
  );
}

// ── Toast ──────────────────────────────────────────────────────────────────
export function PrToast({ toast, onClose }) {
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [toast, onClose]);
  if (!toast) return null;
  return (
    <div className={`pr-toast ${toast.tone || "success"}`} role="status" key={toast.key}>
      <span className="pr-toast-ico">{toast.tone === "danger" ? ALERT : CHECK}</span>
      <div className="pr-toast-body">
        <b>{toast.title}</b>
        {toast.body && <span>{toast.body}</span>}
      </div>
      <button type="button" className="pr-toast-x" onClick={onClose} aria-label="Dismiss">{X}</button>
      <span className="pr-toast-bar" />
    </div>
  );
}
