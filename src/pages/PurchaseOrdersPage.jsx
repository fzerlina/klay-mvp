import { useMemo, useRef, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useBills } from "../state/BillsContext";
import { useVendors } from "../state/VendorsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { formatDate } from "../lib/format";
import {
  BILLING_LABEL, PO_STATUS_BADGE, PO_STATUS_LABEL, canSignPo, effectiveStatus, poBilling, poTotals,
} from "../lib/purchaseOrders";
import "./modules.css";
import "./invoices-ledger.css";
import "../components/journal-template-menu.css";
import "./purchase-orders.css";

// Payables › Purchase orders (prototype, 8 Dec 2026 — docs/research/purchase-order §6).
//
// Two status dimensions, side by side and never merged: the record's status
// (Draft → Waiting approval → Open → Closed / Cancelled) and how much of it is
// billed. Billed counts approved bills only; a bill still waiting approval
// shows as "awaiting" under the bar.

const fmtRp = (n) => Math.round(n || 0).toLocaleString("id-ID");

const TABS = [
  { k: "all", lbl: "All" },
  { k: "draft", lbl: "Draft" },
  { k: "pending", lbl: "Waiting approval" },
  { k: "open", lbl: "Open" },
  { k: "closed", lbl: "Closed" },
];

function NewPoButton({ disabled, onNew }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  return (
    <div className="jtm-split" ref={ref}>
      <button className="lg-btn-brand jtm-split-main" disabled={disabled} onClick={onNew}
        title={disabled ? "Your role can view purchase orders but not raise them" : "Raise a purchase order"}>
        <svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        New PO
      </button>
      <button className="lg-btn-brand jtm-split-caret" disabled={disabled} aria-label="More ways to start a PO" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 12 12"><path d="M3 4.5l3 3 3-3" /></svg>
      </button>
      {open && (
        <div className="lg-popover po-new-pop" role="menu">
          <div className="lg-popover-list">
            <button className="lg-popover-item" role="menuitem" onClick={() => { setOpen(false); onNew(); }}>Blank PO</button>
            <button className="lg-popover-item po-new-stub" role="menuitem" disabled>
              <span>From an approved request</span>
              <span className="po-soon">Comes with Purchase Requests</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function BillingCell({ b, status }) {
  if (status === "draft" || status === "pending" || status === "cancelled") return <span className="lg-cell-em-dash">—</span>;
  return (
    <div className="po-bill-cell" title={`Rp ${fmtRp(b.billed)} of Rp ${fmtRp(b.ordered)} billed (DPP)`}>
      <div className="po-bar"><span className={`po-bar-fill ${b.state}`} style={{ width: `${b.pct}%` }} /></div>
      <div className="po-bill-meta">
        <span>{BILLING_LABEL[b.state]}{b.state === "partial" ? ` · ${b.pct}%` : ""}</span>
        {b.awaiting > 0 && <span className="po-bill-await">+ Rp {fmtRp(b.awaiting)} awaiting</span>}
      </div>
    </div>
  );
}

export default function PurchaseOrdersPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { pos } = usePurchaseOrders();
  const { bills } = useBills();
  const { vendorById } = useVendors();
  const { user, hasCapability } = useCurrentUser();
  const [q, setQ] = useState("");
  const tab = params.get("tab") || "all";
  const canRaise = hasCapability("purchasing.transact");

  const rows = useMemo(() => pos.map((po) => {
    const billing = poBilling(po, bills);
    const status = effectiveStatus(po, billing);
    const signed = (po.approvals || []).filter((a) => a.round === po.round).length;
    return {
      po, billing, status, total: poTotals(po).total,
      vendorName: vendorById(po.vendor)?.name || po.vendor,
      signed, myTurn: canSignPo(po, user, hasCapability),
    };
  }), [pos, bills, vendorById, user, hasCapability]);

  const counts = useMemo(() => {
    const c = { all: rows.length };
    for (const r of rows) c[r.status] = (c[r.status] || 0) + 1;
    return c;
  }, [rows]);
  const mine = rows.filter((r) => r.myTurn).length;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows
      .filter((r) => tab === "all" || r.status === tab)
      .filter((r) => !needle || [r.po.poNo, r.vendorName, r.po.memo].some((s) => String(s || "").toLowerCase().includes(needle)))
      .sort((a, b) => (b.po.date || "").localeCompare(a.po.date || "") || b.po.poNo.localeCompare(a.po.poNo));
  }, [rows, tab, q]);

  // What's committed and not yet billed — open POs only.
  const committed = rows.filter((r) => r.status === "open").reduce((s, r) => s + r.billing.remaining, 0);

  return (
    <div className="lg-page">
      <div className="lg-scroll-container">
        <div className="lg-head lg-head-plain">
          <div className="lg-head-top">
            <div style={{ flex: 1, minWidth: 0 }}>
              <h1 className="lg-title">Purchase orders</h1>
            </div>
            <div className="lg-head-actions">
              <NewPoButton disabled={!canRaise} onNew={() => navigate("/purchase-orders/new")} />
            </div>
          </div>
        </div>

        <div className="lg-table-wrap">
          <div className="lg-card lg-table-po">
            <div className="bp-tabs-row">
              {TABS.map((t) => (
                <button key={t.k} className={`bp-tab${tab === t.k ? " active" : ""}`} onClick={() => setParams(t.k === "all" ? {} : { tab: t.k })}>
                  {t.lbl}
                  <span className="bp-tab-count">{counts[t.k] || 0}</span>
                  {t.k === "pending" && mine > 0 && <span className="po-mine" title="Waiting on your approval">{mine} for you</span>}
                </button>
              ))}
            </div>

            <div className="lg-filter-row">
              <label className="lg-search">
                <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search PO no., vendor or memo" aria-label="Search purchase orders" />
              </label>
            </div>

            <div className="lg-col-header">
              <div>PO no.</div>
              <div>Vendor</div>
              <div>PO date</div>
              <div title="When the vendor is to deliver">Delivery</div>
              <div style={{ textAlign: "right" }}>Total (Rp)</div>
              <div title="Approved bills against this PO, on DPP">Billed</div>
              <div>Status</div>
            </div>

            <div>
              {shown.length === 0 && <div className="lg-empty">No purchase orders here.</div>}
              {shown.map((r, i) => (
                <div key={r.po.id} className={`lg-row${i % 2 ? " alt" : ""}`} onClick={() => navigate(`/purchase-orders/${r.po.id}`)}>
                  <div className="lg-cell-no">{r.po.poNo}</div>
                  <div className="po-vendor-cell">
                    <div className="po-vendor-name">{r.vendorName}</div>
                    <div className="po-vendor-memo">{r.po.memo || "—"}</div>
                  </div>
                  <div className="lg-cell-date">{formatDate(r.po.date)}</div>
                  <div className="lg-cell-date">{r.po.deliveryDate ? formatDate(r.po.deliveryDate) : "—"}</div>
                  <div className="lg-cell-total"><span className="lg-cell-total-rp">Rp</span>{fmtRp(r.total)}</div>
                  <BillingCell b={r.billing} status={r.status} />
                  <div className="po-status-cell">
                    <span className={`badge badge-${PO_STATUS_BADGE[r.status]}`}>{PO_STATUS_LABEL[r.status]}</span>
                    {r.status === "pending" && (
                      <span className={`po-sub${r.myTurn ? " mine" : ""}`}>{r.myTurn ? "Your approval" : `${r.signed} of ${r.po.required} approved`}</span>
                    )}
                    {r.status === "draft" && r.po.rejection && <span className="po-sub warn">Rejected — see note</span>}
                    {r.status === "closed" && r.po.status === "closed" && r.billing.state !== "full" && <span className="po-sub">Closed short</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="lg-footer">
        <div className="lg-footer-left">
          <span>Showing <span className="lg-footer-num">{shown.length}</span> purchase orders</span>
        </div>
        <div className="lg-footer-right">
          <span className="lg-footer-lbl" title="What open POs still commit — ordered, not yet billed (DPP)">Committed, not yet billed</span>
          <span className="lg-footer-total">Rp {fmtRp(committed)}</span>
        </div>
      </div>
    </div>
  );
}
