// A bill's Payment tab — production design (Figma "Payment - Bank Recon").
//
//   Needs Your Attention  payment exceptions (blocking / need review / advisory)
//   Summary cards         Total Amount · Total Paid · Outstanding (pending
//                         approval / ready to record / not requested yet)
//   Payment Request       the open request with its approvers, the last
//                         approver's suggestion, and the request history
//   Payment History       every payment recorded, with its journal entry
//
// The actions (Request / Approve / Reject / Record) live in the page's footer.

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Avatar, fmt2 } from "./PaymentRequestModals";
import { REQUEST_STATUS_META, approvedCount } from "../lib/paymentRequests";
import { PAYMENT_METHOD_BY_KEY } from "../lib/paymentBreakdown";
import { bankAccountById } from "../data/seed/bankAccounts";
import { formatDateEn } from "../lib/format";
import "./payment-requests.css";

const TIER = {
  blocking: { label: "Blocking", cls: "blocking" },
  review: { label: "Need Review", cls: "review" },
  advisory: { label: "Advisory", cls: "advisory" },
};
const HELP = {
  total: "The bill total, as posted.",
  paid: "Everything recorded against this bill so far, deductions included.",
  outstanding: "What is still owed on the bill.",
  pending: "Requested and waiting for its approvers.",
  ready: "Approved and waiting to be recorded.",
  notyet: "Not in any request yet.",
};
const Q = ({ k }) => <span className="bpt-q" title={HELP[k]}>?</span>;
const CHEV = <svg viewBox="0 0 16 16" aria-hidden><path d="M4 6l4 4 4-4" /></svg>;
const CHECK = <svg viewBox="0 0 16 16" aria-hidden><path d="M3.5 8.5l3 3 6-7" /></svg>;
const FILE = <svg viewBox="0 0 16 16" aria-hidden><path d="M9.5 2H4.5A1.5 1.5 0 003 3.5v9A1.5 1.5 0 004.5 14h7a1.5 1.5 0 001.5-1.5V5.5z" /><path d="M9.5 2v3.5H13" /></svg>;

const STEP_STATUS = {
  approved: { label: "Approved", cls: "ok" },
  rejected: { label: "Rejected", cls: "bad" },
  waiting: { label: "Waiting", cls: "muted" },
  turn: { label: "Awaiting Approval", cls: "wait" },
};

