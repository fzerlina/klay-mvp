import { useState, useMemo, useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { VENDORS as vendors } from "../data/seed/vendors";
import { TODAY, daysSince } from "../lib/clock";
import { formatDateEn } from "../lib/format";
import {
  DEMO_OVERRIDES,
  STATUS_LABEL,
  workflowStatus,
  statusCause,
  isReturned,
  isApPeriodLocked,
  billPeriod,
  sourceChannelFor,
  urgencyScore,
} from "../lib/billStatus";
import { flagSummary } from "../lib/reviewWorkflow";
import { useBills } from "../state/BillsContext";
import { useVendors } from "../state/VendorsContext";
import { useClosePeriod } from "../state/ClosePeriodContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { PAYMENT_STATUS_META } from "../state/PaymentsContext";
import { paymentStatusOf } from "../lib/paymentStage";
import AiChatDrawer, { SparkleIcon as DrawerSparkle } from "./AiChatDrawer";
import { computeBillsInsights, makeBillsAiContext } from "./ai-bills-context";
import "./modules.css";
import "./invoices-ledger.css";
import "./bills-list.css";

// ─── Helpers ────────────────────────────────────────────────────────────────

function fmtRp(n) {
  if (n == null) return "—";
  return n.toLocaleString("id-ID", { maximumFractionDigits: 0 });
}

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

function toRow(b) {
  const v = vendors.find((x) => x.id === b.vendor);
  const dOver = daysSince(b.due);
  // Posting date — when the bill was committed to the GL, from the "posted"
  // audit entry. Null until the bill is Posted.
  const postedAt = (b.audit || []).find((a) => a.type === "posted")?.date;
  // Amounts are always stored in IDR (the entity's functional currency).
  return {
    id: b.id,
    no: b.invNo === "—" || !b.invNo ? b.id : b.invNo,
    tgl: formatDate(b.date),
    co: b.vendorName,
    addr: v?.address || "",
    due: formatDate(b.due),
    postingDate: postedAt ? formatDate(postedAt) : null,
    daysOverdue: dOver,
    total: b.total,                                                          // IDR
    sisa: b.sisa,
    approval: b.approval,
    pay: b.pay,
    grn: b.grn,
    isAI: b.isAI,
    raw: b,
  };
}

const AGING_BUCKETS = [
  { key: "90+",    lbl: "Overdue > 90 days",    minDays: 90, maxDaysCap: 150, tone: "danger" },
  { key: "60-90",  lbl: "Overdue 60-90 days", minDays: 60, maxDaysCap: 90,  tone: "danger" },
  { key: "30-60",  lbl: "Overdue 30-60 days", minDays: 30, maxDaysCap: 60,  tone: "warn"   },
  { key: "0-30",   lbl: "Overdue < 30 days",    minDays:  0, maxDaysCap: 30,  tone: "warn"   },
];
function bucketOf(d) {
  if (d >= 90) return "90+";
  if (d >= 60) return "60-90";
  if (d >= 30) return "30-60";
  if (d >= 0)  return "0-30";
  return null;
}

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function formatMonthLabel(yyyymm) {
  if (!yyyymm || yyyymm.length < 7) return "—";
  const [y, m] = yyyymm.split("-");
  return `${MONTHS_EN[parseInt(m, 10) - 1] || m} ${y}`;
}

// ─── Components ─────────────────────────────────────────────────────────────

function SourceChannelIcon({ channel }) {
  const titleByChannel = {
    email: "Ingested from email",
    upload: "Uploaded manually",
    recurring: "Recurring bill from template",
  };
  return (
    <span className={`bp-source-icon bp-source-${channel}`} title={titleByChannel[channel] || channel} aria-label={titleByChannel[channel] || channel}>
      {channel === "email" && (
        <svg viewBox="0 0 12 12" aria-hidden><rect x="1.5" y="2.5" width="9" height="7" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2"/><path d="M2 3.2l4 3 4-3" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/></svg>
      )}
      {channel === "upload" && (
        <svg viewBox="0 0 12 12" aria-hidden><path d="M6 8V2M3.5 4.5L6 2l2.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/><path d="M2.5 9h7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
      )}
      {channel === "recurring" && (
        <svg viewBox="0 0 12 12" aria-hidden><path d="M2 6a4 4 0 0 1 6.8-2.8M10 6a4 4 0 0 1-6.8 2.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/><polyline points="8.4 1.2 8.8 3.2 6.8 3.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/><polyline points="3.6 10.8 3.2 8.8 5.2 8.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>
      )}
    </span>
  );
}

// Compute the floating-preview position from the mouse coordinates so the card
// hugs the cursor (right of it if room exists; flipped to the left otherwise).
function computeVendorTooltipStyle(t) {
  const TT_W = 280;
  const TT_H = 150;
  const OFFSET = 12;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  let left = t.x + OFFSET;
  if (left + TT_W > vw - 12) left = t.x - OFFSET - TT_W;
  if (left < 12) left = 12;
  let top = t.y + OFFSET;
  if (top + TT_H > vh - 12) top = t.y - OFFSET - TT_H;
  if (top < 60) top = 60;
  return { left: left + "px", top: top + "px" };
}

function computePreviewStyle(preview) {
  const PREVIEW_W = 210;
  const PREVIEW_H = 300;
  const OFFSET = 14;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  let left = preview.x + OFFSET;
  if (left + PREVIEW_W > vw - 12) left = preview.x - OFFSET - PREVIEW_W;
  if (left < 12) left = 12;
  let top = preview.y - 20;
  if (top + PREVIEW_H > vh - 12) top = vh - PREVIEW_H - 12;
  if (top < 60) top = 60;
  return { left: left + "px", top: top + "px" };
}

// Journal-status pill tone (production Bills list): Draft grey, Pending Review
// amber, Approved blue, On Hold red, Posted green. A paid bill reads "Posted" —
// Paid is a payment fact and shows in Payment Status.
const JOURNAL_TONE = {
  DRAFT: "draft", RETURNED: "draft", PENDING_REVIEW: "review", APPROVED: "approved",
  ON_HOLD: "hold", EXCEPTION: "hold", POSTED: "posted", PAID: "posted",
};
const PAY_LABEL = { unpaid: "Unpaid", partial: "Partial Paid", paid: "Paid" };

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

function LedgerRow({ r, bucket, flags, isChecked, onCheck, onClick, onKebab, onIdHover, onIdLeave, onVendorHover, onVendorLeave, showAgingBar, showKebab = true, periodLocked = false }) {
  const isOverdue = r.pay === "overdue" && r.daysOverdue > 0;
  const ws = workflowStatus(r.raw);
  const statusLabel = ws === "PAID" ? "Posted" : (STATUS_LABEL[ws] || ws);
  const payKey = paymentStatusOf(r);
  const payMeta = PAYMENT_STATUS_META[payKey] || PAYMENT_STATUS_META.unpaid;
  const pct = isOverdue && bucket
    ? Math.min(100, Math.max(8, ((r.daysOverdue - bucket.minDays) / ((bucket.maxDaysCap - bucket.minDays) || 30)) * 100))
    : 0;
  return (
    <div className={`bl-grid bl-row${isChecked ? " checked" : ""}`} onClick={onClick}>
      <div className="bl-c-check" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" className="bl-check" checked={isChecked} onChange={() => onCheck(r.id)} aria-label={`Select ${r.id}`} />
      </div>
      <div className="bl-c-id">
        <SourceChannelIcon channel={sourceChannelFor(r.raw)} />
        <span
          className="bl-id"
          onMouseEnter={(e) => onIdHover && onIdHover(r, e.clientX, e.clientY)}
          onMouseLeave={() => onIdLeave && onIdLeave()}
        >{r.id}</span>
      </div>
      <div className="bl-c-vendor">
        <span
          className="bl-vendor"
          onMouseEnter={(e) => onVendorHover && onVendorHover(r.raw, e.clientX, e.clientY)}
          onMouseLeave={() => onVendorLeave && onVendorLeave()}
        >{r.co}</span>
      </div>
      <div className="bl-c-date">{r.tgl}</div>
      <div className="bl-c-date">
        {r.due}
        {isOverdue && <div className="bl-late">{r.daysOverdue} day{r.daysOverdue === 1 ? "" : "s"} late</div>}
      </div>
      <div className="bl-c-date">{r.postingDate || "-"}</div>
      <div className="bl-c-status">
        <span className={`bl-pill ${JOURNAL_TONE[ws] || "draft"}`}>{statusLabel}</span>
        <ExceptionLine summary={flags} />
        {periodLocked && (
          <div className="bl-lock" title="This bill's accounting period is closed — reassign it to the current open period before it can be posted.">
            <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="2.5" y="5.5" width="7" height="5" rx="0.8"/><path d="M4.2 5.5V3.8a1.8 1.8 0 0 1 3.6 0v1.7"/></svg>
            Period locked
          </div>
        )}
        {showAgingBar && isOverdue && bucket && (
          <div className="bp-status-aging">
            <div className="lg-cell-aging-track">
              <div className={`lg-cell-aging-fill${bucket?.tone === "warn" ? " warn" : ""}`} style={{ width: pct + "%" }} />
            </div>
            <div className="lg-cell-aging-scale">{bucket.minDays} ←—— {bucket.maxDaysCap} days</div>
          </div>
        )}
      </div>
      <div className="bl-c-pay">
        <span className={`bl-pay ${payMeta.tone}`}><span className="bl-pay-dot" aria-hidden />{PAY_LABEL[payKey] || payMeta.label}</span>
      </div>
      <div className="bl-c-total">{fmtIdr(r.total)}</div>
      <div className="bl-c-action" onClick={(e) => e.stopPropagation()}>
        {showKebab && (
          <button type="button" className="bl-more" onClick={() => onKebab(r.id)} aria-label={`Actions for ${r.id}`}>
            <svg viewBox="0 0 16 16" aria-hidden><circle cx="3.5" cy="8" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="12.5" cy="8" r="1.3"/></svg>
          </button>
        )}
      </div>
    </div>
  );
}

function RowMenu({ inv, onClose, onAction, canTransact = true, canApprove = true }) {
  const ref = useRef(null);
  useEffect(() => {
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [onClose]);
  // State allows the action AND the role is permitted to perform it.
  // Payment initiation lives on AP Aging, not here — Bills ends at Posted.
  const showApprove = (inv.approval === "review" || inv.approval === "draft") && canApprove;
  return (
    <div className="bl-menu bl-row-menu" ref={ref} onClick={(e) => e.stopPropagation()}>
      {canTransact && <button type="button" className="bl-menu-item" onClick={() => onAction("edit", inv)}>Edit</button>}
      {showApprove && <button type="button" className="bl-menu-item" onClick={() => onAction("approve", inv)}>Approve</button>}
      {canTransact && <button type="button" className="bl-menu-item" onClick={() => onAction("duplicate", inv)}>Duplicate</button>}
      {canTransact && <button type="button" className="bl-menu-item danger" onClick={() => onAction("archive", inv)}>Archive</button>}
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
  "vendor-asc":     "Vendor A-Z",
  "vendor-desc":    "Vendor Z-A",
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

const EMPTY_FILTERS = { vendors: new Set(), tier: new Set(), minAmount: "", maxAmount: "", dateField: "date", dateMode: "range", dateFrom: "", dateTo: "" };
const isEmptyFilter = (f, exc) => !exc && f.vendors.size === 0 && f.tier.size === 0 && f.minAmount === "" && f.maxAmount === "" && f.dateFrom === "" && f.dateTo === "";
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// Right-side Filter drawer (production): exceptions toggle, vendor checklist,
// relationship tier, amount range, date (Invoice / Due) with a mode select and
// quick ranges. Edits a draft; nothing applies until "Apply Filter".
function FilterDrawer({ values, onChange, vendors: vendorList, exceptionOnly, onExceptionToggle, exceptionCount, onClose }) {
  const [draft, setDraft] = useState(values);
  const [vendorSearch, setVendorSearch] = useState("");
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
  const filteredV = vendorList.filter((v) => !vendorSearch || v.name.toLowerCase().includes(vendorSearch.toLowerCase()));
  const reset = () => { setDraft(EMPTY_FILTERS); setDraftException(false); };
  const apply = () => { onChange(draft); onExceptionToggle(draftException); onClose(); };
  const canApply = !(isEmptyFilter(draft, draftException) && isEmptyFilter(values, exceptionOnly));
  const single = draft.dateMode !== "range";

  return (
    <>
      <div className="bl-drawer-backdrop" onClick={onClose} aria-hidden />
      <aside className="bl-drawer" role="dialog" aria-label="Filter bills">
        <div className="bl-drawer-hd">
          <span>Filter</span>
          <button type="button" className="bl-drawer-x" onClick={onClose} aria-label="Close filter">
            <svg viewBox="0 0 14 14" aria-hidden><path d="M3 3l8 8M11 3l-8 8"/></svg>
          </button>
        </div>
        <div className="bl-drawer-body">
          <section className="bl-fsec">
            <div className="bl-fsec-lbl">Exception Bills</div>
            <label className="bl-fcheck">
              <input type="checkbox" checked={draftException} onChange={(e) => setDraftException(e.target.checked)} />
              <span>Only show bills with exceptions</span>
              {exceptionCount > 0 && <span className="bl-fcount">{exceptionCount}</span>}
            </label>
          </section>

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

function BillsAiSearchPanel({ search, rows }) {
  const q = (search || "").trim();
  if (!q) return null;
  if (rows.length < 1 || rows.length > 10) return null;

  const vendorSet = new Set(rows.map((r) => r.co));
  const singleVendor = vendorSet.size === 1 ? rows[0].co : null;

  let oldestDue = null;
  for (const r of rows) {
    const d = r.raw?.due;
    if (!d) continue;
    if (!oldestDue || d < oldestDue) oldestDue = d;
  }

  const counts = { review: 0, paid: 0, draft: 0, approved: 0 };
  for (const r of rows) {
    if (r.pay === "paid") counts.paid += 1;
    else if (r.approval === "review") counts.review += 1;
    else if (r.approval === "draft") counts.draft += 1;
    else counts.approved += 1;
  }
  const workflowParts = [];
  if (counts.review) workflowParts.push(`${counts.review} in review`);
  if (counts.approved) workflowParts.push(`${counts.approved} approved`);
  if (counts.draft) workflowParts.push(`${counts.draft} draft`);
  if (counts.paid) workflowParts.push(`${counts.paid} paid`);
  const workflowSummary = workflowParts.join(", ");

  const stuck = rows.find((r) => r.pay === "overdue" || (r.approval === "review" && r.raw?.pay !== "paid"));
  let scriptLine = null;
  if (stuck) {
    if (stuck.approval === "review") {
      scriptLine = `For vendor: 'Invoice is being reviewed by the Finance Manager, opened ${stuck.daysOverdue > 0 ? `${stuck.daysOverdue} days ago` : "recently"} — likely paid in Thursday's batch payment.'`;
    } else if (stuck.daysOverdue > 0) {
      scriptLine = `For vendor: 'Bill ${stuck.no} is ${stuck.daysOverdue} days overdue — being processed for this Thursday's batch payment.'`;
    }
  }

  return (
    <div className="bp-ai-panel">
      {singleVendor && <div className="bp-ai-panel-vendor">{singleVendor}</div>}
      <div className="bp-ai-panel-body">
        {rows.length} {rows.length === 1 ? "bill matches" : "bills match"}
        {oldestDue ? ` · oldest due ${formatDate(oldestDue)}` : ""}
        {workflowSummary ? ` · ${workflowSummary}` : ""}
      </div>
      {scriptLine && (
        <div className="bp-ai-panel-script">
          <svg viewBox="0 0 12 12" aria-hidden><path d="M2 3h8v5H6.5L4 10.5V8H2z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
          <span>{scriptLine}</span>
        </div>
      )}
    </div>
  );
}

// ─── Page ───────────────────────────────────────────────────────────────────

export default function BillsPage() {
  const navigate = useNavigate();
  const { hasLevel, hasCapability } = useCurrentUser();
  const canCreate = hasLevel("ap", "transact");
  const canApprove = hasLevel("ap", "approve+post");
  // Capability-accurate task gating (roles.js): AP Staff drafts, FM approves,
  // CFO + FM post. Used by the Your-Tasks band.
  const canDraftBills = hasCapability("ap.transact");   // AP Staff
  const canApproveBills = hasCapability("ap.approve");   // Finance Manager
  const canPostBills = hasCapability("ap.post");         // CFO + FM
  const isReviewer = canApproveBills && !canDraftBills;
  const { bills } = useBills();
  const { closedThrough, autoAssignLateBills } = useClosePeriod();


  // Review-flag engine — per-bill severity summary (reviewWorkflow.js). Keyed by
  // bill id. A bill has an "exception" when it carries an open blocking or review
  // flag (advisory alone doesn't count) — the count surfaced on the table.
  const flagMap = useMemo(() => {
    const m = {};
    for (const b of bills) m[b.id] = flagSummary(b, undefined, { autoAssignLateBills });
    return m;
  }, [bills, autoAssignLateBills]);
  const hasException = (b) => {
    const s = flagMap[b.id];
    return !!s && s.openBlocking + s.openReview > 0;
  };

  const { tierOf } = useVendors();  // live vendor relationship tier
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(() => ({ kind: "tab", value: isReviewer ? "review" : "semua" }));
  const [exceptionFilter, setExceptionFilter] = useState(false);
  const [sortChoice, setSortChoice] = useState(null);
  const [groupChoice, setGroupChoice] = useState(null);
  const [filterValues, setFilterValues] = useState(EMPTY_FILTERS);
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);
  const [rowsMenuOpen, setRowsMenuOpen] = useState(false);

  const [checked, setChecked] = useState(() => new Set());
  const [menuOpenFor, setMenuOpenFor] = useState(null);
  const [collapsedGroups, setCollapsedGroups] = useState(() => new Set());

  const [sortPopOpen, setSortPopOpen] = useState(false);
  const [filterPopOpen, setFilterPopOpen] = useState(false);

  const [aiOpen, setAiOpen] = useState(false);
  const [aiSeedQuestion, setAiSeedQuestion] = useState(null);

  const [toast, setToast] = useState("");
  const toastTmr = useRef(null);

  // Row-hover preview card — fires only over the Bill ID cell. After dismiss
  // is requested (mouse leaves the cell or the preview) we wait briefly so the
  // user can move the cursor onto the preview without it vanishing.
  const [hoverPreview, setHoverPreview] = useState(null); // { row, x, y }
  const showTmr = useRef(null);
  const dismissTmr = useRef(null);
  function onIdHover(row, x, y) {
    if (dismissTmr.current) { clearTimeout(dismissTmr.current); dismissTmr.current = null; }
    if (showTmr.current) clearTimeout(showTmr.current);
    showTmr.current = setTimeout(() => setHoverPreview({ row, x, y }), 300);
  }
  function onIdLeave() {
    if (showTmr.current) { clearTimeout(showTmr.current); showTmr.current = null; }
    if (dismissTmr.current) clearTimeout(dismissTmr.current);
    dismissTmr.current = setTimeout(() => setHoverPreview(null), 180);
  }
  function onPreviewEnter() {
    if (showTmr.current) clearTimeout(showTmr.current);
    if (dismissTmr.current) { clearTimeout(dismissTmr.current); dismissTmr.current = null; }
  }
  function onPreviewLeave() {
    if (dismissTmr.current) clearTimeout(dismissTmr.current);
    dismissTmr.current = setTimeout(() => setHoverPreview(null), 120);
  }

  // Vendor-hover tooltip — name + address + contact + phone + email
  const [vendorHover, setVendorHover] = useState(null); // { vendor, x, y }
  const vendorShowTmr = useRef(null);
  const vendorDismissTmr = useRef(null);
  function onVendorHover(billRaw, x, y) {
    const vendorRec = vendors.find((v) => v.id === billRaw.vendor) || { name: billRaw.vendorName };
    if (vendorDismissTmr.current) clearTimeout(vendorDismissTmr.current);
    if (vendorShowTmr.current) clearTimeout(vendorShowTmr.current);
    vendorShowTmr.current = setTimeout(() => setVendorHover({ vendor: vendorRec, x, y }), 250);
  }
  function onVendorLeave() {
    if (vendorShowTmr.current) clearTimeout(vendorShowTmr.current);
    if (vendorDismissTmr.current) clearTimeout(vendorDismissTmr.current);
    vendorDismissTmr.current = setTimeout(() => setVendorHover(null), 150);
  }
  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 1800);
  }

  const monthPfx = useMemo(() => `${TODAY.getFullYear()}-${String(TODAY.getMonth() + 1).padStart(2, "0")}`, []);

  // ── KPIs ───────────────────────────────────────────────────────────────
  const kpis = useMemo(() => {
    const active = bills.filter((b) => b.pay !== "paid");
    const totalAP = active.reduce((s, b) => s + b.sisa, 0);
    const overdue = bills.filter((b) => b.pay === "overdue");
    const overdueThisMonth = overdue.filter((b) => b.due && b.due.startsWith(monthPfx));
    const thisMonth = bills.filter((b) => b.date && b.date.startsWith(monthPfx));
    return [
      { lbl: "Total AP",        card: "total",        val: "Rp " + fmtRp(totalAP),                                       sub: active.length + " bill active",                                       tone: "primary" },
      { lbl: "Overdue",           card: "overdue",      val: "Rp " + fmtRp(overdue.reduce((s, b) => s + b.sisa, 0)),       sub: overdue.length + " bill late",                                       tone: "danger"  },
      { lbl: "Overdue Month Ini", card: "overdueMonth", val: String(overdueThisMonth.length),                              sub: "Rp " + fmtRp(overdueThisMonth.reduce((s, b) => s + b.sisa, 0)),      tone: "warn"    },
      { lbl: "Created This Month",      card: "thisMonth",    val: "Rp " + fmtRp(thisMonth.reduce((s, b) => s + b.total, 0)),    sub: thisMonth.length + " new bill",                                      tone: "primary" },
    ];
  }, [monthPfx]);

  // "Your Tasks" rail is role-scoped: FM/Admin see the supervisory queue,
  // AP Staff see their prep queue, View Only sees read-only analytics.
  const insightsRole = canApprove ? "operator" : canCreate ? "preparer" : "viewer";
  const insights = useMemo(() => computeBillsInsights(bills, closedThrough, insightsRole), [bills, closedThrough, insightsRole]);
  const aiContext = useMemo(() => makeBillsAiContext(bills), [bills]);

  // ── New Bills summary stats (for SUMMARY + Perlu Dibayar / Pending Review / Draft / AP Outstanding cards)
  // Period-locked bills are excluded from "Due for Payment" per PRD — they can't be posted in their current state.
  const billStats = useMemo(() => {
    const verifiedReady = bills.filter((b) => workflowStatus(b) === "APPROVED" && !isApPeriodLocked(billPeriod(b), closedThrough));
    const verifiedReadySum = verifiedReady.reduce((s, b) => s + b.total, 0);
    const perluDibayar = bills.filter((b) => b.approval === "approved" && b.pay !== "paid" && !isApPeriodLocked(billPeriod(b), closedThrough));
    const perluDibayarSum = perluDibayar.reduce((s, b) => s + b.sisa, 0);
    const reviewList = bills.filter((b) => workflowStatus(b) === "PENDING_REVIEW");
    // Returned is now a Draft + label (not a status) — count via isReturned.
    const reviewSum = reviewList.reduce((s, b) => s + b.total, 0);
    const returnedList = bills.filter((b) => isReturned(b));
    const returnedSum = returnedList.reduce((s, b) => s + b.total, 0);
    const draftList = bills.filter((b) => b.approval === "draft");
    const draftSum = draftList.reduce((s, b) => s + b.total, 0);
    // AP Outstanding — SME feedback: drafts aren't real obligations to vendors,
    // so they shouldn't be counted in the headline number. Split into the
    // amount we actually owe (submitted bills, unpaid) and a separate drafts
    // sub-line shown beneath.
    const outstandingActive = bills
      .filter((b) => b.pay !== "paid" && b.approval !== "draft")
      .reduce((s, b) => s + b.sisa, 0);
    const outstandingDraft = bills
      .filter((b) => b.approval === "draft")
      .reduce((s, b) => s + (b.sisa ?? b.total ?? 0), 0);
    const outstandingDraftCount = bills.filter((b) => b.approval === "draft").length;
    return {
      verifiedReadyCount: verifiedReady.length,
      verifiedReadySum,
      perluDibayarCount: perluDibayar.length,
      perluDibayarSum,
      reviewCount: reviewList.length,
      reviewSum,
      returnedCount: returnedList.length,
      returnedSum,
      draftCount: draftList.length,
      draftSum,
      outstandingActive,
      outstandingDraft,
      outstandingDraftCount,
    };
  }, [bills, closedThrough]);

  // ── AP Outstanding breakdown ────────────────────────────────────────────
  // Partitions the outstanding set (unpaid, non-draft) into four MUTUALLY
  // EXCLUSIVE buckets that sum exactly to the headline balance. Period-locked
  // takes precedence over the due-date timeline: a locked bill can't be paid
  // until it's reassigned, so it sits in `locked` even when its due date has
  // passed — that's what keeps the four numbers reconciling to the total.
  const apo = useMemo(() => {
    const todayKey = TODAY.toISOString().slice(0, 10);
    const in7 = new Date(TODAY); in7.setDate(TODAY.getDate() + 7);
    const in7Key = in7.toISOString().slice(0, 10);
    const mk = () => ({ count: 0, sum: 0 });
    const b = { notYetDue: mk(), due7: mk(), overdue: mk(), locked: mk() };
    for (const bill of bills) {
      if (bill.pay === "paid" || bill.approval === "draft") continue;
      const amt = bill.sisa ?? bill.total ?? 0;
      // Only UN-POSTED bills need reassignment. A posted bill in a now-closed
      // period was posted when the period was open — it ages by due date, it
      // doesn't reassign. (Matches the per-row "Period locked" badge gate.)
      if (!bill.je_number && isApPeriodLocked(billPeriod(bill), closedThrough)) { b.locked.count++; b.locked.sum += amt; continue; }
      const due = bill.due || "";
      if (due && due < todayKey)       { b.overdue.count++;   b.overdue.sum += amt; }
      else if (due && due <= in7Key)   { b.due7.count++;      b.due7.sum += amt; }
      else                             { b.notYetDue.count++; b.notYetDue.sum += amt; }
    }
    const total = b.notYetDue.sum + b.due7.sum + b.overdue.sum + b.locked.sum;
    return { ...b, total };
  }, [bills, closedThrough]);

  // Analytical insights for the Insights panel — vendor concentration + largest
  // exposure. Action items live in the task band, not here.
  const insightItems = useMemo(() => insights.filter((it) => ["vendorConcentration", "largest"].includes(it.id)), [insights]);


  function askAi(question) {
    setAiSeedQuestion(question);
    setAiOpen(true);
  }

  // ── Tab counts ─────────────────────────────────────────────────────────
  const tabCounts = useMemo(() => {
    const byStatus = (s) => bills.filter((b) => workflowStatus(b) === s).length;
    return {
      semua:      bills.length,
      // Pending Review tab = PENDING_REVIEW only. Returned bills are Drafts
      // carrying a "Returned" flag, so they count under Draft, not here.
      review:     byStatus("PENDING_REVIEW"),
      approved:   byStatus("APPROVED"),
      posted:     byStatus("POSTED"),
      draft:      byStatus("DRAFT"),
      onhold:     byStatus("ON_HOLD"),
      jatuhtempo: bills.filter((b) => b.pay === "overdue" && workflowStatus(b) !== "EXCEPTION").length,
      lunas:      byStatus("PAID"),
    };
  }, [bills, flagMap]);

  // Tabs are the workflow-status views: All · Pending Review · Approved ·
  // Posted · On Hold · Draft. On Hold is a Journal Status type (a paused,
  // non-posted bill); Returned is a Draft carrying a flag. Exceptions get NO
  // tab — the urgency sort floats them to the top and the Bill ID hover lists
  // them; the Filter has an "only exceptions" toggle.
  const allTabs = [
    { k: "semua",      lbl: "All",             count: tabCounts.semua },
    { k: "review",     lbl: "Pending Review",  count: tabCounts.review },
    { k: "approved",   lbl: "Approved",        count: tabCounts.approved },
    { k: "posted",     lbl: "Posted",          count: tabCounts.posted },
    { k: "onhold",     lbl: "On Hold",         count: tabCounts.onhold },
    { k: "draft",      lbl: "Draft",           count: tabCounts.draft },
  ];
  const tabs = isReviewer ? allTabs.filter((t) => t.k !== "semua" && t.k !== "draft") : allTabs;

  // ── Corpus ─────────────────────────────────────────────────────────────
  const corpus = useMemo(() => {
    const todayKey = TODAY.toISOString().slice(0, 10);
    const in7 = new Date(TODAY); in7.setDate(TODAY.getDate() + 7);
    const in7Key = in7.toISOString().slice(0, 10);
    let list = bills;
    if (filter.kind === "tab") {
      if (filter.value === "approved")       list = list.filter((b) => workflowStatus(b) === "APPROVED");
      else if (filter.value === "posted")    list = list.filter((b) => workflowStatus(b) === "POSTED");
      else if (filter.value === "review")    list = list.filter((b) => workflowStatus(b) === "PENDING_REVIEW");
      else if (filter.value === "draft")     list = list.filter((b) => workflowStatus(b) === "DRAFT");
      else if (filter.value === "onhold")    list = list.filter((b) => workflowStatus(b) === "ON_HOLD");
      else if (filter.value === "jatuhtempo")list = list.filter((b) => b.pay === "overdue" && workflowStatus(b) !== "EXCEPTION");
      else if (filter.value === "lunas")     list = list.filter((b) => workflowStatus(b) === "PAID");
      else if (filter.value === "exception") list = list.filter(hasException);
    } else if (filter.kind === "card") {
      if (filter.value === "total")              list = list.filter((b) => b.pay !== "paid");
      else if (filter.value === "overdueMonth")  list = list.filter((b) => b.pay === "overdue" && b.due && b.due.startsWith(monthPfx));
      else if (filter.value === "thisMonth")     list = list.filter((b) => b.date && b.date.startsWith(monthPfx));
      else if (filter.value === "readyToPost")   list = list.filter((b) => workflowStatus(b) === "APPROVED" && !isApPeriodLocked(billPeriod(b), closedThrough));
      else if (filter.value === "returned")      list = list.filter((b) => isReturned(b));
      else if (filter.value === "perluDibayar")  list = list.filter((b) => b.approval === "approved" && b.pay !== "paid");
      else if (filter.value === "dueIn7")        list = list.filter((b) => b.pay !== "paid" && b.approval === "approved" && b.due && b.due > todayKey && b.due <= in7Key);
      // AP Outstanding card filter — exclude drafts so it matches the KPI's
      // headline number (drafts aren't real obligations yet). The Draft tab
      // is the place to see drafts.
      else if (filter.value === "allUnpaid")     list = list.filter((b) => b.pay !== "paid" && b.approval !== "draft");
      else if (filter.value === "apClose")       list = list.filter((b) => b.date && b.date.startsWith(monthPfx) && (b.approval !== "approved" || b.pay !== "paid"));
      // Close gate (status): current-period bills not yet posted — in review or approved-unpaid. Matches the CLOSE counter.
      else if (filter.value === "closeBlocking")  list = list.filter((b) => b.date && b.date.startsWith(monthPfx) && (b.approval === "review" || (b.approval === "approved" && b.pay === "unpaid")));
      else if (filter.value === "periodLocked")  list = list.filter((b) => !b.je_number && isApPeriodLocked(billPeriod(b), closedThrough) && (b.approval === "review" || (b.approval === "approved" && b.pay !== "paid")));
      // Reassign bucket — UN-POSTED bills in a closed period (posted bills age by due date, they don't reassign).
      else if (filter.value === "apoLocked")     list = list.filter((b) => !b.je_number && b.pay !== "paid" && b.approval !== "draft" && isApPeriodLocked(billPeriod(b), closedThrough));
      else if (filter.value === "apoOverdue")    list = list.filter((b) => b.pay !== "paid" && b.approval !== "draft" && !isApPeriodLocked(billPeriod(b), closedThrough) && b.due && b.due < todayKey);
      else if (filter.value === "apoDue7")       list = list.filter((b) => b.pay !== "paid" && b.approval !== "draft" && !isApPeriodLocked(billPeriod(b), closedThrough) && b.due && b.due >= todayKey && b.due <= in7Key);
      else if (filter.value === "apoNotYetDue")  list = list.filter((b) => b.pay !== "paid" && b.approval !== "draft" && !isApPeriodLocked(billPeriod(b), closedThrough) && (!b.due || b.due > in7Key));
    }
    return list;
  }, [filter, monthPfx, bills, closedThrough, flagMap]);

  const vendorsInCorpus = useMemo(() => {
    const counts = new Map();
    for (const b of corpus) {
      const v = vendors.find((x) => x.id === b.vendor);
      if (!v) continue;
      const prev = counts.get(v.id) || { id: v.id, name: v.name, count: 0 };
      prev.count += 1;
      counts.set(v.id, prev);
    }
    return Array.from(counts.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [corpus]);

  const hasActiveFilters = useMemo(() => (
    filterValues.vendors.size > 0 ||
    filterValues.minAmount !== "" ||
    filterValues.maxAmount !== "" ||
    filterValues.dateFrom !== "" ||
    filterValues.dateTo !== "" ||
    filterValues.tier.size > 0 ||
    sortChoice !== null ||
    groupChoice !== null
  ), [filterValues, sortChoice, groupChoice]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (filterValues.vendors.size > 0) n++;
    if (filterValues.minAmount !== "" || filterValues.maxAmount !== "") n++;
    if (filterValues.dateFrom !== "" || filterValues.dateTo !== "") n++;
    if (filterValues.tier.size > 0) n++;
    return n;
  }, [filterValues]);

  // ── Apply filter values + text search ──────────────────────────────────
  const filteredRows = useMemo(() => {
    let list = corpus;
    if (filterValues.vendors.size > 0) list = list.filter((b) => filterValues.vendors.has(b.vendor));
    if (filterValues.tier && filterValues.tier.size > 0) list = list.filter((b) => filterValues.tier.has(tierOf(b.vendor)));
    const min = filterValues.minAmount === "" ? null : Number(filterValues.minAmount);
    const max = filterValues.maxAmount === "" ? null : Number(filterValues.maxAmount);
    if (min != null && !isNaN(min)) list = list.filter((b) => b.total >= min);
    if (max != null && !isNaN(max)) list = list.filter((b) => b.total <= max);
    const fld = (b) => b[filterValues.dateField] || "";
    const { dateMode = "range", dateFrom, dateTo } = filterValues;
    if (dateFrom) {
      if (dateMode === "is")          list = list.filter((b) => fld(b) === dateFrom);
      else if (dateMode === "before") list = list.filter((b) => fld(b) && fld(b) < dateFrom);
      else if (dateMode === "after")  list = list.filter((b) => fld(b) > dateFrom);
      else                            list = list.filter((b) => fld(b) >= dateFrom);
    }
    if (dateTo && dateMode === "range") list = list.filter((b) => fld(b) <= dateTo);
    if (exceptionFilter) list = list.filter(hasException);

    // Search scope: bill/invoice ID, invoice no., vendor name, and line-item name.
    const q = search.toLowerCase().trim();
    if (q) list = list.filter((b) =>
      b.id.toLowerCase().includes(q) ||
      (b.invNo && b.invNo.toLowerCase().includes(q)) ||
      b.vendorName.toLowerCase().includes(q) ||
      (Array.isArray(b.items) && b.items.some((it) => (it.desc || "").toLowerCase().includes(q))),
    );
    return list.map(toRow);
  }, [corpus, filterValues, search, exceptionFilter, tierOf]);

  const exceptionCountInCorpus = useMemo(
    () => corpus.filter(hasException).length,
    [corpus, flagMap],
  );


  // ── Sort + Group ───────────────────────────────────────────────────────
  const onJatuhTempo = filter.kind === "tab" && filter.value === "jatuhtempo";

  const effectiveSort  = sortChoice  || (onJatuhTempo ? "days-late-desc" : "urgency-desc");
  const effectiveGroup = groupChoice || (onJatuhTempo ? "aging" : "none");

  const sortedRows = useMemo(() => {
    const arr = [...filteredRows];
    switch (effectiveSort) {
      case "urgency-desc": arr.sort((a, b) => urgencyScore(b.raw, flagMap[b.id]) - urgencyScore(a.raw, flagMap[a.id])); break;
      case "days-late-desc": arr.sort((a, b) => b.daysOverdue - a.daysOverdue); break;
      case "date-desc":    arr.sort((a, b) => (b.raw.date || "").localeCompare(a.raw.date || "")); break;
      case "date-asc":     arr.sort((a, b) => (a.raw.date || "").localeCompare(b.raw.date || "")); break;
      case "total-desc":      arr.sort((a, b) => b.total - a.total); break;
      case "total-asc":       arr.sort((a, b) => a.total - b.total); break;
      case "vendor-asc":      arr.sort((a, b) => a.co.localeCompare(b.co)); break;
      case "vendor-desc":     arr.sort((a, b) => b.co.localeCompare(a.co)); break;
      default: break;
    }
    return arr;
  }, [filteredRows, effectiveSort, flagMap]);

  const groups = useMemo(() => {
    if (effectiveGroup === "none") return null;
    if (effectiveGroup === "aging") {
      const byBucket = new Map();
      for (const b of AGING_BUCKETS) byBucket.set(b.key, []);
      for (const r of sortedRows) {
        const k = bucketOf(r.daysOverdue);
        if (k) byBucket.get(k).push(r);
      }
      return AGING_BUCKETS.map((b) => {
        const rows = byBucket.get(b.key);
        return { ...b, key: b.key, label: b.lbl, rows, sum: rows.reduce((s, r) => s + r.total, 0), kind: "aging" };
      }).filter((g) => g.rows.length > 0);
    }
    const keyFn = (r) => {
      if (effectiveGroup === "vendor") return r.co;
      if (effectiveGroup === "bulan") return (r.raw.date || "").slice(0, 7);
      if (effectiveGroup === "status") {
        if (r.pay === "paid") return "Paid";
        if (r.pay === "overdue") return "Overdue";
        if (r.approval === "draft") return "Draft";
        if (r.approval === "review") return "Review";
        return "Unpaid";
      }
      return "—";
    };
    const map = new Map();
    for (const r of sortedRows) {
      const k = keyFn(r);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    }
    return Array.from(map.entries()).map(([k, rows]) => ({
      key: k,
      label: effectiveGroup === "bulan" ? formatMonthLabel(k) : k,
      rows,
      sum: rows.reduce((s, r) => s + r.total, 0),
      tone: "muted",
      kind: effectiveGroup,
    }));
  }, [effectiveGroup, sortedRows]);

  // ── Pagination (production: "20 Rows", page numbers, Previous / Next) ──
  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const curPage = Math.min(page, pageCount);
  const pageRows = groups ? sortedRows : sortedRows.slice((curPage - 1) * pageSize, curPage * pageSize);
  useEffect(() => { setPage(1); }, [filter, search, filterValues, exceptionFilter, effectiveSort, pageSize]);

  const pageTotal = pageRows.reduce((s, r) => s + r.total, 0);
  // Footer subtotal split — SME feedback. When viewing the "All" tab AND
  // there are drafts in the current filtered set, show the headline number
  // as just the submitted bills and surface drafts as a "(+ Rp X draft
  // belum submitted)" suffix. Prevents misreading at closing time.
  const isAllTab = filter.kind === "tab" && filter.value === "semua";
  const draftRows = isAllTab ? pageRows.filter((r) => r.approval === "draft") : [];
  const pageTotalDraft = draftRows.reduce((s, r) => s + r.total, 0);
  const pageTotalNonDraft = pageTotal - pageTotalDraft;
  const showDraftSplit = isAllTab && draftRows.length > 0 && checked.size === 0;
  const selectedTotal = filteredRows.filter((r) => checked.has(r.id)).reduce((s, r) => s + r.total, 0);

  // ── Handlers ───────────────────────────────────────────────────────────
  function toggleRow(id) {
    setChecked((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }
  function toggleGroup(key) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }
  function clearChecks() { setChecked(new Set()); }
  function selectTab(t) { setFilter({ kind: "tab", value: t }); clearChecks(); }
  function selectCard(c) {
    if (c === null) setFilter({ kind: "tab", value: "semua" });
    else if (c === "overdue") setFilter({ kind: "tab", value: "jatuhtempo" });
    else setFilter({ kind: "card", value: c });
    clearChecks();
  }
  const isTabActive  = (t) => filter.kind === "tab"  && filter.value === t;
  const isCardActive = (c) => c === "overdue" ? filter.value === "jatuhtempo" : (filter.kind === "card" && filter.value === c);

  // Deep-link focus from the Home task hub: /bills?card=readyToPost / ?tab=review.
  // Applied once on mount, then cleared so it neither re-fires nor persists.
  const [focusParams, setFocusParams] = useSearchParams();
  useEffect(() => {
    const card = focusParams.get("card");
    const tab = focusParams.get("tab");
    if (!card && !tab) return;
    if (card) selectCard(card);
    else selectTab(tab);
    setFocusParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Filter dispatchers for the rotating SUMMARY card CTA + the per-card CTAs ──
  function handleSummaryAction(insight) {
    if (!insight) return;
    clearChecks();
    setExceptionFilter(false);
    switch (insight.id) {
      case "readyToPost":
        setFilter({ kind: "card", value: "readyToPost" });
        setSearch("");
        break;
      case "periodLocked":
        setFilter({ kind: "card", value: "periodLocked" });
        setSearch("");
        break;
      case "vendorConcentration":
      case "avgDpd":
        setFilter({ kind: "tab", value: "jatuhtempo" });
        setSearch("");
        break;
      case "cashflowOut":
        setFilter({ kind: "card", value: "dueIn7" });
        setSearch("");
        break;
      case "inReview":
      case "returned":
        setFilter({ kind: "tab", value: "review" });
        setSearch("");
        break;
      case "exceptions":
        setFilter({ kind: "tab", value: "exception" });
        setSearch("");
        break;
      case "drafts":
        setFilter({ kind: "tab", value: "draft" });
        setSearch("");
        break;
      case "largest":
        setFilter({ kind: "tab", value: "semua" });
        setSearch(insight.bill?.invNo && insight.bill.invNo !== "—" ? insight.bill.invNo : (insight.bill?.id || ""));
        break;
      case "empty":
      default:
        setFilter({ kind: "tab", value: "semua" });
        setSearch("");
        break;
    }
  }

  function resetAll() {
    setSortChoice(null);
    setGroupChoice(null);
    setFilterValues(EMPTY_FILTERS);
    setSearch("");
  }

  function exportCsv() {
    const headers = ["Bill ID", "Vendor Invoice No.", "Invoice Date", "Vendor", "Address", "Payment Due Date", "Days Overdue", "Total (IDR)", "Approval", "Payment Status"];
    const esc = (v) => {
      const s = String(v == null ? "" : v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [headers.join(",")];
    const rows = checked.size > 0 ? sortedRows.filter((r) => checked.has(r.id)) : pageRows;
    for (const r of rows) {
      lines.push([r.id, r.raw.invNo || "", r.tgl, r.co, r.addr, r.due, r.daysOverdue, r.total, r.approval, r.pay].map(esc).join(","));
    }
    const blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const stamp = `${TODAY.getFullYear()}${String(TODAY.getMonth() + 1).padStart(2, "0")}${String(TODAY.getDate()).padStart(2, "0")}`;
    a.download = `klay-bills-${filter.value}-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`${rows.length} bill${rows.length === 1 ? "" : "s"} exported to CSV`);
  }

  function onRowAction(action, b) {
    setMenuOpenFor(null);
    if (action === "edit") showToast(`Edit ${b.id} (demo)`);
    else if (action === "approve") showToast(`${b.id} approved`);
    else if (action === "pay") showToast(`Recorded payment for ${b.id}`);
    else if (action === "duplicate") showToast(`Duplicated ${b.id}`);
    else if (action === "archive") showToast(`${b.id} archived`);
  }
  function onBulk(action) {
    const count = checked.size;
    if (action === "approve") showToast(`${count} bill${count === 1 ? "" : "s"} approved`);
    clearChecks();
  }

  const renderRow = (r, bucket) => (
    <div key={r.id} className="bl-row-wrap">
      <LedgerRow
        r={r}
        bucket={bucket}
        flags={flagMap[r.id]}
        isChecked={checked.has(r.id)}
        onCheck={toggleRow}
        onClick={() => navigate(`/bills/${r.id}`)}
        onKebab={(id) => setMenuOpenFor(menuOpenFor === id ? null : id)}
        onIdHover={onIdHover}
        onIdLeave={onIdLeave}
        onVendorHover={onVendorHover}
        onVendorLeave={onVendorLeave}
        showAgingBar={onJatuhTempo}
        showKebab={canCreate || canApprove}
        periodLocked={!autoAssignLateBills && isApPeriodLocked(billPeriod(r.raw), closedThrough) && ["PENDING_REVIEW", "RETURNED", "APPROVED"].includes(workflowStatus(r.raw))}
      />
      {menuOpenFor === r.id && (
        <RowMenu inv={r.raw} onClose={() => setMenuOpenFor(null)} onAction={onRowAction} canTransact={canCreate} canApprove={canApprove} />
      )}
    </div>
  );
  const overdueBucket = (r) => (r.pay === "overdue" && r.daysOverdue > 0 ? {
    minDays: r.daysOverdue >= 90 ? 90 : r.daysOverdue >= 60 ? 60 : r.daysOverdue >= 30 ? 30 : 0,
    maxDaysCap: r.daysOverdue >= 90 ? 150 : r.daysOverdue >= 60 ? 90 : r.daysOverdue >= 30 ? 60 : 30,
    tone: r.daysOverdue >= 60 ? "danger" : "warn",
  } : null);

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

  return (
    <div className="lg-page bl-page">
      <div className="lg-scroll-container">
        <div className="bl-head">
          <div>
            <h1 className="bl-title">Bills</h1>
            <p className="bl-sub">
              {isReviewer
                ? "Bills awaiting your review. Approve or reject each one before it's posted."
                : "Manage all your vendor bills and keep track of outstanding payables."}
            </p>
          </div>
          {canCreate && (
            <button type="button" className="bl-btn primary" onClick={() => navigate("/bills/new")}>
              <svg viewBox="0 0 16 16" aria-hidden><path d="M8 3v10M3 8h10"/></svg>
              Create Bill
            </button>
          )}
        </div>

        <div className="bl-tabs" role="tablist">
          {tabs.map((t) => (
            <button
              type="button"
              role="tab"
              aria-selected={isTabActive(t.k)}
              key={t.k}
              className={`bl-tab${isTabActive(t.k) ? " active" : ""}`}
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
                placeholder="Search bill ID, invoice number, vendor code, vendor name, or item"
                aria-label="Search bills"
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
                      title="Bills that need your attention today are shown first — based on overdue status, days until due, time in queue, exceptions, and review state."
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

          <BillsAiSearchPanel search={search} rows={filteredRows} />

          <div className="bl-table-card">
            <div className="bl-table-scroll">
              <div className="bl-grid bl-thead" role="row">
                <div className="bl-c-check">
                  <input
                    type="checkbox"
                    className="bl-check"
                    aria-label="Select all bills on this page"
                    checked={allOnPage}
                    ref={(el) => { if (el) el.indeterminate = someOnPage && !allOnPage; }}
                    onChange={togglePage}
                    disabled={pageIds.length === 0}
                  />
                </div>
                <div>Bill ID</div>
                <div>Vendor</div>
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
                  {bills.length === 0 ? (
                    <>
                      <div className="bl-empty-t">No bills yet</div>
                      <div className="bl-empty-s">Add your first bill to start tracking outstanding payables.</div>
                    </>
                  ) : q ? (
                    <>
                      <div className="bl-empty-t">No results for "{q}"</div>
                      <div className="bl-empty-s">No bills match your search. Try different keywords.</div>
                    </>
                  ) : (
                    <>
                      <div className="bl-empty-t">No bills match these filters</div>
                      <div className="bl-empty-s">Try changing or resetting the filters.</div>
                      {hasActiveFilters || exceptionFilter
                        ? <button type="button" className="bl-btn outline sm" onClick={() => { resetAll(); setExceptionFilter(false); }}>Reset filter</button>
                        : null}
                    </>
                  )}
                </div>
              ) : groups ? (
                groups.map((g) => {
                  const isCollapsed = collapsedGroups.has(g.key);
                  const isAging = g.kind === "aging";
                  return (
                    <div key={g.key}>
                      <div className={`lg-group-head${!isAging ? " muted" : ""}`} onClick={() => toggleGroup(g.key)}>
                        <div className="lg-group-left">
                          <svg className={`lg-group-chevron${isCollapsed ? " closed" : ""}`} viewBox="0 0 9 9"><path d="M2 3l2.5 3L7 3"/></svg>
                          <span className={`lg-group-lbl${isAging ? (g.tone === "danger" ? " danger" : " warn") : ""}`}>{g.label}</span>
                          <span className={`lg-group-count${isAging ? (g.tone === "danger" ? " danger" : " warn") : ""}`}>{g.rows.length}</span>
                        </div>
                        <div className="lg-group-subtotal">
                          <span className="lg-group-subtotal-lbl">Subtotal</span>
                          IDR {fmtIdr(g.sum)}
                        </div>
                      </div>
                      {!isCollapsed && g.rows.map((r) => renderRow(r, isAging ? g : overdueBucket(r)))}
                    </div>
                  );
                })
              ) : (
                pageRows.map((r) => renderRow(r, overdueBucket(r)))
              )}
            </div>

            {!groups && sortedRows.length > 0 && (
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
          <span className="bl-footer-showing">Showing <b className="bl-num">{filteredRows.length}</b> bills</span>
        </div>
        <div className="bl-footer-right">
          <span className="bl-footer-lbl">{checked.size > 0 ? "Subtotal selected" : "Subtotal page"}</span>
          <span className="bl-footer-total">
            IDR {fmtIdr(checked.size > 0 ? selectedTotal : (showDraftSplit ? pageTotalNonDraft : pageTotal))}
            {showDraftSplit && (
              <span className="bl-footer-draft"> (+ IDR {fmtIdr(pageTotalDraft)} in {draftRows.length} draft{draftRows.length === 1 ? "" : "s"})</span>
            )}
          </span>
          <button type="button" className="bl-fbtn" onClick={exportCsv} disabled={sortedRows.length === 0}>
            <svg viewBox="0 0 14 14" aria-hidden><path d="M7 2v7M4 6.5L7 9.5l3-3M2.5 12h9"/></svg>
            {checked.size > 0 ? `Export ${checked.size} Selected` : `Export ${pageRows.length} Visible`}
          </button>
          {checked.size > 0 && canApprove && (
            <button type="button" className="bl-fbtn light" onClick={() => onBulk("approve")}>
              <svg viewBox="0 0 14 14" aria-hidden><path d="M3 7.5l2.5 2.5L11 4.5"/></svg>
              Approve Bills
            </button>
          )}
        </div>
      </div>

      {filterPopOpen && (
        <FilterDrawer
          values={filterValues}
          onChange={setFilterValues}
          vendors={vendorsInCorpus}
          exceptionOnly={exceptionFilter}
          onExceptionToggle={setExceptionFilter}
          exceptionCount={exceptionCountInCorpus}
          onClose={() => setFilterPopOpen(false)}
        />
      )}

      {/* ── Klay AI drawers ────────────────────────────────────────── */}
      <div
        className={`ai-backdrop${aiOpen ? " open" : ""}`}
        onClick={() => setAiOpen(false)}
        aria-hidden={!aiOpen}
      />
      <AiChatDrawer
        open={aiOpen}
        onClose={() => { setAiOpen(false); setAiSeedQuestion(null); }}
        initialQuestion={aiSeedQuestion}
        onConsumedInitialQuestion={() => setAiSeedQuestion(null)}
        context={aiContext}
        contextLabel="Bills"
      />

      {hoverPreview && (() => {
        const s = flagMap[hoverPreview.row.id];
        const exc = s ? s.flags.filter((f) => f.status === "open" && f.severity !== "ADVISORY") : [];
        return (
        <div
          className="bp-row-preview"
          style={computePreviewStyle(hoverPreview)}
          onMouseEnter={onPreviewEnter}
          onMouseLeave={onPreviewLeave}
        >
          {/* Glanceable exceptions — what's flagged on this bill, without opening
              the Bill Detail page (team feedback, Slack thread 2026-07). */}
          <div className="bp-row-preview-hd">
            <span className="bp-row-preview-id">{hoverPreview.row.no}</span>
            {exc.length > 0
              ? <span className={`bp-exc-chip ${s.openBlocking > 0 ? "blocking" : "review"}`}>{exc.length} exception{exc.length === 1 ? "" : "s"}</span>
              : <span className="bp-row-preview-clean">No exceptions</span>}
          </div>
          {exc.length > 0 && (
            <ul className="bp-row-preview-exc">
              {exc.map((f, i) => (
                <li key={i} className={f.severity === "BLOCKING" ? "blocking" : "review"}>{f.label}</li>
              ))}
            </ul>
          )}
          <div className="bp-row-preview-thumb" aria-hidden>
            <svg viewBox="0 0 120 150" preserveAspectRatio="xMidYMid meet">
              <rect x="6" y="6" width="108" height="138" rx="3" fill="#fff" stroke="#D8CFC2" strokeWidth="1"/>
              <rect x="14" y="14" width="60" height="6" rx="1" fill="#3F2E1A"/>
              <rect x="14" y="24" width="48" height="3" rx="1" fill="#C8BFB2"/>
              <rect x="82" y="14" width="24" height="14" rx="1" fill="none" stroke="#D8CFC2"/>
              <rect x="14" y="42" width="92" height="2" fill="#E8DFD2"/>
              <rect x="14" y="50" width="70" height="3" rx="1" fill="#C8BFB2"/>
              <rect x="14" y="58" width="62" height="3" rx="1" fill="#C8BFB2"/>
              <rect x="14" y="66" width="76" height="3" rx="1" fill="#C8BFB2"/>
              <rect x="14" y="74" width="54" height="3" rx="1" fill="#C8BFB2"/>
              <rect x="14" y="82" width="68" height="3" rx="1" fill="#C8BFB2"/>
              <rect x="14" y="98" width="92" height="2" fill="#E8DFD2"/>
              <rect x="62" y="110" width="44" height="5" rx="1" fill="#3F2E1A"/>
              <rect x="62" y="120" width="44" height="5" rx="1" fill="#BA5A0E"/>
              <rect x="14" y="134" width="36" height="3" rx="1" fill="#C8BFB2"/>
            </svg>
          </div>
          <button
            type="button"
            className="bp-row-preview-cta"
            onClick={() => { showToast(`Opening source document for ${hoverPreview.row.id} (demo)`); setHoverPreview(null); }}
          >
            Open document →
          </button>
        </div>
        );
      })()}

      {vendorHover && (
        <div
          className="bp-vendor-tooltip"
          style={computeVendorTooltipStyle(vendorHover)}
          onMouseEnter={() => { if (vendorDismissTmr.current) clearTimeout(vendorDismissTmr.current); }}
          onMouseLeave={onVendorLeave}
        >
          <div className="bp-vendor-tooltip-name">{vendorHover.vendor.name}</div>
          {vendorHover.vendor.address && (
            <div className="bp-vendor-tooltip-row"><span className="bp-vendor-tooltip-lbl">Address</span>{vendorHover.vendor.address}</div>
          )}
          {vendorHover.vendor.contact && (
            <div className="bp-vendor-tooltip-row"><span className="bp-vendor-tooltip-lbl">Contact</span>{vendorHover.vendor.contact}</div>
          )}
          {vendorHover.vendor.phone && (
            <div className="bp-vendor-tooltip-row"><span className="bp-vendor-tooltip-lbl">Phone</span><span className="bp-vendor-tooltip-mono">{vendorHover.vendor.phone}</span></div>
          )}
          {vendorHover.vendor.email && (
            <div className="bp-vendor-tooltip-row"><span className="bp-vendor-tooltip-lbl">Email</span><span className="bp-vendor-tooltip-mono">{vendorHover.vendor.email}</span></div>
          )}
        </div>
      )}

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
