import { useMemo, useRef, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useBills } from "../state/BillsContext";
import { useVendors } from "../state/VendorsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { formatDateEn } from "../lib/format";
import { TODAY } from "../lib/clock";
import {
  BILLING_LABEL, PO_PROGRESS_LABEL, canSignPo, effectiveStatus, poBilling, poProgress, poTotals,
} from "../lib/purchaseOrders";
import { billMatchState } from "../lib/poMatching";
import { useRequests } from "../state/RequestsContext";
import { orderingState, requestHeadroom } from "../lib/requests";
import "./modules.css";
import "./invoices-ledger.css";
import "./bills-list.css";
import "./invoice-create.css"; // Create PO choice popup (shared with Create Invoice)
import "./purchase-orders.css";

// Payables › Purchase orders (prototype, 8 Dec 2026 — docs/research/purchase-order §6).
// 9 Dec 2026: same pattern and layout as the Bills list (production AP design):
// header + subtitle, tabs, search / Filter drawer / Sort, grid table with
// selection, pagination and the dark footer.
//
// 12 Dec 2026 (SME): one status, like paid / partially paid on bills — Draft,
// Waiting approval, then Not billed → Partially billed → Fully billed, or
// Closed when purchasing closes it short. Tabs still group by stage (Open =
// approved and still billing). Billed counts approved bills only; a bill
// still waiting approval shows as "awaiting" under the bar.