function Exceptions({ flags, acks, canResolve, onResolve, onGoVendor }) {
  const [collapsed, setCollapsed] = useState(false);
  if (!flags.length) return null;
  const order = { blocking: 0, review: 1, advisory: 2 };
  const list = [...flags].sort((a, b) => order[a.tier] - order[b.tier]);
  const open = list.filter((f) => f.tier === "blocking" || !acks[f.key]).length;
  return (
    <section className="bdx-attn" aria-label="Needs your attention">
      <button type="button" className="bdx-attn-head" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>
        <svg className="bdx-attn-ico" viewBox="0 0 20 20" aria-hidden><path d="M10 3l7.5 13h-15z" /><path d="M10 8.5v3.5M10 14.3v.2" /></svg>
        <span className="bdx-attn-title">Needs Your Attention</span>
        <span className="bdx-attn-count">{open} open</span>
        <svg className={`bdx-attn-chev${collapsed ? " folded" : ""}`} viewBox="0 0 16 16" aria-hidden><path d="M4 10l4-4 4 4" /></svg>
      </button>
      {!collapsed && (
        <div className="bdx-attn-list">
          {list.map((f) => {
            const t = TIER[f.tier] || TIER.review;
            const done = f.tier !== "blocking" && acks[f.key];
            return (
              <div key={f.key} className={`bdx-attn-item ${t.cls}${done ? " resolved" : ""}`}>
                <div className="bdx-attn-body">
                  <div className="bdx-attn-line">
                    <span className={`bdx-sev ${t.cls}`}>{t.label}</span>
                    <span className="bdx-attn-label">{f.label}</span>
                  </div>
                  <div className="bdx-attn-msg">{f.detail}</div>
                </div>
                <div className="bdx-attn-acts">
                  {f.tier === "blocking" ? (
                    onGoVendor && <button type="button" className="bdx-btn outline sm" onClick={onGoVendor}>Go to Vendor</button>
                  ) : done ? (
                    <span className="bdx-attn-done">Resolved by {done.by}</span>
                  ) : canResolve ? (
                    <button type="button" className="bdx-btn outline sm" onClick={() => onResolve(f.key)}>{CHECK}Resolve</button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function SummaryCards({ amounts, bill }) {
  return (
    <div className="bpt-cards">
      <div className="bpt-card">
        <div className="bpt-card-lbl">Total Amount <Q k="total" /></div>
        <div className="bpt-card-val">IDR {fmt2(amounts.total)}</div>
        <div className="bpt-card-sub">Due {formatDateEn(bill.due)}</div>
      </div>
      <div className="bpt-card">
        <div className="bpt-card-lbl">Total Paid <Q k="paid" /></div>
        <div className="bpt-card-val">IDR {fmt2(amounts.paid)}</div>
        <div className="bpt-card-sub">{amounts.payments} payment{amounts.payments === 1 ? "" : "s"} recorded</div>
      </div>
      <div className="bpt-card">
        <div className="bpt-card-lbl">Outstanding <Q k="outstanding" /></div>
        <div className="bpt-card-val">IDR {fmt2(amounts.outstanding)}</div>
        <div className="bpt-split">
          <span>Pending approval <Q k="pending" /></span><b>IDR {fmt2(amounts.pending)}</b>
          <span>Ready to record <Q k="ready" /></span><b>IDR {fmt2(amounts.ready)}</b>
          <span>Not requested yet <Q k="notyet" /></span><b>IDR {fmt2(amounts.notRequested)}</b>
        </div>
      </div>
    </div>
  );
}

function ApproverSteps({ request }) {
  const turnIdx = request.status === "pending"
    ? (request.order === "in" ? request.approvers.findIndex((x) => x.status === "waiting") : -2)
    : -1;
  return (
    <ol className={`bpt-steps ${request.order}`}>
      {request.approvers.map((p, i) => {
        const key = p.status === "waiting" && (turnIdx === i || turnIdx === -2) ? "turn" : p.status;
        const s = STEP_STATUS[key];
        return (
          <li key={p.id || p.name} className={p.status}>
            <Avatar id={p.id} name={p.name} size={32} />
            <span className="bpt-step-who">
              <b>{p.name}</b>
              <small>{p.role}{p.at && p.status !== "waiting" ? ` • ${p.status === "approved" ? "Approved" : "Rejected"} ${formatDateEn(p.at)}` : ""}</small>
              {p.note && <small className="bpt-step-note">“{p.note}”</small>}
            </span>
            <span className={`bpt-dot ${s.cls}`}>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function RequestSection({ detail }) {
  const active = detail?.active || null;
  const [open, setOpen] = useState(true);
  const history = [
    ...(detail?.requests || []),
    ...(active && active.status === "approved" ? [{ ...active, status: "approved", current: true }] : []),
  ].reverse();
  const suggestion = detail?.suggestion;
  const done = active ? approvedCount(active) : 0;
  const total = active ? active.approvers.length : 0;
  return (
    <section className="bdx-card bpt-section">
      <h2 className="bdx-card-title">Payment Request</h2>
      <p className="bpt-sub">Amounts sent for approval before they're paid, one round at a time.</p>

      {active && (
        <div className={`bpt-active${open ? " open" : ""}`}>
          <button type="button" className="bpt-active-hd" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            <span>
              <b className="mono">IDR {fmt2(active.status === "approved" ? active.amount - (active.recorded || 0) : active.amount)}</b>
              {active.status === "approved"
                ? (active.recorded ? ` of IDR ${fmt2(active.amount)} approved is still waiting to be recorded` : " was approved and waiting to be recorded")
                : " is waiting for approval"}
            </span>
            <span className={`bpt-progress ${done === total ? "ok" : "wait"}`}>{done}/{total} approved</span>
            <span className={`bpt-chev${open ? " up" : ""}`}>{CHEV}</span>
          </button>
          {open && total > 0 && <ApproverSteps request={active} />}
        </div>
      )}

      {suggestion && (
        <div className="bpt-suggest">
          <b>Suggested next request</b>
          <span>{suggestion.by}: Request <span className="mono">IDR {fmt2(suggestion.amount)}</span> by {formatDateEn(suggestion.date)}.</span>
        </div>
      )}

      <div className="bdx-table-box">
        <div className="bdx-table-scroll">
          <table className="bdx-table bpt-table">
            <thead>
              <tr>
                <th>Requested By</th>
                <th>Request Date</th>
                <th className="r">Request Amount (IDR)</th>
                <th>Approvals</th>
                <th>Request Status</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr><td colSpan={5} className="bpt-empty">
                  <div className="bpt-empty-t">No request history yet</div>
                  <div className="bpt-empty-s">Requests that are approved, rejected or canceled will show up here.</div>
                </td></tr>
              ) : history.map((r) => {
                const meta = r.status === "approved" && !r.current ? REQUEST_STATUS_META.recorded : REQUEST_STATUS_META[r.status];
                return (
                  <tr key={r.id}>
                    <td><div>{r.requestedBy}</div><div className="bpt-muted">{r.requestedRole || ""}</div></td>
                    <td>{formatDateEn(r.requestedAt)}</td>
                    <td className="r mono">{fmt2(r.amount)}</td>
                    <td>
                      {r.approvers.length === 0 ? <span className="bpt-muted">No approval needed</span> : r.approvers.map((p) => (
                        <div key={p.name} className="bpt-appr-line">
                          {p.name} <span className={`bpt-appr ${p.status}`}>· {p.status === "approved" ? `Approved (${formatDateEn(p.at)})` : p.status === "rejected" ? `Rejected (${formatDateEn(p.at)})` : "Not reached"}</span>
                        </div>
                      ))}
                      {r.reason && <div className="bpt-reason">Reason: {r.reason}</div>}
                    </td>
                    <td>
                      <span className={`bdx-pill ${meta.tone}`}>{meta.label}</span>
                      {r.released > 0 && <div className="bpt-muted bpt-small">IDR {fmt2(r.released)} released</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function HistorySection({ bill, detail, payKey }) {
  const navigate = useNavigate();
  const rows = (detail?.history || []).length
    ? detail.history.map((h, i) => ({
      key: `h${i}`,
      je: h.je_number,
      at: h.at,
      method: PAYMENT_METHOD_BY_KEY[h.breakdown?.method]?.label || "-",
      source: bankAccountById(h.breakdown?.sourceAccountId),
      by: h.by,
      amount: h.cleared,
      receipt: h.receipt || null,
      unapproved: h.unapproved,
    }))
    : (bill.audit || []).filter((a) => a.type === "paid").map((a, i) => ({
      key: `a${i}`, je: null, at: a.date, method: "-", source: null, by: a.by, amount: null, receipt: null, note: a.action,
    }));
  const pill = { unpaid: ["draft", "Unpaid"], partial: ["review", "Partial Paid"], paid: ["posted", "Paid"] }[payKey];
  return (
    <section className="bdx-card bpt-section">
      <div className="bpt-hd-row">
        <h2 className="bdx-card-title">Payment History</h2>
        <span className={`bdx-pill lg ${pill[0]}`}>{pill[1]}</span>
      </div>
      <p className="bpt-sub">Every payment recorded here, with its journal entry.</p>
      <div className="bdx-table-box">
        <div className="bdx-table-scroll">
          <table className="bdx-table bpt-table">
            <thead>
              <tr>
                <th>Journal ID</th>
                <th>Payment Date</th>
                <th>Method</th>
                <th>Company Bank Account</th>
                <th>Recorded By</th>
                <th className="r">Payment Amount (IDR)</th>
                <th>Transfer Receipt</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={7} className="bpt-empty">
                  <div className="bpt-empty-t">No payment history yet</div>
                  <div className="bpt-empty-s">Payments will appear here once recorded.</div>
                </td></tr>
              ) : rows.map((r) => (
                <tr key={r.key}>
                  <td className="mono">
                    {r.je ? <button type="button" className="bpt-link mono" onClick={() => navigate(`/journal-entry?je=${r.je}`)}>{r.je}</button> : "-"}
                    {r.unapproved && <div className="bpt-tag">From bank statement</div>}
                  </td>
                  <td>{formatDateEn(r.at)}</td>
                  <td>{r.method}</td>
                  <td>{r.source ? <>{r.source.bank} · <span className="mono">{r.source.number}</span></> : "-"}</td>
                  <td>{r.by || "-"}</td>
                  <td className="r mono">{r.amount != null ? fmt2(r.amount) : <span className="bpt-muted" title={r.note}>See audit</span>}</td>
                  <td>{r.receipt ? <span className="bpt-file">{FILE}{r.receipt.name}</span> : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

export default function BillPaymentTab({ bill, detail, amounts, payKey, flags, acks, canResolve, onResolve, onGoVendor }) {
  return (
    <div className="bpt">
      {payKey !== "paid" && <Exceptions flags={flags} acks={acks} canResolve={canResolve} onResolve={onResolve} onGoVendor={onGoVendor} />}
      <SummaryCards amounts={amounts} bill={bill} />
      <RequestSection detail={detail} />
      <HistorySection bill={bill} detail={detail} payKey={payKey} />
    </div>
  );
}
