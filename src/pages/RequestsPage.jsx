import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useRequests } from "../state/RequestsContext";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { usePayments } from "../state/PaymentsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { formatDateEn } from "../lib/format";
import {
  REQUEST_STATUS, STATUS_LABEL, STATUS_PILL, REQUEST_TYPE_LABEL, canSignRequest, requestProgress, requestTotal, orderingState,
} from "../lib/requests";
import "./modules.css";
import "./invoices-ledger.css";
import "./bills-list.css";
import "./invoice-create.css"; // the choice popup (shared with Create Invoice / Create PO)
import "./purchase-orders.css";
import "./requests.css";

// Requests (12 Dec 2026 draft — docs/research/purchase-expense-request §7).
// One list for both record types. Everyone sees their own requests; the tabs
// add what's waiting on this person: approving (named approvers), ordering
// (purchasing) and posting (Finance). Same layout as the Bills / PO lists.

const fmtIdr = (n) => Number(n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (d) => { const s = formatDateEn(d); return /^\d\s/.test(s) ? "0" + s : s; };

function useClickOutside(ref, onClose) {
  useEffect(() => {
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [ref, onClose]);
}

// New request: the one front door. Purchase or Expense, then its own form.
export function NewRequestChoice({ onPick, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="choice-box ic-choice rq-choice" role="dialog" aria-modal="true" aria-labelledby="rq-choice-title" onClick={(e) => e.stopPropagation()}>
        <div className="choice-head">
          <div className="choice-title" id="rq-choice-title">New Request</div>
          <button type="button" className="choice-close" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
        <div className="method-cards">
          <button type="button" className="method-card" onClick={() => onPick("purchase")}>
            <div className="method-icon manual">
              <svg viewBox="0 0 24 24"><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 11.5a2 2 0 002 1.5h8.6a2 2 0 002-1.6L22 7H6"/></svg>
            </div>
            <div className="method-title">Purchase</div>
            <div className="method-sub">Ask to buy something. Once it's approved, purchasing raises the PO with the vendor.</div>
            <span className="method-tag man">Becomes a PO</span>
          </button>
          <button type="button" className="method-card" onClick={() => onPick("expense")}>
            <div className="method-icon upload">
              <svg viewBox="0 0 24 24"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/></svg>
            </div>
            <div className="method-title">Expense</div>
            <div className="method-sub">Claim back what you paid yourself, or record what was paid from petty cash. Add the receipt.</div>
            <span className="method-tag ai">
              <svg viewBox="0 0 24 24" aria-hidden><path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z"/></svg>
              Receipts read by Klay AI
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

function RowMenu({ row, onClose, onAction }) {
  const ref = useRef(null);
  useClickOutside(ref, onClose);
  return (
    <div className="bl-menu bl-row-menu" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="bl-menu-item" onClick={() => onAction("view", row)}>View request</button>
      {row.mine && row.req.status === "draft" && <button type="button" className="bl-menu-item" onClick={() => onAction("edit", row)}>Edit</button>}
      {(row.myTurn || row.toPost) && <button type="button" className="bl-menu-item" onClick={() => onAction("approve", row)}>{row.toPost ? "Approve & Post" : "Approve"}</button>}
      {row.canOrder && <button type="button" className="bl-menu-item" onClick={() => onAction("po", row)}>Create PO</button>}
    </div>
  );
}

// Status tabs = the request status (lib/requests REQUEST_STATUS); the Status
// column shows the same name, and the line under it the detail (13 Dec 2026).
// An expense waiting on Finance is still Waiting Approval; once posted it's
// Approved (to pay) until it's paid.
const STATUS_TABS = [
  { k: "all", lbl: "All", of: [] },
  { k: "draft", lbl: "Draft", of: ["draft"] },
  { k: "pending", lbl: "Waiting Approval", of: ["pending"] },
  { k: "approved", lbl: "Approved", of: ["approved"] },
  { k: "completed", lbl: "Completed", of: ["completed"] },
  { k: "rejected", lbl: "Rejected", of: ["rejected", "cancelled"] },
];

export default function RequestsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { requests, approveRequest, postExpenseJournal, jeFor } = useRequests();
  const { pos } = usePurchaseOrders();
  const { payments } = usePayments();
  const { user, hasCapability } = useCurrentUser();
  const canOrder = hasCapability("purchasing.transact");
  const canPost = hasCapability("gl.post");
  const isFinance = canPost || hasCapability("ap.approve") || hasCapability("purchasing.approve");

  const [choiceOpen, setChoiceOpen] = useState(false);
  const [q, setQ] = useState("");
  const [type, setType] = useState("all");
  const [checked, setChecked] = useState(() => new Set());
  const [menuFor, setMenuFor] = useState(null);
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(""), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const rows = useMemo(() => requests.map((req) => {
    const je = jeFor(req);
    const progress = requestProgress(req, { pos, je, paidSoFar: je ? payments[je.je_number]?.paidSoFar || 0 : 0 });
    const signed = (req.approvals || []).filter((a) => a.round === req.round).length;
    const ordering = req.type === "purchase" && (req.status === "approved" || req.status === "closed") ? orderingState(req, pos) : null;
    return {
      id: req.id, req, progress, status: REQUEST_STATUS[progress], total: requestTotal(req), je,
      mine: req.requester?.id === user.id,
      myTurn: canSignRequest(req, user),
      signed,
      ordering,
      canOrder: canOrder && req.type === "purchase" && req.status === "approved" && progress !== "ordered",
      toPost: canPost && req.type === "expense" && progress === "toPost" && req.requester?.id !== user.id,
    };
  }), [requests, pos, payments, jeFor, user, canOrder, canPost]);

  // Who sees what: Finance sees every request; anyone else sees their own and
  // the ones waiting on them (to approve, order or post).
  const visible = useMemo(
    () => (isFinance ? rows : rows.filter((r) => r.mine || r.myTurn || r.canOrder || r.toPost)),
    [rows, isFinance],
  );
  // Tabs name the request's status, All first (as on the PO list). What waits
  // on this person is the "Mine / My approval" filter, not a tab (13 Dec 2026).
  const tabs = useMemo(() => STATUS_TABS.map((t) => ({ ...t, n: t.k === "all" ? visible.length : visible.filter((r) => t.of.includes(r.status)).length })), [visible]);
  const defaultTab = "all";
  const tab = params.get("tab") && tabs.some((t) => t.k === params.get("tab")) ? params.get("tab") : defaultTab;
  const tabDef = tabs.find((t) => t.k === tab);
  const [who, setWho] = useState("anyone");

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return visible
      .filter((r) => tab === "all" || tabDef?.of.includes(r.status))
      .filter((r) => (who === "mine" ? r.mine : who === "me" ? r.myTurn || r.canOrder || r.toPost : true))
      .filter((r) => type === "all" || r.req.type === type)
      .filter((r) => !needle || [r.req.no, r.req.purpose, r.req.requester?.name, ...(r.req.lines || []).map((l) => l.desc || l.merchant)].some((s) => String(s || "").toLowerCase().includes(needle)))
      .sort((a, b) => (b.req.date || "").localeCompare(a.req.date || "") || b.req.no.localeCompare(a.req.no));
  }, [visible, tab, tabDef, who, type, q]);

  const selectedRows = rows.filter((r) => checked.has(r.id));
  // Finance's stage counts too: approving an expense waiting on Finance posts its journal.
  const approvable = selectedRows.filter((r) => r.myTurn || r.toPost);
  const approveOne = (r) => (r.toPost ? postExpenseJournal(r.id, user.name) : approveRequest(r.id, user.name));
  const selectedTotal = selectedRows.reduce((s, r) => s + r.total, 0);
  const shownTotal = shown.reduce((s, r) => s + r.total, 0);
  const allOn = shown.length > 0 && shown.every((r) => checked.has(r.id));
  const someOn = shown.some((r) => checked.has(r.id));
  const toggleAll = () => setChecked((s) => { const n = new Set(s); if (allOn) shown.forEach((r) => n.delete(r.id)); else shown.forEach((r) => n.add(r.id)); return n; });
  const toggleOne = (id) => setChecked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const onAction = (kind, r) => {
    setMenuFor(null);
    if (kind === "view") navigate(`/requests/${r.id}`);
    if (kind === "edit") navigate(`/requests/${r.id}/edit`);
    if (kind === "po") navigate(`/purchase-orders/new?request=${r.id}`);
    if (kind === "approve") { approveOne(r); setToast(r.toPost ? `Approved and posted ${r.req.no}` : `Approved ${r.req.no}`); }
  };
  const approveSelected = () => {
    approvable.forEach(approveOne);
    setToast(`Approved ${approvable.length} request${approvable.length === 1 ? "" : "s"}${approvable.length < selectedRows.length ? ` · ${selectedRows.length - approvable.length} skipped (not yours to approve)` : ""}`);
    setChecked(new Set());
  };

  // The detail under the status: whose turn, or how far it got.
  const sub = (r) => {
    const p = r.progress;
    const nPo = r.ordering?.pos.length || 0;
    const pos = nPo ? ` · ${nPo} PO${nPo === 1 ? "" : "s"}` : "";
    if (p === "sentBack") return <span className="pol-sub warn">• {r.mine ? "Sent back — change it and submit again" : `Sent back by ${r.req.sentBack?.by}`}</span>;
    if (p === "pending") return <span className={`pol-sub${r.myTurn ? " mine" : ""}`}>{r.myTurn ? "• Your approval" : `• ${r.signed} of ${r.req.required} approved`}</span>;
    if (p === "toPost") return <span className={`pol-sub${r.toPost ? " mine" : ""}`}>• {r.toPost ? "Your approval · Finance" : "Waiting on Finance"}</span>;
    if (p === "toOrder") return <span className={`pol-sub${r.canOrder ? " mine" : ""}`}>• To order</span>;
    if (p === "partial") return <span className={`pol-sub${r.canOrder ? " mine" : ""}`}>• Partially ordered{pos}</span>;
    if (p === "ordered") return <span className="pol-sub">• Ordered{pos}</span>;
    if (p === "closed") return <span className="pol-sub">• Closed{pos}</span>;
    if (p === "posted") return <span className="pol-sub await">• To pay · on the Payment list</span>;
    if (p === "paid") return <span className="pol-sub">• Paid{r.req.paidBy === "petty" ? " from petty cash" : ""}</span>;
    if (p === "rejected") return <span className="pol-sub warn">• by {r.req.rejection?.by}</span>;
    if (p === "cancelled") return <span className="pol-sub">• Withdrawn by {r.req.requester?.name}</span>;
    return null;
  };

  return (
    <div className="lg-page bl-page pol-page rq-page">
      <div className="lg-scroll-container">
        <div className="bl-head">
          <div>
            <h1 className="bl-title">Requests</h1>
            <p className="bl-sub">Ask to buy something, or claim back what you paid. Approved purchases become POs; approved expenses are booked and paid.</p>
          </div>
          <button type="button" className="bl-btn primary" onClick={() => setChoiceOpen(true)}>
            <svg viewBox="0 0 16 16" aria-hidden><path d="M8 3v10M3 8h10"/></svg>
            New Request
          </button>
        </div>

        <div className="bl-tabs" role="tablist">
          {tabs.map((t) => (
            <button type="button" role="tab" aria-selected={tab === t.k} key={t.k} className={`bl-tab${tab === t.k ? " active" : ""}`}
              onClick={() => { setChecked(new Set()); setParams(t.k === defaultTab ? {} : { tab: t.k }); }}>
              {t.lbl}
              <span className="bl-tab-count">{t.n}</span>
            </button>
          ))}
        </div>

        <div className="bl-body">
          <div className="bl-toolbar">
            <div className="bl-search">
              <svg viewBox="0 0 14 14" aria-hidden><circle cx="6" cy="6" r="4"/><path d="M9 9l3 3"/></svg>
              <input placeholder="Search request number, purpose, requester, item or merchant" aria-label="Search requests" value={q} onChange={(e) => setQ(e.target.value)} />
              {q && <button type="button" className="bl-search-x" onClick={() => setQ("")} aria-label="Clear search">×</button>}
            </div>
            <div className="bl-toolbar-right">
              <div className="bl-chips rq-filters" role="group" aria-label="Whose requests">
                {[["anyone", "Everyone"], ["mine", "Mine"], ["me", "Waiting on me"]].map(([k, lbl]) => (
                  <button type="button" key={k} aria-pressed={who === k} className={`bl-chip${who === k ? " on" : ""}`} onClick={() => { setChecked(new Set()); setWho(k); }}>{lbl}</button>
                ))}
              </div>
              <div className="bl-chips rq-filters" role="group" aria-label="Request type">
                {[["all", "All types"], ["purchase", "Purchase"], ["expense", "Expense"]].map(([k, lbl]) => (
                  <button type="button" key={k} aria-pressed={type === k} className={`bl-chip${type === k ? " on" : ""}`} onClick={() => setType(k)}>{lbl}</button>
                ))}
              </div>
            </div>
          </div>

          <div className="bl-table-card">
            <div className="bl-table-scroll">
              <div className="bl-grid bl-thead" role="row">
                <div className="bl-c-check">
                  <input type="checkbox" className="bl-check" aria-label="Select all requests" checked={allOn}
                    ref={(el) => { if (el) el.indeterminate = someOn && !allOn; }} onChange={toggleAll} disabled={shown.length === 0} />
                </div>
                <div>Request No.</div>
                <div>Requester / Purpose</div>
                <div>Date</div>
                <div>Status</div>
                <div className="bl-c-total">Total (IDR)</div>
                <div className="bl-c-action">Action</div>
              </div>
              {shown.length === 0 ? (
                <div className="bl-empty">
                  <div className="bl-empty-t">{q.trim() ? `No results for "${q.trim()}"` : who === "me" ? "Nothing waiting on you" : tab === "all" ? "No requests yet" : `No ${tabDef?.lbl.toLowerCase()} requests`}</div>
                  <div className="bl-empty-s">{tab === "all" && who !== "me" ? "Raise a request to buy something or to claim back what you paid." : "Requests show here when they reach this status."}</div>
                </div>
              ) : shown.map((r) => (
                <div key={r.id} className="bl-row-wrap">
                  <div className={`bl-grid bl-row${checked.has(r.id) ? " checked" : ""}`} role="row" onClick={() => navigate(`/requests/${r.id}`)}>
                    <div className="bl-c-check" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" className="bl-check" aria-label={`Select ${r.req.no}`} checked={checked.has(r.id)} onChange={() => toggleOne(r.id)} />
                    </div>
                    <div className="bl-c-id">
                      <span className="bl-id">{r.req.no}</span>
                      <div><span className={`rq-type ${r.req.type}`}>{REQUEST_TYPE_LABEL[r.req.type]}</span></div>
                    </div>
                    <div className="bl-c-vendor">
                      <span className="rq-who">{r.req.requester?.name}{r.mine ? " (you)" : ""}</span>
                      <span className="pol-memo" title={r.req.purpose}>{r.req.purpose || "-"}</span>
                    </div>
                    <div className="bl-c-date">{fmtDate(r.req.date)}</div>
                    <div className="bl-c-status">
                      <span className={`bl-pill ${STATUS_PILL[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                      {sub(r)}
                    </div>
                    <div className="bl-c-total">{fmtIdr(r.total)}</div>
                    <div className="bl-c-action">
                      <button type="button" className="bl-more" aria-label={`Actions for ${r.req.no}`} aria-haspopup="menu" aria-expanded={menuFor === r.id}
                        onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === r.id ? null : r.id); }}>
                        <svg viewBox="0 0 16 16" aria-hidden><circle cx="3.5" cy="8" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="12.5" cy="8" r="1.3"/></svg>
                      </button>
                    </div>
                  </div>
                  {menuFor === r.id && <RowMenu row={r} onClose={() => setMenuFor(null)} onAction={onAction} />}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="bl-footer">
        <div className="bl-footer-left">
          {checked.size > 0 && (
            <>
              <span><b className="bl-num">{checked.size}</b> Selected</span>
              <button type="button" className="bl-fbtn" onClick={() => setChecked(new Set())}>
                <svg viewBox="0 0 14 14" aria-hidden><path d="M4 4l6 6M10 4l-6 6"/></svg>Clear
              </button>
            </>
          )}
          <span className="bl-footer-showing">Showing <b className="bl-num">{shown.length}</b> requests</span>
        </div>
        <div className="bl-footer-right">
          <span className="bl-footer-lbl">{checked.size > 0 ? "Subtotal selected" : "Total shown"}</span>
          <span className="bl-footer-total">IDR {fmtIdr(checked.size > 0 ? selectedTotal : shownTotal)}</span>
          {checked.size > 0 && approvable.length > 0 && (
            <button type="button" className="bl-fbtn light" onClick={approveSelected}>
              <svg viewBox="0 0 14 14" aria-hidden><path d="M3 7.5l2.5 2.5L11 4.5"/></svg>
              Approve Requests ({approvable.length})
            </button>
          )}
        </div>
      </div>

      {choiceOpen && <NewRequestChoice onClose={() => setChoiceOpen(false)} onPick={(t) => { setChoiceOpen(false); navigate(`/requests/new?type=${t}`); }} />}
      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