const fmtIdr = (n) => Number(n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatDate = (input) => { const s = formatDateEn(input); return /^\d\s/.test(s) ? "0" + s : s; };
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const TODAY_ISO = isoDay(TODAY);

const TABS = [
  { k: "all", lbl: "All" },
  { k: "draft", lbl: "Draft" },
  { k: "pending", lbl: "Waiting Approval" },
  { k: "open", lbl: "Open" },
  { k: "closed", lbl: "Closed" },
];
// The approver's own view: what's waiting on them first.
const REVIEWER_TABS = ["pending", "open", "closed"];

const PROGRESS_PILL = { draft: "draft", pending: "review", none: "approved", partial: "approved", full: "posted", short: "closed", cancelled: "cancelled" };

const SORT_LABELS = {
  "date-desc": "Newest first",
  "date-asc": "Oldest first",
  "delivery-asc": "Delivery soonest",
  "total-desc": "Highest amount",
  "total-asc": "Lowest amount",
  "vendor-asc": "Vendor A-Z",
  "vendor-desc": "Vendor Z-A",
};

const EMPTY_FILTERS = { vendors: new Set(), billing: new Set(), minAmount: "", maxAmount: "", dateField: "date", dateMode: "range", dateFrom: "", dateTo: "" };
const isEmptyFilter = (f) => f.vendors.size === 0 && f.billing.size === 0 && f.minAmount === "" && f.maxAmount === "" && f.dateFrom === "" && f.dateTo === "";
const filterCountOf = (f) => (f.vendors.size ? 1 : 0) + (f.billing.size ? 1 : 0) + (f.minAmount !== "" || f.maxAmount !== "" ? 1 : 0) + (f.dateFrom || f.dateTo ? 1 : 0);

function useClickOutside(ref, onClose) {
  useEffect(() => {
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [ref, onClose]);
}

// Create PO (13 Dec 2026): first say whether the PO is for a purchase
// request — Yes (pick one of the approved requests still to order) or No
// (raise it directly). Picking a request opens Klay's PO template filled in
// from it — within the request it's approved on submit. No request → the same
// two ways as Create Invoice: upload a PO raised elsewhere, or the template.
const ICO_REQ = <svg viewBox="0 0 24 24"><path d="M9 4h6v3H9z"/><path d="M15 5.5h2a2 2 0 0 1 2 2V19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2h2"/><path d="M9 12h6M9 16h4"/></svg>;
const ICO_DIRECT = <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>;

function CreatePoChoice({ onPick, onClose, toOrder = [] }) {
  // "pr" → has a request? · "pick" → which request (opens the template)
  // · "how" → no request: upload or template
  const [step, setStep] = useState("pr");
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div className="choice-box ic-choice pol-choice" role="dialog" aria-modal="true" aria-labelledby="pol-choice-title" onClick={(e) => e.stopPropagation()}>
        <div className="choice-head">
          <div>
            <div className="choice-title" id="pol-choice-title">Create Purchase Order</div>
            <div className="pol-choice-step">
              {step === "pr" ? "Is this PO for a purchase request?" : step === "pick" ? "Which purchase request? The PO template opens filled in from it." : "No purchase request"}
            </div>
          </div>
          <button type="button" className="choice-close" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        {step === "pr" && (
          <div className="method-cards">
            <button type="button" className="method-card" disabled={toOrder.length === 0} onClick={() => setStep("pick")}>
              <div className="method-icon upload">{ICO_REQ}</div>
              <div className="method-title">Yes, from a request</div>
              <div className="method-sub">{toOrder.length
                ? "Pick the approved request. The PO comes filled in, and within the request it's approved on submit."
                : "No approved purchase requests are waiting to be ordered."}</div>
              <span className="method-tag ai">{toOrder.length} to order</span>
            </button>
            <button type="button" className="method-card" onClick={() => setStep("how")}>
              <div className="method-icon manual">{ICO_DIRECT}</div>
              <div className="method-title">No purchase request</div>
              <div className="method-sub">Raise the PO directly. It goes through PO approval.</div>
              <span className="method-tag man">Direct PO</span>
            </button>
          </div>
        )}

        {step === "pick" && (
          <div className="pol-req-pick" role="list" aria-label="Approved purchase requests">
            {toOrder.map((r) => (
              <button type="button" role="listitem" key={r.id} className="pol-req-row" onClick={() => onPick("template", r.id)}>
                <span className="pol-req-no">{r.no}</span>
                <span className="pol-req-what"><strong>{r.purpose}</strong><small>{r.requester.name} · {r.dept}{r.state === "partial" ? " · part ordered" : ""}</small></span>
                <span className="pol-req-amt">IDR {r.left.toLocaleString("id-ID")}<small>left to order</small></span>
              </button>
            ))}
          </div>
        )}

        {step === "how" && (
          <div className="method-cards">
            <button type="button" className="method-card" onClick={() => onPick("upload")}>
              <div className="method-icon upload">
                <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              </div>
              <div className="method-title">Upload existing PDF</div>
              <div className="method-sub">Already raised the PO elsewhere? Upload the PDF. Klay reads it and records it with the next PO number.</div>
              <span className="method-tag ai">
                <svg viewBox="0 0 24 24" aria-hidden><path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z"/></svg>
                Read by Klay AI
              </span>
            </button>
            <button type="button" className="method-card" onClick={() => onPick("template")}>
              <div className="method-icon manual">
                <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>
              </div>
              <div className="method-title">Create PDF from the template</div>
              <div className="method-sub">Fill in the details and Klay makes the PO PDF, in Bahasa or English. The vendor gets it once it's approved.</div>
              <span className="method-tag man">Klay PO template</span>
            </button>
          </div>
        )}

        {step !== "pr" && <button type="button" className="pod-link pol-choice-back" onClick={() => setStep("pr")}>Back</button>}
      </div>
    </div>
  );
}

function SortPopover({ value, onPick, onReset, onClose }) {
  const ref = useRef(null);
  useClickOutside(ref, onClose);
  return (
    <div className="bl-menu bl-sort-menu" ref={ref} role="menu">
      <div className="bl-menu-title">Sort By</div>
      {Object.entries(SORT_LABELS).map(([k, lbl]) => (
        <button type="button" role="menuitemradio" aria-checked={value === k} key={k} className={`bl-menu-item${value === k ? " selected" : ""}`} onClick={() => onPick(k)}>
          {lbl}
          {value === k && <svg className="bl-menu-check" viewBox="0 0 12 12" aria-hidden><polyline points="2 6 5 9 10 3"/></svg>}
        </button>
      ))}
      <div className="bl-menu-foot">
        <button type="button" className="bl-menu-reset" onClick={onReset}>Reset to default</button>
      </div>
    </div>
  );
}

function RowMenu({ row, onClose, onAction, canTransact, canBill }) {
  const ref = useRef(null);
  useClickOutside(ref, onClose);
  const { status } = row;
  return (
    <div className="bl-menu bl-row-menu" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="bl-menu-item" onClick={() => onAction("view", row)}>View PO</button>
      {canTransact && (status === "draft" || status === "open") && <button type="button" className="bl-menu-item" onClick={() => onAction("edit", row)}>Edit</button>}
      {row.myTurn && <button type="button" className="bl-menu-item" onClick={() => onAction("approve", row)}>Approve</button>}
      {canBill && status === "open" && <button type="button" className="bl-menu-item" onClick={() => onAction("bill", row)}>Record a bill</button>}
    </div>
  );
}

// Right-side Filter drawer — the Bills drawer, with billing state in place of
// exceptions / tier and PO date / delivery date as the date fields.
function FilterDrawer({ values, onChange, vendors: vendorList, onClose }) {
  const [draft, setDraft] = useState(values);
  const [vendorSearch, setVendorSearch] = useState("");
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const update = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const toggleIn = (key, id) => setDraft((d) => {
    const next = new Set(d[key]);
    if (next.has(id)) next.delete(id); else next.add(id);
    return { ...d, [key]: next };
  });
  const quick = (days) => {
    const from = new Date(TODAY); from.setDate(TODAY.getDate() - days);
    update({ dateMode: "range", dateFrom: isoDay(days === 0 ? TODAY : from), dateTo: TODAY_ISO });
  };
  const filteredV = vendorList.filter((v) => !vendorSearch || v.name.toLowerCase().includes(vendorSearch.toLowerCase()));
  const canApply = !(isEmptyFilter(draft) && isEmptyFilter(values));
  const single = draft.dateMode !== "range";

  return (
    <>
      <div className="bl-drawer-backdrop" onClick={onClose} aria-hidden />
      <aside className="bl-drawer" role="dialog" aria-label="Filter purchase orders">
        <div className="bl-drawer-hd">
          <span>Filter</span>
          <button type="button" className="bl-drawer-x" onClick={onClose} aria-label="Close filter">
            <svg viewBox="0 0 14 14" aria-hidden><path d="M3 3l8 8M11 3l-8 8"/></svg>
          </button>
        </div>
        <div className="bl-drawer-body">
          <section className="bl-fsec">
            <div className="bl-fsec-lbl">Vendor</div>
            <div className={`bl-fsearch${vendorSearch ? " filled" : ""}`}>
              <svg viewBox="0 0 14 14" aria-hidden><circle cx="6" cy="6" r="4"/><path d="M9 9l3 3"/></svg>
              <input value={vendorSearch} onChange={(e) => setVendorSearch(e.target.value)} placeholder="Search Vendor" aria-label="Search vendor" />
              {vendorSearch && <button type="button" className="bl-fsearch-x" onClick={() => setVendorSearch("")} aria-label="Clear vendor search">×</button>}
            </div>
            {filteredV.length === 0 ? (
              <div className="bl-fempty">
                <div className="bl-fempty-t">No results for "{vendorSearch}"</div>
                <div className="bl-fempty-s">No vendors match your search. Try different keywords.</div>
              </div>
            ) : (
              <div className="bl-flist">
                {filteredV.map((v) => (
                  <label key={v.id} className="bl-fcheck">
                    <input type="checkbox" checked={draft.vendors.has(v.id)} onChange={() => toggleIn("vendors", v.id)} />
                    <span>{v.name}</span>
                  </label>
                ))}
              </div>
            )}
          </section>

          <section className="bl-fsec">
            <div className="bl-fsec-lbl">Billing</div>
            <div className="bl-chips">
              {Object.entries(BILLING_LABEL).map(([k, lbl]) => (
                <button type="button" key={k} aria-pressed={draft.billing.has(k)} className={`bl-chip${draft.billing.has(k) ? " on" : ""}`} onClick={() => toggleIn("billing", k)}>{lbl}</button>
              ))}
            </div>
          </section>

          <section className="bl-fsec">
            <div className="bl-fsec-lbl">Amount Range</div>
            <div className="bl-frange">
              <input type="number" className="bl-finput mono" placeholder="000" aria-label="Minimum amount" value={draft.minAmount} onChange={(e) => update({ minAmount: e.target.value })} />
              <span>-</span>
              <input type="number" className="bl-finput mono" placeholder="000" aria-label="Maximum amount" value={draft.maxAmount} onChange={(e) => update({ maxAmount: e.target.value })} />
            </div>
          </section>

          <section className="bl-fsec">
            <div className="bl-fsec-row">
              <div className="bl-fsec-lbl">Date</div>
              <div className="bl-seg" role="group" aria-label="Date field">
                <button type="button" className={draft.dateField === "date" ? "on" : ""} onClick={() => update({ dateField: "date" })}>PO Date</button>
                <button type="button" className={draft.dateField === "delivery" ? "on" : ""} onClick={() => update({ dateField: "delivery" })}>Delivery Date</button>
              </div>
            </div>
            <select className="bl-finput bl-fselect" aria-label="Date condition" value={draft.dateMode} onChange={(e) => update({ dateMode: e.target.value, dateTo: e.target.value === "range" ? draft.dateTo : "" })}>
              <option value="range">range</option>
              <option value="is">is</option>
              <option value="before">before</option>
              <option value="after">after</option>
            </select>
            <div className="bl-frange">
              <input type="date" className="bl-finput" aria-label={single ? "Date" : "From date"} value={draft.dateFrom} onChange={(e) => update({ dateFrom: e.target.value })} />
              {!single && <span>-</span>}
              {!single && <input type="date" className="bl-finput" aria-label="To date" value={draft.dateTo} onChange={(e) => update({ dateTo: e.target.value })} />}
            </div>
            <div className="bl-chips sm">
              <button type="button" className="bl-chip" onClick={() => quick(0)}>Today</button>
              <button type="button" className="bl-chip" onClick={() => quick(7)}>Last 7 Days</button>
              <button type="button" className="bl-chip" onClick={() => quick(30)}>Last 30 Days</button>
            </div>
          </section>
        </div>
        <div className="bl-drawer-ft">
          <button type="button" className="bl-link" onClick={() => setDraft(EMPTY_FILTERS)}>Reset filter</button>
          <button type="button" className="bl-btn primary" disabled={!canApply} onClick={() => { onChange(draft); onClose(); }}>Apply Filter</button>
        </div>
      </aside>
    </>
  );
}

// 12 Dec 2026: no Billed column — the status says how far billing is. What
// the column used to add sits under the pill: % billed, bills awaiting
// approval, and PO–Invoice Matching differences (10 Dec) still to accept.
function BillingNotes({ r }) {
  if (r.status !== "open" && r.status !== "closed") return null;
  const b = r.billing;
  return (
    <>
      {r.progress === "partial" && <span className="pol-sub">• {b.pct}% billed</span>}
      {r.progress === "short" && <span className="pol-sub">• {b.pct}% billed, rest closed</span>}
      {r.status === "open" && r.closedLines > 0 && <span className="pol-sub">• {r.closedLines} line{r.closedLines === 1 ? "" : "s"} closed short</span>}
      {b.state === "over" && <span className="pol-sub warn">• {BILLING_LABEL.over}</span>}
      {b.awaiting > 0 && <span className="pol-sub await">• IDR {fmtIdr(b.awaiting)} awaiting approval</span>}
      {r.match.open > 0 && <span className="pol-sub warn">• {r.match.open} difference{r.match.open === 1 ? "" : "s"} to accept</span>}
      {r.match.open === 0 && r.match.accepted > 0 && <span className="pol-sub">• Differences accepted</span>}
    </>
  );
}

export default function PurchaseOrdersPage() {
  const navigate = useNavigate();
  const [choiceOpen, setChoiceOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const { pos, approvePo, matchTolerance } = usePurchaseOrders();
  // Approved purchase requests not fully ordered — Create PO › From a request.
  const { requests } = useRequests();
  const requestsToOrder = useMemo(() => requests
    .filter((r) => r.type === "purchase" && r.status === "approved")
    .map((r) => ({ ...r, state: orderingState(r, pos).state, left: requestHeadroom(r, pos) }))
    .filter((r) => r.state !== "ordered" && r.left > 0), [requests, pos]);
  const { bills } = useBills();
  const { vendorById } = useVendors();
  const { user, hasCapability } = useCurrentUser();
  const canRaise = hasCapability("purchasing.transact");
  const canApprove = hasCapability("purchasing.approve");
  const canBill = hasCapability("ap.transact");
  const isReviewer = canApprove && !canRaise;

  const [q, setQ] = useState("");
  const [sortChoice, setSortChoice] = useState(null);
  const [sortOpen, setSortOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [checked, setChecked] = useState(() => new Set());
  const [menuFor, setMenuFor] = useState(null);
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);
  const [rowsMenuOpen, setRowsMenuOpen] = useState(false);
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(""), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const tabs = isReviewer ? TABS.filter((t) => REVIEWER_TABS.includes(t.k)) : TABS;
  const tab = params.get("tab") || (isReviewer ? "pending" : "all");
  const sort = sortChoice || "date-desc";

  const rows = useMemo(() => pos.map((po) => {
    const billing = poBilling(po, bills);
    const status = effectiveStatus(po, billing);
    const signed = (po.approvals || []).filter((a) => a.round === po.round).length;
    // Late = past delivery and not all billed yet. Bills awaiting approval
    // count here: the vendor has delivered and invoiced, it's on us now.
    const lateDays = status === "open" && po.deliveryDate && po.deliveryDate < TODAY_ISO && billing.billed + billing.awaiting + billing.closed < billing.ordered
      ? Math.round((TODAY - new Date(`${po.deliveryDate}T00:00:00`)) / 86400000) : 0;
    const match = { open: 0, accepted: 0 };
    for (const b of billing.linked) {
      if (b.approval !== "review") continue;
      const ms = billMatchState(b, po, bills, matchTolerance);
      if (!ms) continue;
      const acc = new Set((b.matchAccepted || []).map((a) => a.key));
      match.open += ms.m.issues.filter((x) => !acc.has(x.key)).length;
      match.accepted += ms.m.issues.filter((x) => acc.has(x.key)).length;
    }
    return {
      id: po.id, po, billing, status, progress: poProgress(po, billing), total: poTotals(po).total, match,
      closedLines: (po.lines || []).filter((l) => l.closed).length,
      vendorName: vendorById(po.vendor)?.name || po.vendor,
      signed, myTurn: canSignPo(po, user, hasCapability), lateDays,
    };
  }), [pos, bills, vendorById, user, hasCapability, matchTolerance]);

  const counts = useMemo(() => {
    const c = { all: rows.length };
    for (const r of rows) c[r.status] = (c[r.status] || 0) + 1;
    return c;
  }, [rows]);
  const mine = rows.filter((r) => r.myTurn).length;

  const vendorsInCorpus = useMemo(() => {
    const seen = new Map();
    for (const r of rows) if (!seen.has(r.po.vendor)) seen.set(r.po.vendor, { id: r.po.vendor, name: r.vendorName });
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const f = filters;
    const min = f.minAmount === "" ? null : Number(f.minAmount);
    const max = f.maxAmount === "" ? null : Number(f.maxAmount);
    const inDate = (d) => {
      if (!f.dateFrom && !f.dateTo) return true;
      if (!d) return false;
      if (f.dateMode === "is") return d === f.dateFrom;
      if (f.dateMode === "before") return !f.dateFrom || d < f.dateFrom;
      if (f.dateMode === "after") return !f.dateFrom || d > f.dateFrom;
      return (!f.dateFrom || d >= f.dateFrom) && (!f.dateTo || d <= f.dateTo);
    };
    const out = rows
      .filter((r) => tab === "all" || r.status === tab)
      .filter((r) => !needle || [r.po.poNo, r.vendorName, r.po.memo, ...(r.po.lines || []).map((l) => l.desc)].some((s) => String(s || "").toLowerCase().includes(needle)))
      .filter((r) => f.vendors.size === 0 || f.vendors.has(r.po.vendor))
      .filter((r) => f.billing.size === 0 || (["open", "closed"].includes(r.status) && f.billing.has(r.billing.state)))
      .filter((r) => (min == null || r.total >= min) && (max == null || r.total <= max))
      .filter((r) => inDate(f.dateField === "delivery" ? r.po.deliveryDate : r.po.date));
    const by = {
      "date-desc": (a, b) => (b.po.date || "").localeCompare(a.po.date || "") || b.po.poNo.localeCompare(a.po.poNo),
      "date-asc": (a, b) => (a.po.date || "").localeCompare(b.po.date || "") || a.po.poNo.localeCompare(b.po.poNo),
      "delivery-asc": (a, b) => (a.po.deliveryDate || "9999").localeCompare(b.po.deliveryDate || "9999"),
      "total-desc": (a, b) => b.total - a.total,
      "total-asc": (a, b) => a.total - b.total,
      "vendor-asc": (a, b) => a.vendorName.localeCompare(b.vendorName),
      "vendor-desc": (a, b) => b.vendorName.localeCompare(a.vendorName),
    }[sort];
    return out.sort(by);
  }, [rows, tab, q, filters, sort]);

  useEffect(() => { setPage(1); }, [tab, q, filters, sort, pageSize]);
  const pageCount = Math.max(1, Math.ceil(shown.length / pageSize));
  const curPage = Math.min(page, pageCount);
  const pageRows = shown.slice((curPage - 1) * pageSize, curPage * pageSize);
  const pageNums = (() => {
    if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);
    const out = [1];
    const lo = Math.max(2, curPage - 1), hi = Math.min(pageCount - 1, curPage + 1);
    if (lo > 2) out.push("…a");
    for (let i = lo; i <= hi; i++) out.push(i);
    if (hi < pageCount - 1) out.push("…b");
    out.push(pageCount);
    return out;
  })();

  const pageIds = pageRows.map((r) => r.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => checked.has(id));
  const someOnPage = pageIds.some((id) => checked.has(id));
  const togglePage = () => setChecked((s) => {
    const next = new Set(s);
    if (allOnPage) pageIds.forEach((id) => next.delete(id)); else pageIds.forEach((id) => next.add(id));
    return next;
  });
  const toggleOne = (id) => setChecked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selectedRows = rows.filter((r) => checked.has(r.id));
  const selectedTotal = selectedRows.reduce((s, r) => s + r.total, 0);
  const approvable = selectedRows.filter((r) => r.myTurn);

  // What's committed and not yet billed — open POs on this view.
  const committed = shown.filter((r) => r.status === "open").reduce((s, r) => s + r.billing.remaining, 0);

  const filterCount = filterCountOf(filters);
  const hasActive = filterCount > 0 || !!q.trim() || !!sortChoice;
  const resetAll = () => { setFilters(EMPTY_FILTERS); setQ(""); setSortChoice(null); };

  const selectTab = (k) => { setChecked(new Set()); setParams(k === (isReviewer ? "pending" : "all") ? {} : { tab: k }); };

  const onAction = (kind, r) => {
    setMenuFor(null);
    if (kind === "view") navigate(`/purchase-orders/${r.id}`);
    if (kind === "edit") navigate(`/purchase-orders/${r.id}/edit`);
    if (kind === "bill") navigate(`/bills/new?po=${encodeURIComponent(r.po.poNo)}`);
    if (kind === "approve") { approvePo(r.id, user.name); setToast(`Approved ${r.po.poNo}`); }
  };
  const approveSelected = () => {
    approvable.forEach((r) => approvePo(r.id, user.name));
    setToast(`Approved ${approvable.length} PO${approvable.length === 1 ? "" : "s"}${approvable.length < selectedRows.length ? ` · ${selectedRows.length - approvable.length} skipped (not yours to approve)` : ""}`);
    setChecked(new Set());
  };
  const exportCsv = () => {
    const list = selectedRows.length ? selectedRows : pageRows;
    const head = ["PO No.", "Vendor", "PO Date", "Delivery Date", "Status", "Billed", "Total (IDR)"];
    const lines = list.map((r) => [r.po.poNo, r.vendorName, r.po.date, r.po.deliveryDate || "", PO_PROGRESS_LABEL[r.progress], ["open", "closed"].includes(r.status) ? `${r.billing.pct}%` : "", r.total]);
    const csv = [head, ...lines].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = "purchase-orders.csv"; a.click();
    URL.revokeObjectURL(url);
    setToast(`Exported ${list.length} PO${list.length === 1 ? "" : "s"}`);
  };

  const qTrim = q.trim();

  return (
    <div className="lg-page bl-page pol-page">
      <div className="lg-scroll-container">
        <div className="bl-head">
          <div>
            <h1 className="bl-title">Purchase Orders</h1>
            <p className="bl-sub">
              {isReviewer
                ? "Purchase orders waiting on your approval, and what approved ones have been billed."
                : "Raise purchase orders, get them approved, and track what's been billed against them."}
            </p>
          </div>
          {canRaise && (
            <button type="button" className="bl-btn primary" onClick={() => setChoiceOpen(true)}>
              <svg viewBox="0 0 16 16" aria-hidden><path d="M8 3v10M3 8h10"/></svg>
              Create PO
            </button>
          )}
        </div>

        <div className="bl-tabs" role="tablist">
          {tabs.map((t) => (
            <button type="button" role="tab" aria-selected={tab === t.k} key={t.k} className={`bl-tab${tab === t.k ? " active" : ""}`} onClick={() => selectTab(t.k)}>
              {t.lbl}
              <span className="bl-tab-count">{counts[t.k] || 0}</span>
              {t.k === "pending" && mine > 0 && <span className="pol-mine" title="Waiting on your approval">{mine} for you</span>}
            </button>
          ))}
        </div>

        <div className="bl-body">
          <div className="bl-toolbar">
            <div className="bl-search">
              <svg viewBox="0 0 14 14" aria-hidden><circle cx="6" cy="6" r="4"/><path d="M9 9l3 3"/></svg>
              <input placeholder="Search PO number, vendor, memo, or item" aria-label="Search purchase orders" value={q} onChange={(e) => setQ(e.target.value)} />
              {q && <button type="button" className="bl-search-x" onClick={() => setQ("")} aria-label="Clear search">×</button>}
            </div>
            <div className="bl-toolbar-right">
              {hasActive && <button type="button" className="bl-link" onClick={resetAll}>Reset all</button>}
              <button type="button" className={`bl-btn outline${filterCount > 0 ? " active" : ""}`} onClick={() => { setFilterOpen(true); setSortOpen(false); }}>
                <svg viewBox="0 0 16 16" aria-hidden><path d="M2.5 3h11l-4.2 5v4.5l-2.6 1V8z"/></svg>
                Filter
                {filterCount > 0 && <span className="bl-btn-badge">{filterCount}</span>}
              </button>
              <div className="bl-sort-wrap">
                <button type="button" className="bl-btn outline" aria-haspopup="menu" aria-expanded={sortOpen} onClick={() => setSortOpen(!sortOpen)}>
                  <svg viewBox="0 0 16 16" aria-hidden><path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3"/></svg>
                  Sort by: {SORT_LABELS[sort]}
                  <svg className="bl-caret" viewBox="0 0 16 16" aria-hidden><path d="M4 6l4 4 4-4"/></svg>
                </button>
                {sortOpen && (
                  <SortPopover value={sort} onPick={(v) => { setSortChoice(v); setSortOpen(false); }} onReset={() => { setSortChoice(null); setSortOpen(false); }} onClose={() => setSortOpen(false)} />
                )}
              </div>
            </div>
          </div>

          <div className="bl-table-card">
            <div className="bl-table-scroll">
              <div className="bl-grid bl-thead" role="row">
                <div className="bl-c-check">
                  <input type="checkbox" className="bl-check" aria-label="Select all purchase orders on this page" checked={allOnPage}
                    ref={(el) => { if (el) el.indeterminate = someOnPage && !allOnPage; }} onChange={togglePage} disabled={pageIds.length === 0} />
                </div>
                <div>PO Number</div>
                <div>Vendor</div>
                <div>PO Date</div>
                <div title="When the vendor is to deliver">Delivery Date</div>
                <div>Status</div>
                <div className="bl-c-total">Total (IDR)</div>
                <div className="bl-c-action">Action</div>
              </div>

              {shown.length === 0 ? (
                <div className="bl-empty">
                  {pos.length === 0 ? (
                    <>
                      <div className="bl-empty-t">No purchase orders yet</div>
                      <div className="bl-empty-s">Raise your first PO to commit spend before the vendor bills.</div>
                    </>
                  ) : qTrim ? (
                    <>
                      <div className="bl-empty-t">No results for "{qTrim}"</div>
                      <div className="bl-empty-s">No purchase orders match your search. Try different keywords.</div>
                    </>
                  ) : filterCount > 0 ? (
                    <>
                      <div className="bl-empty-t">No purchase orders match these filters</div>
                      <div className="bl-empty-s">Try changing or resetting the filters.</div>
                      <button type="button" className="bl-btn outline sm" onClick={() => setFilters(EMPTY_FILTERS)}>Reset filter</button>
                    </>
                  ) : (
                    <>
                      <div className="bl-empty-t">Nothing here</div>
                      <div className="bl-empty-s">No purchase orders in this tab.</div>
                    </>
                  )}
                </div>
              ) : pageRows.map((r) => (
                <div key={r.id} className="bl-row-wrap">
                  <div className={`bl-grid bl-row${checked.has(r.id) ? " checked" : ""}`} role="row" onClick={() => navigate(`/purchase-orders/${r.id}`)}>
                    <div className="bl-c-check" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" className="bl-check" aria-label={`Select ${r.po.poNo}`} checked={checked.has(r.id)} onChange={() => toggleOne(r.id)} />
                    </div>
                    <div className="bl-c-id"><span className="bl-id">{r.po.poNo}</span></div>
                    <div className="bl-c-vendor">
                      <span className="bl-vendor">{r.vendorName}</span>
                      <span className="pol-memo">{r.po.memo || "-"}</span>
                    </div>
                    <div className="bl-c-date">{formatDate(r.po.date)}</div>
                    <div className="bl-c-date">
                      {r.po.deliveryDate ? formatDate(r.po.deliveryDate) : "-"}
                      {r.lateDays > 0 && <div className="bl-late">{r.lateDays} day{r.lateDays === 1 ? "" : "s"} late</div>}
                    </div>
                    <div className="bl-c-status">
                      <span className={`bl-pill ${PROGRESS_PILL[r.progress]}`}>{PO_PROGRESS_LABEL[r.progress]}</span>
                      {r.status === "pending" && (
                        <span className={`pol-sub${r.myTurn ? " mine" : ""}`}>{r.myTurn ? "• Your approval" : `• ${r.signed} of ${r.po.required} approved`}</span>
                      )}
                      {r.status === "draft" && r.po.rejection && <span className="pol-sub warn">• Rejected, see note</span>}
                      <BillingNotes r={r} />
                    </div>
                    <div className="bl-c-total">{fmtIdr(r.total)}</div>
                    <div className="bl-c-action">
                      <button type="button" className="bl-more" aria-label={`Actions for ${r.po.poNo}`} aria-haspopup="menu" aria-expanded={menuFor === r.id}
                        onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === r.id ? null : r.id); }}>
                        <svg viewBox="0 0 16 16" aria-hidden><circle cx="3.5" cy="8" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="12.5" cy="8" r="1.3"/></svg>
                      </button>
                    </div>
                  </div>
                  {menuFor === r.id && <RowMenu row={r} onClose={() => setMenuFor(null)} onAction={onAction} canTransact={canRaise} canBill={canBill} />}
                </div>
              ))}
            </div>

            {shown.length > 0 && (
              <div className="bl-pager">
                <div className="bl-rows-wrap">
                  <button type="button" className="bl-btn outline bl-rows-btn" aria-haspopup="menu" aria-expanded={rowsMenuOpen} onClick={() => setRowsMenuOpen(!rowsMenuOpen)}>
                    {pageSize} Rows
                    <svg className="bl-caret" viewBox="0 0 16 16" aria-hidden><path d="M4 6l4 4 4-4"/></svg>
                  </button>
                  {rowsMenuOpen && (
                    <div className="bl-menu bl-rows-menu" role="menu">
                      {[10, 20, 50, 100].map((n) => (
                        <button type="button" key={n} className={`bl-menu-item${n === pageSize ? " selected" : ""}`} onClick={() => { setPageSize(n); setRowsMenuOpen(false); }}>{n} Rows</button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="bl-pages">
                  {pageNums.map((n) => typeof n === "number" ? (
                    <button type="button" key={n} className={`bl-page-btn${n === curPage ? " on" : ""}`} aria-current={n === curPage ? "page" : undefined} onClick={() => setPage(n)}>{n}</button>
                  ) : <span key={n} className="bl-page-gap">…</span>)}
                </div>
                <div className="bl-pager-nav">
                  <button type="button" className="bl-btn outline" disabled={curPage <= 1} onClick={() => setPage(curPage - 1)}>
                    <svg viewBox="0 0 16 16" aria-hidden><path d="M10 4L6 8l4 4"/></svg>Previous
                  </button>
                  <button type="button" className="bl-btn outline" disabled={curPage >= pageCount} onClick={() => setPage(curPage + 1)}>
                    Next<svg viewBox="0 0 16 16" aria-hidden><path d="M6 4l4 4-4 4"/></svg>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Footer: count, committed / selected total, export, bulk approve ── */}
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
          <span className="bl-footer-showing">Showing <b className="bl-num">{shown.length}</b> purchase orders</span>
        </div>
        <div className="bl-footer-right">
          <span className="bl-footer-lbl" title={checked.size ? undefined : "What open POs still commit — ordered, not yet billed (DPP)"}>
            {checked.size > 0 ? "Subtotal selected" : "Committed, not yet billed"}
          </span>
          <span className="bl-footer-total">IDR {fmtIdr(checked.size > 0 ? selectedTotal : committed)}</span>
          <button type="button" className="bl-fbtn" onClick={exportCsv} disabled={shown.length === 0}>
            <svg viewBox="0 0 14 14" aria-hidden><path d="M7 2v7M4 6.5L7 9.5l3-3M2.5 12h9"/></svg>
            {checked.size > 0 ? `Export ${checked.size} Selected` : `Export ${pageRows.length} Visible`}
          </button>
          {checked.size > 0 && canApprove && (
            <button type="button" className="bl-fbtn light" disabled={approvable.length === 0} onClick={approveSelected}
              title={approvable.length ? undefined : "None of the selected POs are waiting on your approval"}>
              <svg viewBox="0 0 14 14" aria-hidden><path d="M3 7.5l2.5 2.5L11 4.5"/></svg>
              Approve POs{approvable.length ? ` (${approvable.length})` : ""}
            </button>
          )}
        </div>
      </div>

      {filterOpen && <FilterDrawer values={filters} onChange={setFilters} vendors={vendorsInCorpus} onClose={() => setFilterOpen(false)} />}
      {choiceOpen && (
        <CreatePoChoice
          onClose={() => setChoiceOpen(false)}
          toOrder={requestsToOrder}
          onPick={(how, reqId) => {
            setChoiceOpen(false);
            const q = new URLSearchParams();
            if (reqId) q.set("request", reqId);
            if (how === "upload") q.set("mode", "upload");
            navigate(`/purchase-orders/new${q.toString() ? `?${q}` : ""}`);
          }}
        />
      )}
      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
