import { useState, useMemo, useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useInvoices } from "../state/InvoicesContext";
import { useCustomers } from "../state/CustomersContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { TODAY, daysSince, addDays, dayDiff } from "../lib/clock";
import { formatDateEn } from "../lib/format";
import {
  STATUS_LABEL,
  JOURNAL_TONE,
  workflowStatus,
  displayNo,
  sourceChannelFor,
  buildFlagContext,
  flagSummary,
  urgencyScore,
} from "../lib/invoiceStatus";
import { TIER_LABEL } from "../components/RelationshipTier";
import AiChatDrawer from "./AiChatDrawer";
import { makeInvoicesAiContext } from "./ai-invoices-context";
import { INVOICE_TEMPLATES, DEFAULT_TEMPLATE_ID } from "../data/seed/invoiceTemplates";
import "./modules.css";
import "./invoice-create.css";
import "./invoices-ledger.css";
import "./bills-list.css";
import "./invoices-list.css";

// Invoices list — matches the production AR design (Figma "Account-Receivable",
// section "Invoices List Page", 9 Dec 2026). Same structure as the Bills list
// (bills-list.css `bl-` classes); invoice-only bits live in invoices-list.css.
// A row opens the Invoice detail page (/invoices/:id).

// ─── Helpers ────────────────────────────────────────────────────────────────

// Production list format: IDR with two decimals ("3.420.500,00").
function fmtIdr(n) {
  if (n == null) return "—";
  return Number(n).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// "03 Jun 2026" — the list pads the day so the date column lines up.
function formatDate(input) {
  const s = formatDateEn(input);
  return /^\d\s/.test(s) ? "0" + s : s;
}

const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// Posting date — when the invoice was committed to the GL: the "posted" audit
// entry, else inv.postingDate. Seed posted invoices (approval "sent") carry
// neither, so they fall back to the invoice date. Null until Posted.
function postingDateOf(inv) {
  if (workflowStatus(inv) !== "POSTED") return null;
  return (inv.audit || []).find((a) => a.type === "posted")?.date || inv.postingDate || inv.date || null;
}

// Payment status column: unpaid / overdue → Unpaid, partial → Partial Paid, paid → Paid.
function payKeyOf(inv) {
  if (inv.payStatus === "paid") return "paid";
  if (inv.payStatus === "partial") return "partial";
  return "unpaid";
}
const PAY_LABEL = { unpaid: "Unpaid", partial: "Partial Paid", paid: "Paid" };
const PAY_TONE = { unpaid: "", partial: "partial", paid: "success" };

function toRow(inv) {
  const ws = workflowStatus(inv);
  const late = daysSince(inv.due);
  return {
    id: inv.id,
    no: displayNo(inv),
    ws,
    tgl: formatDate(inv.date),
    co: inv.customerName || "—",
    due: formatDate(inv.due),
    postingDate: (() => { const d = postingDateOf(inv); return d ? formatDate(d) : null; })(),
    // "N days late" — past due and not paid (a canceled invoice is never late).
    daysLate: inv.payStatus !== "paid" && ws !== "CANCELED" && Number.isFinite(late) && late > 0 ? late : 0,
    payKey: payKeyOf(inv),
    total: inv.total || 0,
    raw: inv,
  };
}

// Posted, unpaid and past due — the old "Overdue" tab, kept as a deep-link view
// (/invoices?tab=jatuhtempo from Home insights / tasks).
const isOverdue = (inv) => workflowStatus(inv) === "POSTED" && inv.payStatus !== "paid" && daysSince(inv.due) > 0;

// ─── Components ─────────────────────────────────────────────────────────────

function SourceChannelIcon({ channel }) {
  const titleByChannel = {
    upload: "Uploaded PDF",
    template: "Created from a KLAY template",
    recurring: "Recurring invoice",
  };
  return (
    <span className={`bp-source-icon bp-source-${channel}`} title={titleByChannel[channel] || channel} aria-label={titleByChannel[channel] || channel}>
      {channel === "upload" && (
        <svg viewBox="0 0 12 12" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1.5 4V2.5a1 1 0 0 1 1-1H4M8 1.5h1.5a1 1 0 0 1 1 1V4M10.5 8v1.5a1 1 0 0 1-1 1H8M4 10.5H2.5a1 1 0 0 1-1-1V8"/><path d="M4 4.5h4M4 6h4M4 7.5h2.5"/></svg>
      )}
      {channel === "template" && (
        <svg viewBox="0 0 12 12" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 1.5H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-5z"/><path d="M7 1.5v3h3M4 7h4M4 8.8h2.5"/></svg>
      )}
      {channel === "recurring" && (
        <svg viewBox="0 0 12 12" aria-hidden><path d="M2 6a4 4 0 0 1 6.8-2.8M10 6a4 4 0 0 1-6.8 2.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/><polyline points="8.4 1.2 8.8 3.2 6.8 3.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/><polyline points="3.6 10.8 3.2 8.8 5.2 8.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>
      )}
    </span>
  );
}

// Exception line under the journal pill — the highest open severity with its
// count, plus "+n" for the other open flags. e.g. "• 2 Need Review +1".
function ExceptionLine({ summary }) {
  if (!summary || summary.open === 0) return null;
  const lead = summary.openBlocking > 0 ? ["blocking", summary.openBlocking, "Blocking"]
    : summary.openReview > 0 ? ["review", summary.openReview, "Need Review"]
    : ["advisory", summary.openAdvisory, "Advisory"];
  const rest = summary.open - lead[1];
  const title = summary.flags
    .filter((f) => f.status === "open")
    .map((f) => `${f.severity}: ${f.label}`)
    .join("\n");
  return (
    <div className={`bl-exc ${lead[0]}`} title={title}>
      <span className="bl-exc-dot" aria-hidden />
      {lead[1]} {lead[2]}
      {rest > 0 && <span className="bl-exc-more">+{rest}</span>}
    </div>
  );
}

function LedgerRow({ r, tier, flags, isChecked, onCheck, onClick, onKebab, showKebab, onCustomerHover, onCustomerLeave }) {
  const statusLabel = STATUS_LABEL[r.ws] || r.ws;
  return (
    <div className={`bl-grid bl-row${isChecked ? " checked" : ""}`} onClick={onClick}>
      <div className="bl-c-check" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" className="bl-check" checked={isChecked} onChange={() => onCheck(r.id)} aria-label={`Select ${r.no}`} />
      </div>
      <div className="bl-c-id">
        <SourceChannelIcon channel={sourceChannelFor(r.raw)} />
        <span className="bl-id">{r.no}</span>
      </div>
      <div className="bl-c-vendor">
        <span
          className="bl-vendor il-customer"
          onMouseEnter={(e) => onCustomerHover(e.currentTarget, r.co)}
          onMouseLeave={onCustomerLeave}
        >{r.co}</span>
        {tier && tier !== "standard" && (
          <span className={`il-tier ${tier}`}>{TIER_LABEL[tier]}</span>
        )}
      </div>
      <div className="bl-c-date">{r.tgl}</div>
      <div className="bl-c-date">
        {r.due}
        {r.daysLate > 0 && <div className="bl-late">{r.daysLate} day{r.daysLate === 1 ? "" : "s"} late</div>}
      </div>
      <div className="bl-c-date">{r.postingDate || "-"}</div>
      <div className="bl-c-status">
        <span className={`bl-pill ${JOURNAL_TONE[r.ws] || "draft"}`}>{statusLabel}</span>
        <ExceptionLine summary={flags} />
      </div>
      <div className="bl-c-pay">
        <span className={`bl-pay ${PAY_TONE[r.payKey]}`}><span className="bl-pay-dot" aria-hidden />{PAY_LABEL[r.payKey]}</span>
      </div>
      <div className="bl-c-total">{fmtIdr(r.total)}</div>
      <div className="bl-c-action" onClick={(e) => e.stopPropagation()}>
        {showKebab && (
          <button type="button" className="bl-more" onClick={() => onKebab(r.id)} aria-label={`Actions for ${r.no}`}>
            <svg viewBox="0 0 16 16" aria-hidden><circle cx="3.5" cy="8" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="12.5" cy="8" r="1.3"/></svg>
          </button>
        )}
      </div>
    </div>
  );
}

// Row actions the current user may take on this invoice, in menu order.
// Edit — drafts (incl. returned) · Approve — Pending Review, approvers only ·
// Duplicate — preparers · Cancel — draft / Pending Review, preparers.
function rowActionsFor(inv, { canTransact, canApprove }) {
  const ws = workflowStatus(inv);
  const out = [];
  if (canTransact && ws === "DRAFT") out.push(["edit", "Edit"]);
  if (canApprove && ws === "PENDING_REVIEW") out.push(["approve", "Approve"]);
  if (canTransact) out.push(["duplicate", "Duplicate"]);
  if (canTransact && (ws === "DRAFT" || ws === "PENDING_REVIEW")) out.push(["cancel", "Cancel", true]);
  return out;
}

function RowMenu({ inv, actions, onClose, onAction }) {
  const ref = useRef(null);
  useEffect(() => {
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [onClose]);
  return (
    <div className="bl-menu bl-row-menu" ref={ref} onClick={(e) => e.stopPropagation()}>
      {actions.map(([k, lbl, danger]) => (
        <button type="button" key={k} className={`bl-menu-item${danger ? " danger" : ""}`} onClick={() => onAction(k, inv)}>{lbl}</button>
      ))}
    </div>
  );
}

const SORT_LABELS = {
  "urgency-desc":   "Most urgent first",
  "days-late-desc": "Most overdue first",
  "date-desc":      "Newest first",
  "date-asc":       "Oldest first",
  "total-desc":     "Highest amount",
  "total-asc":      "Lowest amount",
  "customer-asc":   "Customer A-Z",
  "customer-desc":  "Customer Z-A",
};

function useClickOutside(ref, onClose) {
  useEffect(() => {
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [ref, onClose]);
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

const EMPTY_FILTERS = { customers: new Set(), tier: new Set(), minAmount: "", maxAmount: "", dateField: "date", dateMode: "range", dateFrom: "", dateTo: "" };
const isEmptyFilter = (f, exc) => !exc && f.customers.size === 0 && f.tier.size === 0 && f.minAmount === "" && f.maxAmount === "" && f.dateFrom === "" && f.dateTo === "";

// Right-side Filter drawer (production): exceptions toggle, customer checklist,
// relationship tier, amount range, date (Invoice / Due) with a mode select and
// quick ranges. Edits a draft; nothing applies until "Apply Filter".
function FilterDrawer({ values, onChange, customers: custList, exceptionOnly, onExceptionToggle, exceptionCount, onClose }) {
  const [draft, setDraft] = useState(values);
  const [custSearch, setCustSearch] = useState("");
  const [draftException, setDraftException] = useState(!!exceptionOnly);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const update = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const toggleIn = (key, id) => setDraft((d) => {
    const next = new Set(d[key]);
    next.has(id) ? next.delete(id) : next.add(id);
    return { ...d, [key]: next };
  });
  const quick = (days) => {
    const from = new Date(TODAY); from.setDate(TODAY.getDate() - days);
    update({ dateMode: "range", dateFrom: isoDay(days === 0 ? TODAY : from), dateTo: isoDay(TODAY) });
  };
  const filteredC = custList.filter((c) => !custSearch || c.name.toLowerCase().includes(custSearch.toLowerCase()) || (c.code || "").toLowerCase().includes(custSearch.toLowerCase()));
  const reset = () => { setDraft(EMPTY_FILTERS); setDraftException(false); };
  const apply = () => { onChange(draft); onExceptionToggle(draftException); onClose(); };
  const canApply = !(isEmptyFilter(draft, draftException) && isEmptyFilter(values, exceptionOnly));
  const single = draft.dateMode !== "range";

  return (
    <>
      <div className="bl-drawer-backdrop" onClick={onClose} aria-hidden />
      <aside className="bl-drawer" role="dialog" aria-label="Filter invoices">
        <div className="bl-drawer-hd">
          <span>Filter</span>
          <button type="button" className="bl-drawer-x" onClick={onClose} aria-label="Close filter">
            <svg viewBox="0 0 14 14" aria-hidden><path d="M3 3l8 8M11 3l-8 8"/></svg>
          </button>
        </div>
        <div className="bl-drawer-body">
          <section className="bl-fsec">
            <div className="bl-fsec-lbl">Exception Invoices</div>
            <label className="bl-fcheck">
              <input type="checkbox" checked={draftException} onChange={(e) => setDraftException(e.target.checked)} />
              <span>Only show invoices with exceptions</span>
              {exceptionCount > 0 && <span className="bl-fcount">{exceptionCount}</span>}
            </label>
          </section>

          <section className="bl-fsec">
            <div className="bl-fsec-lbl">Customer</div>
            <div className={`bl-fsearch${custSearch ? " filled" : ""}`}>
              <svg viewBox="0 0 14 14" aria-hidden><circle cx="6" cy="6" r="4"/><path d="M9 9l3 3"/></svg>
              <input value={custSearch} onChange={(e) => setCustSearch(e.target.value)} placeholder="Search Customer" aria-label="Search customer" />
              {custSearch && <button type="button" className="bl-fsearch-x" onClick={() => setCustSearch("")} aria-label="Clear customer search">×</button>}
            </div>
            {filteredC.length === 0 ? (
              <div className="bl-fempty">
                <div className="bl-fempty-t">No results for "{custSearch}"</div>
                <div className="bl-fempty-s">No customers match your search. Try different keywords.</div>
              </div>
            ) : (
              <div className="bl-flist">
                {filteredC.map((c) => (
                  <label key={c.id} className="bl-fcheck">
                    <input type="checkbox" checked={draft.customers.has(c.id)} onChange={() => toggleIn("customers", c.id)} />
                    <span>{c.name}</span>
                  </label>
                ))}
              </div>
            )}
          </section>

          <section className="bl-fsec">
            <div className="bl-fsec-lbl">Relationship Tier</div>
            <div className="bl-chips">
              {[["strategic", "Strategic"], ["standard", "Standard"], ["at_risk", "In Dispute"]].map(([k, lbl]) => (
                <button type="button" key={k} aria-pressed={draft.tier.has(k)} className={`bl-chip${draft.tier.has(k) ? " on" : ""}`} onClick={() => toggleIn("tier", k)}>{lbl}</button>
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
                <button type="button" className={draft.dateField === "date" ? "on" : ""} onClick={() => update({ dateField: "date" })}>Invoice Date</button>
                <button type="button" className={draft.dateField === "due" ? "on" : ""} onClick={() => update({ dateField: "due" })}>Due Date</button>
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
          <button type="button" className="bl-link" onClick={reset}>Reset filter</button>
          <button type="button" className="bl-btn primary" disabled={!canApply} onClick={apply}>Apply Filter</button>
        </div>
      </aside>
    </>
  );
}

const AISvg = () => (
  <svg viewBox="0 0 24 24"><path d="M12 2L2 7l10 5 10-5-10-5z"/></svg>
);

// Tabs → workflow status. "jatuhtempo" is the overdue view (deep link only).
const TAB_STATUS = { review: "PENDING_REVIEW", approved: "APPROVED", posted: "POSTED", onhold: "ON_HOLD", draft: "DRAFT" };
// Accept old / alternative keys in ?tab= so existing links still land.
const TAB_ALIASES = { semua: "all", sent: "posted", paid: "posted", "pending-review": "review", hold: "onhold", overdue: "jatuhtempo" };

// ─── Page ───────────────────────────────────────────────────────────────────

export default function InvoicesPage() {
  const navigate = useNavigate();
  const { invoices, addInvoice, updateInvoice } = useInvoices();
  const { customers, tierOf } = useCustomers();
  const { user, hasCapability } = useCurrentUser();
  const canTransact = hasCapability("ar.transact");   // AR Staff — drafts + submits
  const canApprove = hasCapability("ar.approve");     // Finance Manager
  // Approver POV: can approve but not prepare — sees the review queue only.
  const isReviewer = canApprove && !canTransact;

  // Exception engine — per-invoice severity summary (invoiceStatus.js). An
  // invoice "has an exception" when it carries an open blocking or review flag.
  const flagMap = useMemo(() => {
    const ctx = buildFlagContext(invoices);
    const m = {};
    for (const inv of invoices) m[inv.id] = flagSummary(inv, ctx);
    return m;
  }, [invoices]);
  const hasException = (inv) => {
    const s = flagMap[inv.id];
    return !!s && s.openBlocking + s.openReview > 0;
  };

  const [search, setSearch] = useState("");
  const [tab, setTab] = useState(() => (isReviewer ? "review" : "all"));
  const [exceptionFilter, setExceptionFilter] = useState(false);
  const [sortChoice, setSortChoice] = useState(null);
  const [filterValues, setFilterValues] = useState(EMPTY_FILTERS);
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);
  const [rowsMenuOpen, setRowsMenuOpen] = useState(false);

  const [checked, setChecked] = useState(() => new Set());
  const [menuOpenFor, setMenuOpenFor] = useState(null);
  const [sortPopOpen, setSortPopOpen] = useState(false);
  const [filterPopOpen, setFilterPopOpen] = useState(false);

  const [choiceOpen, setChoiceOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiSeedQuestion, setAiSeedQuestion] = useState(null);

  const [toast, setToast] = useState("");
  const toastTmr = useRef(null);
  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 1800);
  }

  // Customer full-name tooltip — only when the name is truncated in its cell.
  const [custTip, setCustTip] = useState(null); // { name, x, y }
  function onCustomerHover(el, name) {
    if (el.scrollWidth <= el.clientWidth) return;
    const r = el.getBoundingClientRect();
    setCustTip({ name, x: r.left + r.width / 2, y: r.bottom + 6 });
  }
  const onCustomerLeave = () => setCustTip(null);

  const aiContext = useMemo(() => makeInvoicesAiContext(invoices), [invoices]);
  function askAi(question) {
    setAiSeedQuestion(question);
    setAiOpen(true);
  }

  // ── Tab counts ─────────────────────────────────────────────────────────
  const tabCounts = useMemo(() => {
    const byStatus = (s) => invoices.filter((i) => workflowStatus(i) === s).length;
    return {
      all: invoices.length,
      review: byStatus("PENDING_REVIEW"),
      approved: byStatus("APPROVED"),
      posted: byStatus("POSTED"),
      onhold: byStatus("ON_HOLD"),
      draft: byStatus("DRAFT"),
    };
  }, [invoices]);

  // Staff: All · Pending Review · Approved · Posted · On Hold · Draft.
  // Approver: Pending Review · Approved · Posted · On Hold.
  const allTabs = [
    { k: "all",      lbl: "All",            count: tabCounts.all },
    { k: "review",   lbl: "Pending Review", count: tabCounts.review },
    { k: "approved", lbl: "Approved",       count: tabCounts.approved },
    { k: "posted",   lbl: "Posted",         count: tabCounts.posted },
    { k: "onhold",   lbl: "On Hold",        count: tabCounts.onhold },
    { k: "draft",    lbl: "Draft",          count: tabCounts.draft },
  ];
  const tabs = isReviewer ? allTabs.filter((t) => t.k !== "all" && t.k !== "draft") : allTabs;
  const onOverdueView = tab === "jatuhtempo";
  // Switching persona (staff ↔ approver) can strand the page on a tab the new
  // role doesn't have — fall back to its first tab.
  useEffect(() => {
    if (tab !== "jatuhtempo" && !tabs.some((t) => t.k === tab)) setTab(tabs[0].k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReviewer]);

  // ── Corpus (tab) ───────────────────────────────────────────────────────
  const corpus = useMemo(() => {
    if (onOverdueView) return invoices.filter(isOverdue);
    const st = TAB_STATUS[tab];
    return st ? invoices.filter((i) => workflowStatus(i) === st) : invoices;
  }, [invoices, tab, onOverdueView]);

  const customersInCorpus = useMemo(() => {
    const byId = new Map();
    for (const inv of corpus) {
      if (!inv.customer || byId.has(inv.customer)) continue;
      const c = customers.find((x) => x.id === inv.customer);
      byId.set(inv.customer, { id: inv.customer, name: c?.name || inv.customerName || inv.customer, code: c?.code || inv.custCode || "" });
    }
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [corpus, customers]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (filterValues.customers.size > 0) n++;
    if (filterValues.minAmount !== "" || filterValues.maxAmount !== "") n++;
    if (filterValues.dateFrom !== "" || filterValues.dateTo !== "") n++;
    if (filterValues.tier.size > 0) n++;
    return n;
  }, [filterValues]);
  const hasActiveFilters = activeFilterCount > 0 || sortChoice !== null;

  // ── Filters + search ───────────────────────────────────────────────────
  const filteredRows = useMemo(() => {
    let list = corpus;
    if (filterValues.customers.size > 0) list = list.filter((i) => filterValues.customers.has(i.customer));
    if (filterValues.tier.size > 0) list = list.filter((i) => filterValues.tier.has(tierOf(i.customer)));
    const min = filterValues.minAmount === "" ? null : Number(filterValues.minAmount);
    const max = filterValues.maxAmount === "" ? null : Number(filterValues.maxAmount);
    if (min != null && !isNaN(min)) list = list.filter((i) => (i.total || 0) >= min);
    if (max != null && !isNaN(max)) list = list.filter((i) => (i.total || 0) <= max);
    const fld = (i) => i[filterValues.dateField] || "";
    const { dateMode = "range", dateFrom, dateTo } = filterValues;
    if (dateFrom) {
      if (dateMode === "is")          list = list.filter((i) => fld(i) === dateFrom);
      else if (dateMode === "before") list = list.filter((i) => fld(i) && fld(i) < dateFrom);
      else if (dateMode === "after")  list = list.filter((i) => fld(i) > dateFrom);
      else                            list = list.filter((i) => fld(i) >= dateFrom);
    }
    if (dateTo && dateMode === "range") list = list.filter((i) => fld(i) <= dateTo);
    if (exceptionFilter) list = list.filter(hasException);

    // Search scope: invoice number (Klay no., printed no., record id), customer
    // code, customer name, and line-item description.
    const q = search.toLowerCase().trim();
    if (q) list = list.filter((i) =>
      i.id.toLowerCase().includes(q) ||
      displayNo(i).toLowerCase().includes(q) ||
      (i.invNo && i.invNo.toLowerCase().includes(q)) ||
      (i.pdf?.uploadedNo && i.pdf.uploadedNo.toLowerCase().includes(q)) ||
      (i.custCode && i.custCode.toLowerCase().includes(q)) ||
      (i.customerName || "").toLowerCase().includes(q) ||
      (Array.isArray(i.items) && i.items.some((it) => (it.desc || "").toLowerCase().includes(q))),
    );
    return list.map(toRow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [corpus, filterValues, search, exceptionFilter, tierOf, flagMap]);

  const exceptionCountInCorpus = useMemo(() => corpus.filter(hasException).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [corpus, flagMap]);

  // ── Sort ───────────────────────────────────────────────────────────────
  const effectiveSort = sortChoice || (onOverdueView ? "days-late-desc" : "urgency-desc");
  const sortedRows = useMemo(() => {
    const arr = [...filteredRows];
    switch (effectiveSort) {
      case "urgency-desc":   arr.sort((a, b) => urgencyScore(b.raw, flagMap[b.id]) - urgencyScore(a.raw, flagMap[a.id])); break;
      case "days-late-desc": arr.sort((a, b) => b.daysLate - a.daysLate); break;
      case "date-desc":      arr.sort((a, b) => (b.raw.date || "").localeCompare(a.raw.date || "")); break;
      case "date-asc":       arr.sort((a, b) => (a.raw.date || "").localeCompare(b.raw.date || "")); break;
      case "total-desc":     arr.sort((a, b) => b.total - a.total); break;
      case "total-asc":      arr.sort((a, b) => a.total - b.total); break;
      case "customer-asc":   arr.sort((a, b) => a.co.localeCompare(b.co)); break;
      case "customer-desc":  arr.sort((a, b) => b.co.localeCompare(a.co)); break;
      default: break;
    }
    return arr;
  }, [filteredRows, effectiveSort, flagMap]);

  // ── Pagination ─────────────────────────────────────────────────────────
  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const curPage = Math.min(page, pageCount);
  const pageRows = sortedRows.slice((curPage - 1) * pageSize, curPage * pageSize);
  useEffect(() => { setPage(1); }, [tab, search, filterValues, exceptionFilter, effectiveSort, pageSize]);

  const pageTotal = pageRows.reduce((s, r) => s + r.total, 0);
  const selectedTotal = filteredRows.filter((r) => checked.has(r.id)).reduce((s, r) => s + r.total, 0);

  // ── Handlers ───────────────────────────────────────────────────────────
  function toggleRow(id) {
    setChecked((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }
  function clearChecks() { setChecked(new Set()); }
  function selectTab(t) {
    const k = TAB_ALIASES[t] || t;
    const allowed = k === "jatuhtempo" || tabs.some((x) => x.k === k);
    setTab(allowed ? k : tabs[0].k);
    clearChecks();
  }

  // Deep links: /invoices?tab=draft|jatuhtempo|review… (Home tasks / insights)
  // and /invoices?open=<id> (Cash Position & Aging) → the Invoice detail page.
  const [focusParams, setFocusParams] = useSearchParams();
  useEffect(() => {
    const open = focusParams.get("open");
    if (open) { navigate(`/invoices/${encodeURIComponent(open)}`, { replace: true }); return; }
    const t = focusParams.get("tab");
    const card = focusParams.get("card");
    if (!t && !card) return;
    if (t) selectTab(t);
    else if (card === "overdue" || card === "overdueMonth") selectTab("jatuhtempo");
    setFocusParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Global Klay launcher → this page's chat drawer.
  useEffect(() => {
    const onOpenChat = (e) => askAi(e.detail?.question || "");
    window.addEventListener("klay:open-chat", onOpenChat);
    return () => window.removeEventListener("klay:open-chat", onOpenChat);
  }, []);

  // "Open N results in table" from a chat reply → map the question onto the
  // list's own controls (overdue view, amount floor, draft tab, or search).
  useEffect(() => {
    const onApply = (e) => {
      const q = (e.detail?.query || "").toLowerCase();
      setAiOpen(false);
      setAiSeedQuestion(null);
      setExceptionFilter(false);
      setFilterValues(EMPTY_FILTERS);
      setSearch("");
      let applied = false;
      if (/\boverdue\b|\blate\b/.test(q)) { setTab("jatuhtempo"); applied = true; }
      else if (/\bdrafts?\b/.test(q) && !isReviewer) { setTab("draft"); applied = true; }
      else setTab(isReviewer ? "review" : "all");
      const m = q.match(/(\d+(?:[.,]\d+)?)\s*([mb])\b/);
      if (m) {
        const n = Math.round(parseFloat(m[1].replace(",", ".")) * (m[2] === "b" ? 1e9 : 1e6));
        setFilterValues({ ...EMPTY_FILTERS, minAmount: String(n) });
        applied = true;
      }
      if (!applied) setSearch(e.detail?.query || "");
      const n = e.detail?.count;
      showToast(typeof n === "number" ? `${n} invoice${n === 1 ? "" : "s"} — filter applied` : "Filter applied");
    };
    window.addEventListener("klay:apply-filters", onApply);
    return () => window.removeEventListener("klay:apply-filters", onApply);
  }, [isReviewer]);

  function resetAll() {
    setSortChoice(null);
    setFilterValues(EMPTY_FILTERS);
    setSearch("");
  }

  function exportCsv() {
    const headers = ["Invoice Number", "Customer Code", "Customer", "Invoice Date", "Payment Due Date", "Days Late", "Posting Date", "Journal Status", "Payment Status", "Total (IDR)"];
    const esc = (v) => {
      const s = String(v == null ? "" : v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [headers.join(",")];
    const rows = checked.size > 0 ? sortedRows.filter((r) => checked.has(r.id)) : pageRows;
    for (const r of rows) {
      lines.push([r.no, r.raw.custCode || "", r.co, r.tgl, r.due, r.daysLate || "", r.postingDate || "", STATUS_LABEL[r.ws] || r.ws, PAY_LABEL[r.payKey], r.total].map(esc).join(","));
    }
    const blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `klay-invoices-${tab}-${isoDay(TODAY).replace(/-/g, "")}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`${rows.length} invoice${rows.length === 1 ? "" : "s"} exported to CSV`);
  }

  const approverName = user?.name || "Approver";
  function approve(inv) {
    updateInvoice(inv.id, { approval: "approved" }, { type: "approved", action: "Approved", by: approverName });
  }

  // Duplicate → a new Draft with the same customer, lines and terms, dated today.
  function duplicate(inv) {
    const today = isoDay(TODAY);
    const term = inv.date && inv.due ? dayDiff(inv.due, inv.date) : 30;
    const keepPdf = inv.pdf && inv.source !== "upload";
    const rec = addInvoice({
      customer: inv.customer,
      customerName: inv.customerName,
      custCode: inv.custCode,
      custEmail: inv.custEmail,
      custPO: inv.custPO,
      date: today,
      due: addDays(today, term),
      dpp: inv.dpp,
      ppn: inv.ppn,
      pph23: inv.pph23,
      total: inv.total,
      items: (inv.items || []).map((it) => ({ ...it })),
      memo: inv.memo,
      approval: "draft",
      ...(keepPdf ? { pdf: { ...inv.pdf } } : {}),
    });
    showToast(`Duplicated ${displayNo(inv)} as draft ${rec.id}`);
  }

  function onRowAction(action, inv) {
    setMenuOpenFor(null);
    const no = displayNo(inv);
    if (action === "edit") navigate(`/invoices/new?edit=${encodeURIComponent(inv.id)}`);
    else if (action === "approve") { approve(inv); showToast(`${no} approved`); }
    else if (action === "duplicate") duplicate(inv);
    else if (action === "cancel") {
      updateInvoice(inv.id, { approval: "canceled" }, { type: "canceled", action: "Canceled", by: user?.name || "User" });
      showToast(`${no} canceled`);
    }
  }

  // Bulk approve — selected rows that are Pending Review.
  const selectedReview = sortedRows.filter((r) => checked.has(r.id) && r.ws === "PENDING_REVIEW");
  function bulkApprove() {
    for (const r of selectedReview) approve(r.raw);
    const n = selectedReview.length;
    showToast(`${n} invoice${n === 1 ? "" : "s"} approved`);
    clearChecks();
  }

  // Header checkbox selects / clears the rows on the current page.
  const pageIds = pageRows.map((r) => r.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => checked.has(id));
  const someOnPage = pageIds.some((id) => checked.has(id));
  function togglePage() {
    setChecked((prev) => {
      const next = new Set(prev);
      if (allOnPage) pageIds.forEach((id) => next.delete(id));
      else pageIds.forEach((id) => next.add(id));
      return next;
    });
  }

  // Page buttons: 1 … 4 5 6 … 12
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

  const filterCount = activeFilterCount + (exceptionFilter ? 1 : 0);
  const q = search.trim();
  const roles = { canTransact, canApprove };

  return (
    <div className="lg-page bl-page">
      <div className="lg-scroll-container">
        <div className="bl-head">
          <div>
            <h1 className="bl-title">Invoices</h1>
            <p className="bl-sub">
              {isReviewer
                ? "Invoices awaiting your review. Approve or reject each one before it's posted."
                : "Manage all your invoices and keep track of outstanding receivables."}
            </p>
          </div>
          {canTransact && (
            <button type="button" className="bl-btn primary" onClick={() => setChoiceOpen(true)}>
              <svg viewBox="0 0 16 16" aria-hidden><path d="M8 3v10M3 8h10"/></svg>
              Create Invoice
            </button>
          )}
        </div>

        <div className="bl-tabs" role="tablist">
          {tabs.map((t) => (
            <button
              type="button"
              role="tab"
              aria-selected={tab === t.k}
              key={t.k}
              className={`bl-tab${tab === t.k ? " active" : ""}`}
              onClick={() => selectTab(t.k)}
            >
              {t.lbl}
              <span className="bl-tab-count">{t.count}</span>
            </button>
          ))}
        </div>

        <div className="bl-body">
          <div className="bl-toolbar">
            <div className="bl-search">
              <svg viewBox="0 0 14 14" aria-hidden><circle cx="6" cy="6" r="4"/><path d="M9 9l3 3"/></svg>
              <input
                placeholder="Search invoice number, customer code, customer name, or item"
                aria-label="Search invoices"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && <button type="button" className="bl-search-x" onClick={() => setSearch("")} aria-label="Clear search">×</button>}
            </div>
            <div className="bl-toolbar-right">
              {hasActiveFilters && <button type="button" className="bl-link" onClick={resetAll}>Reset all</button>}
              <button type="button" className={`bl-btn outline${filterCount > 0 ? " active" : ""}`} onClick={() => { setFilterPopOpen(true); setSortPopOpen(false); }}>
                <svg viewBox="0 0 16 16" aria-hidden><path d="M2.5 3h11l-4.2 5v4.5l-2.6 1V8z"/></svg>
                Filter
                {filterCount > 0 && <span className="bl-btn-badge">{filterCount}</span>}
              </button>
              <div className="bl-sort-wrap">
                <button type="button" className="bl-btn outline" aria-haspopup="menu" aria-expanded={sortPopOpen} onClick={() => { setSortPopOpen(!sortPopOpen); setFilterPopOpen(false); }}>
                  <svg viewBox="0 0 16 16" aria-hidden><path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3"/></svg>
                  Sort by: {SORT_LABELS[effectiveSort]}
                  {effectiveSort === "urgency-desc" && (
                    <span
                      className="bl-hint"
                      title="Invoices that need attention today are shown first — blocking exceptions, then those waiting on review or on hold, then overdue posted invoices by days late."
                      aria-label="How urgency sort works"
                    >?</span>
                  )}
                  <svg className="bl-caret" viewBox="0 0 16 16" aria-hidden><path d="M4 6l4 4 4-4"/></svg>
                </button>
                {sortPopOpen && (
                  <SortPopover
                    value={effectiveSort}
                    onPick={(v) => { setSortChoice(v); setSortPopOpen(false); }}
                    onReset={() => { setSortChoice(null); setSortPopOpen(false); }}
                    onClose={() => setSortPopOpen(false)}
                  />
                )}
              </div>
            </div>
          </div>

          {onOverdueView && (
            <div className="il-view-chip">
              <span>Showing overdue invoices — posted, unpaid and past due</span>
              <button type="button" className="bl-link" onClick={() => selectTab(tabs[0].k)}>Clear</button>
            </div>
          )}

          <div className="bl-table-card">
            <div className="bl-table-scroll">
              <div className="bl-grid bl-thead" role="row">
                <div className="bl-c-check">
                  <input
                    type="checkbox"
                    className="bl-check"
                    aria-label="Select all invoices on this page"
                    checked={allOnPage}
                    ref={(el) => { if (el) el.indeterminate = someOnPage && !allOnPage; }}
                    onChange={togglePage}
                    disabled={pageIds.length === 0}
                  />
                </div>
                <div>Invoice Number</div>
                <div>Customer</div>
                <div>Invoice Date</div>
                <div>Payment Due Date</div>
                <div>Posting Date</div>
                <div>Journal Status</div>
                <div>Payment Status</div>
                <div className="bl-c-total">Total (IDR)</div>
                <div className="bl-c-action">Action</div>
              </div>

              {sortedRows.length === 0 ? (
                <div className="bl-empty">
                  {invoices.length === 0 ? (
                    <>
                      <div className="bl-empty-t">No invoices yet</div>
                      <div className="bl-empty-s">Add your first invoice to start tracking outstanding receivables.</div>
                    </>
                  ) : q ? (
                    <>
                      <div className="bl-empty-t">No results for "{q}"</div>
                      <div className="bl-empty-s">No invoices match your search. Try different keywords.</div>
                    </>
                  ) : filterCount > 0 ? (
                    <>
                      <div className="bl-empty-t">No invoices match these filters</div>
                      <div className="bl-empty-s">Try changing or resetting the filters.</div>
                      <button type="button" className="bl-btn outline sm" onClick={() => { resetAll(); setExceptionFilter(false); }}>Reset filter</button>
                    </>
                  ) : (
                    <>
                      <div className="bl-empty-t">Nothing here yet</div>
                      <div className="bl-empty-s">No invoices are in this status right now.</div>
                    </>
                  )}
                </div>
              ) : (
                pageRows.map((r) => {
                  const actions = rowActionsFor(r.raw, roles);
                  return (
                    <div key={r.id} className="bl-row-wrap" data-inv-row={r.id}>
                      <LedgerRow
                        r={r}
                        tier={tierOf(r.raw.customer)}
                        flags={flagMap[r.id]}
                        isChecked={checked.has(r.id)}
                        onCheck={toggleRow}
                        onClick={() => navigate(`/invoices/${encodeURIComponent(r.id)}`)}
                        onKebab={(id) => setMenuOpenFor(menuOpenFor === id ? null : id)}
                        showKebab={actions.length > 0}
                        onCustomerHover={onCustomerHover}
                        onCustomerLeave={onCustomerLeave}
                      />
                      {menuOpenFor === r.id && (
                        <RowMenu inv={r.raw} actions={actions} onClose={() => setMenuOpenFor(null)} onAction={onRowAction} />
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {sortedRows.length > 0 && (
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
      </div>{/* /lg-scroll-container */}

      {/* ── Footer: count, subtotal, export, bulk approve ──────────────── */}
      <div className="bl-footer">
        <div className="bl-footer-left">
          {checked.size > 0 && (
            <>
              <span><b className="bl-num">{checked.size}</b> Selected</span>
              <button type="button" className="bl-fbtn" onClick={clearChecks}>
                <svg viewBox="0 0 14 14" aria-hidden><path d="M4 4l6 6M10 4l-6 6"/></svg>Clear
              </button>
            </>
          )}
          <span className="bl-footer-showing">Showing <b className="bl-num">{filteredRows.length}</b> invoices</span>
        </div>
        <div className="bl-footer-right">
          <span className="bl-footer-lbl">{checked.size > 0 ? "Subtotal selected" : "Subtotal page"}</span>
          <span className="bl-footer-total">IDR {fmtIdr(checked.size > 0 ? selectedTotal : pageTotal)}</span>
          <button type="button" className="bl-fbtn" onClick={exportCsv} disabled={sortedRows.length === 0}>
            <svg viewBox="0 0 14 14" aria-hidden><path d="M7 2v7M4 6.5L7 9.5l3-3M2.5 12h9"/></svg>
            {checked.size > 0 ? `Export ${checked.size} Selected` : "Export Visible"}
          </button>
          {checked.size > 0 && canApprove && (
            <button
              type="button"
              className="bl-fbtn light"
              onClick={bulkApprove}
              disabled={selectedReview.length === 0}
              title={selectedReview.length === 0 ? "Only Pending Review invoices can be approved" : undefined}
            >
              <svg viewBox="0 0 14 14" aria-hidden><path d="M3 7.5l2.5 2.5L11 4.5"/></svg>
              Approve Invoices{selectedReview.length > 0 && selectedReview.length !== checked.size ? ` (${selectedReview.length})` : ""}
            </button>
          )}
        </div>
      </div>

      {filterPopOpen && (
        <FilterDrawer
          values={filterValues}
          onChange={setFilterValues}
          customers={customersInCorpus}
          exceptionOnly={exceptionFilter}
          onExceptionToggle={setExceptionFilter}
          exceptionCount={exceptionCountInCorpus}
          onClose={() => setFilterPopOpen(false)}
        />
      )}

      {custTip && (
        <div className="il-tip" style={{ left: custTip.x + "px", top: custTip.y + "px" }} role="tooltip">{custTip.name}</div>
      )}

      {/* ── Create Invoice: the one step before the form ──────────────
          Upload a PDF made outside Klay (Klay reads it and records it), or
          create the PDF here from a KLAY template — picked right here, so
          the form opens with no further popups. */}
      {choiceOpen && (
        <div className="modal-overlay open" onClick={() => setChoiceOpen(false)}>
          <div className="choice-box ic-choice" role="dialog" aria-modal="true" aria-labelledby="ic-choice-title" onClick={(e) => e.stopPropagation()}>
            <div className="choice-head">
              <div className="choice-title" id="ic-choice-title">Create Invoice</div>
              <button className="choice-close" onClick={() => setChoiceOpen(false)} aria-label="Close">
                <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
            <div className="method-cards">
              <button type="button" className="method-card" onClick={() => { setChoiceOpen(false); navigate("/invoices/new?mode=upload"); }}>
                <div className="method-icon upload">
                  <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                </div>
                <div className="method-title">Upload existing PDF</div>
                <div className="method-sub">Already made the invoice elsewhere? Upload the PDF. Klay reads it and records it with the next invoice number.</div>
                <span className="method-tag ai"><AISvg />Read by Klay AI</span>
              </button>
              <div className="method-card ic-tpl-card">
                <div className="method-icon manual">
                  <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>
                </div>
                <div className="method-title">Create PDF from a template</div>
                <div className="method-sub">Fill in the details and Klay makes the PDF. Pick a template:</div>
                <div className="ic-tpl-list" role="group" aria-label="Invoice templates">
                  {INVOICE_TEMPLATES.map((t) => (
                    <button type="button" key={t.id} className="ic-tpl-opt" onClick={() => { setChoiceOpen(false); navigate(`/invoices/new?mode=template&template=${t.id}`); }}>
                      <span className="ic-tpl-name">{t.name}{t.id === DEFAULT_TEMPLATE_ID && <span className="ic-tpl-default">Default</span>}</span>
                      <span className="ic-tpl-desc">{t.description}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast show">{toast}</div>}

      {/* ── Klay AI chat drawer ─────────────────────────────────────── */}
      <div
        className={`ai-backdrop${aiOpen ? " open" : ""}`}
        onClick={() => { setAiOpen(false); }}
        aria-hidden={!aiOpen}
      />
      <AiChatDrawer
        open={aiOpen}
        onClose={() => { setAiOpen(false); setAiSeedQuestion(null); }}
        initialQuestion={aiSeedQuestion}
        onConsumedInitialQuestion={() => setAiSeedQuestion(null)}
        context={aiContext}
        contextLabel="Invoices"
      />
    </div>
  );
}
