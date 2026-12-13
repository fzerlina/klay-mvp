// Payment list — production design (Figma "Payment - Bank Recon", Ready to
// Build: Requester / Approver / Recorder, 13 Dec 2026).
//
// One list for everyone. Tabs slice by payment status (All / Unpaid / Partial /
// Paid); each row shows where the bill's outstanding balance sits in the request
// cycle — pending approval, ready to record — plus the request status and how
// far its approval has got. What a person can DO on a row depends on who they
// are: a requester requests, the approver whose turn it is approves or rejects,
// the recorder records what is ready. The bulk bar offers whichever of those
// applies to everything selected.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useBills } from "../state/BillsContext";
import { usePayments } from "../state/PaymentsContext";
import { useVendors } from "../state/VendorsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useJournalEntries } from "../state/JournalEntriesContext";
import { useAccountingSettings } from "../state/AccountingSettingsContext";
import RelationshipTierControl from "../components/RelationshipTier";
import {
  BulkApproveModal, BulkRequestModal, PrToast, fmt2,
} from "../components/PaymentRequestModals";
import { buildAgingLines } from "../lib/apAging";
import { personOf } from "../lib/approvalWorkflow";
import { journalPayableLines, isJournalPayable } from "../lib/journalPayables";
import { makeFlagger, releaseState } from "../lib/paymentFlags";
import { paymentStatusOf } from "../lib/paymentStage";
import {
  REQUEST_STATUS_META, amountsOf, approvedCount, canApprove, requestKeyOf,
} from "../lib/paymentRequests";
import { TODAY } from "../lib/clock";
import { formatDateEn } from "../lib/format";
import "./modules.css";
import "./bills-list.css";
import "./payment-list.css";

const PAY_META = {
  unpaid: { label: "Unpaid", cls: "" },
  partial: { label: "Partial Paid", cls: "partial" },
  paid: { label: "Paid", cls: "success" },
};

const SORTS = [
  { k: "urgent", label: "Most urgent first", hint: "What needs you first, then the most overdue, then the largest outstanding." },
  { k: "due", label: "Due date (soonest)" },
  { k: "outstanding", label: "Outstanding (highest)" },
  { k: "vendor", label: "Vendor (A–Z)" },
];

const REQ_FILTERS = [
  ["notyet", "Not Requested"],
  ["pending", "Pending Approval"],
  ["approved", "Approved"],
];

const ICON = {
  search: <svg viewBox="0 0 16 16" aria-hidden><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg>,
  filter: <svg viewBox="0 0 16 16" aria-hidden><path d="M2.5 3.5h11l-4.2 5v4l-2.6 1.2V8.5z" /></svg>,
  sort: <svg viewBox="0 0 16 16" aria-hidden><path d="M3 4.5h10M5 8h6M7 11.5h2" /></svg>,
  caret: <svg viewBox="0 0 16 16" className="bl-caret" aria-hidden><path d="M4 6l4 4 4-4" /></svg>,
  check: <svg viewBox="0 0 16 16" className="bl-menu-check" aria-hidden><path d="M3.5 8.5l3 3 6-7" /></svg>,
  download: <svg viewBox="0 0 16 16" aria-hidden><path d="M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3 13.5h10" /></svg>,
  send: <svg viewBox="0 0 16 16" aria-hidden><path d="M14 2L7 9M14 2l-4.5 12-2.5-5-5-2.5z" /></svg>,
  approve: <svg viewBox="0 0 16 16" aria-hidden><path d="M3.5 8.5l3 3 6-7" /></svg>,
  record: <svg viewBox="0 0 16 16" aria-hidden><rect x="2" y="4" width="12" height="8.5" rx="1.5" /><path d="M2 7h12M4.5 10h2" /></svg>,
  x: <svg viewBox="0 0 16 16" aria-hidden><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>,
};

function useClickOutside(ref, onClose, active) {
  useEffect(() => {
    if (!active) return undefined;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [ref, onClose, active]);
}

function dueText(days) {
  if (days > 0) return { text: `${days} day${days === 1 ? "" : "s"} late`, cls: "late" };
  if (days === 0) return { text: "Due today", cls: "soon" };
  if (days >= -7) return { text: `Due in ${-days} day${days === -1 ? "" : "s"}`, cls: "soon" };
  return null;
}

const dash = (n) => (n > 0 ? fmt2(n) : "-");

function downloadCsv(rows, name) {
  const head = ["Bill ID", "Invoice No", "Vendor", "Payment Due Date", "Payment Status", "Total Amount (IDR)", "Outstanding (IDR)", "Pending Approval (IDR)", "Ready to Record (IDR)", "Request Status", "Approval"];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = rows.map((r) => [
    r.billNo, r.reference, r.vendorName, r.dueDate, PAY_META[r.payKey].label, r.total, r.outstanding, r.pending, r.ready,
    r.payKey === "paid" ? "" : REQUEST_STATUS_META[r.reqKey].label, r.approval ? `${r.approval.done} of ${r.approval.total} approved` : "",
  ].map(esc).join(","));
  const blob = new Blob([[head.map(esc).join(","), ...lines].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ── Filter menu ────────────────────────────────────────────────────────────
function FilterMenu({ value, onChange, onClose }) {
  const ref = useRef(null);
  useClickOutside(ref, onClose, true);
  const toggle = (group, k) => {
    const set = new Set(value[group]);
    set.has(k) ? set.delete(k) : set.add(k);
    onChange({ ...value, [group]: set });
  };
  return (
    <div className="bl-menu pl-filter-menu" ref={ref}>
      <div className="bl-menu-title">Request status</div>
      {REQ_FILTERS.map(([k, lbl]) => (
        <label key={k} className="bl-fcheck pl-fcheck">
          <input type="checkbox" checked={value.req.has(k)} onChange={() => toggle("req", k)} />{lbl}
        </label>
      ))}
      <div className="bl-menu-title">Source</div>
      {SOURCE_FILTERS.map(([k, lbl]) => (
        <label key={k} className="bl-fcheck pl-fcheck">
          <input type="checkbox" checked={value.src.has(k)} onChange={() => toggle("src", k)} />{lbl}
        </label>
      ))}
      <div className="bl-menu-title">Show only</div>
      <label className="bl-fcheck pl-fcheck">
        <input type="checkbox" checked={value.mine} onChange={() => onChange({ ...value, mine: !value.mine })} />Waiting for my approval
      </label>
      <label className="bl-fcheck pl-fcheck">
        <input type="checkbox" checked={value.ready} onChange={() => onChange({ ...value, ready: !value.ready })} />Ready to record
      </label>
      <label className="bl-fcheck pl-fcheck">
        <input type="checkbox" checked={value.blocking} onChange={() => onChange({ ...value, blocking: !value.blocking })} />Has a blocking exception
      </label>
      <div className="bl-menu-foot">
        <button type="button" className="bl-menu-reset" onClick={() => onChange(BLANK_FILTER())}>Reset filter</button>
      </div>
    </div>
  );
}

// Where a payable comes from: a posted bill, an approved expense request (its
// booking journal), or a journal entry made by hand (a bonus, a dividend).
const SOURCE_FILTERS = [["bill", "Bill"], ["expense", "Expense"], ["journal", "Journal entry"]];
const sourceOf = (je) => (je?.reference_type === "expense_request" && je.reference_id ? "expense" : "journal");

const BLANK_FILTER = () => ({ req: new Set(), src: new Set(), mine: false, ready: false, blocking: false });
const filterCount = (f) => f.req.size + f.src.size + (f.mine ? 1 : 0) + (f.ready ? 1 : 0) + (f.blocking ? 1 : 0);

// ── Page ───────────────────────────────────────────────────────────────────
export default function PaymentsPage() {
  const navigate = useNavigate();
  const { bills } = useBills();
  const { payments, requestPayment, approvePayment, acksOf, returnedOf } = usePayments();
  const { entries: journalEntries } = useJournalEntries();
  const { reconcilableAccounts } = useAccountingSettings();
  const { versionsOf, vendorById } = useVendors();
  const { hasCapability, user } = useCurrentUser();
  const me = user?.name || "";
  const canRequest = hasCapability("ap.transact");
  const canRecord = hasCapability("ap.post");

  const [tab, setTab] = useState("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("urgent");
  const [sortOpen, setSortOpen] = useState(false);
  const [filter, setFilter] = useState(BLANK_FILTER);
  const [filterOpen, setFilterOpen] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [pageSize, setPageSize] = useState(20);
  const [rowsOpen, setRowsOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState(null); // "request" | "approve"
  // Record Payment (its own page) returns here with a toast in the history state.
  const location = useLocation();
  const [toast, setToast] = useState(() => location.state?.toast || null);
  const closeToast = useCallback(() => setToast(null), []);
  const sortRef = useRef(null);
  const rowsRef = useRef(null);
  useClickOutside(sortRef, () => setSortOpen(false), sortOpen);
  useClickOutside(rowsRef, () => setRowsOpen(false), rowsOpen);

  // Posted bills, plus journal lines on a reconcilable account that name a
  // payee (lib/journalPayables.js) — the same payable universe as before.
  const baseLines = useMemo(() => [
    ...buildAgingLines(TODAY, bills).filter((l) => !l.is_accrual && l.raw.je_number).map((l) => ({
      ...l, source: "bill", billNo: l.id, reference: l.raw.invNo && l.raw.invNo !== "—" ? l.raw.invNo : "", bill: l.raw,
    })),
    ...journalPayableLines(journalEntries, reconcilableAccounts, (id) => payments[id]?.paidSoFar || 0, { vendorById })
      .map((l) => {
        const source = sourceOf(l.raw.je);
        const bill = { total: l.total, sisa: l.remaining, pay: l.remaining <= 0 ? "paid" : "" };
        // An expense reads by its request number, with the booking journal
        // underneath; other journal payables read by their entry number.
        return source === "expense"
          ? { ...l, source, billNo: l.raw.je.reference || l.id, reference: l.je_number, bill }
          : { ...l, source, billNo: l.id, reference: l.reference || "", bill };
      }),
  ], [bills, journalEntries, reconcilableAccounts, payments, vendorById]);

  const flagger = useMemo(() => makeFlagger({ lines: baseLines, versionsOf, returnedOf }), [baseLines, versionsOf, returnedOf]);

  const lines = useMemo(() => baseLines.map((l) => {
    const detail = payments[l.id];
    const a = amountsOf(l.bill, detail);
    const payKey = paymentStatusOf(l.bill);
    const active = detail?.active || null;
    const flags = payKey === "paid" ? [] : flagger(l);
    const release = releaseState(flags, acksOf(l.id));
    const reqKey = requestKeyOf(detail);
    return {
      ...l, ...a, payKey, reqKey, active, flags, release,
      approval: active && active.approvers.length ? { done: approvedCount(active), total: active.approvers.length } : null,
      blockingCount: flags.filter((f) => f.tier === "blocking").length,
      otherFlags: release.unacked.length + flags.filter((f) => f.tier === "advisory").length,
      mayRequest: canRequest && payKey !== "paid" && !active && a.notRequested > 0 && !release.blocked,
      mayApprove: canApprove(active, me),
      mayRecord: canRecord && a.ready > 0,
    };
  }), [baseLines, payments, flagger, acksOf, canRequest, canRecord, me]);

  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter((l) => [l.billNo, l.reference, l.vendorName, l.je_number].some((v) => String(v || "").toLowerCase().includes(q)));
  }, [lines, search]);

  const counts = useMemo(() => {
    const c = { all: searched.length, unpaid: 0, partial: 0, paid: 0 };
    for (const l of searched) c[l.payKey] += 1;
    return c;
  }, [searched]);

  const rows = useMemo(() => {
    let list = tab === "all" ? searched : searched.filter((l) => l.payKey === tab);
    if (filter.req.size) list = list.filter((l) => l.payKey !== "paid" && filter.req.has(l.reqKey));
    if (filter.src.size) list = list.filter((l) => filter.src.has(l.source));
    if (filter.mine) list = list.filter((l) => l.mayApprove);
    if (filter.ready) list = list.filter((l) => l.ready > 0);
    if (filter.blocking) list = list.filter((l) => l.blockingCount > 0);
    const rank = (l) => {
      if (l.payKey === "paid") return 9;
      if (l.mayApprove || l.mayRecord) return 0;
      if (l.mayRequest) return 1;
      return 2;
    };
    const sorted = [...list];
    if (sort === "urgent") sorted.sort((x, y) => rank(x) - rank(y) || (y.daysOverdue || 0) - (x.daysOverdue || 0) || y.outstanding - x.outstanding);
    if (sort === "due") sorted.sort((x, y) => String(x.dueDate).localeCompare(String(y.dueDate)));
    if (sort === "outstanding") sorted.sort((x, y) => y.outstanding - x.outstanding);
    if (sort === "vendor") sorted.sort((x, y) => String(x.vendorName).localeCompare(String(y.vendorName)));
    return sorted;
  }, [searched, tab, filter, sort]);

  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const curPage = Math.min(page, pages);
  const pageRows = rows.slice((curPage - 1) * pageSize, curPage * pageSize);

  const picked = useMemo(() => lines.filter((l) => selected.has(l.id)), [lines, selected]);
  const allOnPage = pageRows.length > 0 && pageRows.every((r) => selected.has(r.id));
  const toggleAll = () => setSelected((prev) => {
    const n = new Set(prev);
    if (allOnPage) pageRows.forEach((r) => n.delete(r.id));
    else pageRows.forEach((r) => n.add(r.id));
    return n;
  });
  const toggle = (id) => setSelected((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  // The bulk action that applies to everything selected.
  const bulk = picked.length > 0 ? {
    request: picked.every((l) => l.mayRequest),
    approve: picked.every((l) => l.mayApprove),
    record: picked.every((l) => l.mayRecord),
  } : {};

  const pageOutstanding = pageRows.reduce((s, r) => s + r.outstanding, 0);
  const selectedOutstanding = picked.reduce((s, r) => s + r.outstanding, 0);

  const doBulkRequest = () => {
    const ids = picked.map((l) => l.id);
    requestPayment(ids, me, { role: personOf(user?.id).role });
    setModal(null);
    setSelected(new Set());
    setToast({ key: Date.now(), title: `${ids.length} payment request${ids.length === 1 ? "" : "s"} sent`, body: "All are now waiting for approval." });
  };
  const doBulkApprove = () => {
    const ids = picked.map((l) => l.id);
    approvePayment(ids, me);
    setModal(null);
    setSelected(new Set());
    setToast({ key: Date.now(), title: `${ids.length} approval${ids.length === 1 ? "" : "s"} submitted`, body: "Your approval is recorded." });
  };
  const goRecord = (ids) => navigate(`/payments/record?bills=${ids.map(encodeURIComponent).join(",")}`);

  // A journal payable booked by an approved expense request opens the request:
  // it holds the receipts, the approvals and the Payment card. Other journal
  // payables open their entry; bills open their Payment tab.
  const openRow = (l) => {
    if (l.source === "expense") return navigate(`/requests/${l.raw.je.reference_id}?from=payments`);
    navigate(isJournalPayable(l) ? `/journal-entry?je=${l.je_number}` : `/bills/${l.id}?tab=payment&from=payments`);
  };
  const fCount = filterCount(filter);
  const tabs = [["all", "All"], ["unpaid", "Unpaid"], ["partial", "Partial"], ["paid", "Paid"]];

  return (
    <div className="lg-page bl-page pl-page">
      <div className="lg-scroll-container">
        <div className="bl-head">
          <div>
            <h1 className="bl-title">Payment</h1>
            <p className="bl-sub">Manage vendor payments and payables. Track Payment Due Dates, requests, and payment status.</p>
          </div>
        </div>

        <div className="bl-tabs" role="tablist">
          {tabs.map(([k, lbl]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={`bl-tab${tab === k ? " active" : ""}`} onClick={() => { setTab(k); setPage(1); }}>
              {lbl}<span className="bl-tab-count">{counts[k]}</span>
            </button>
          ))}
        </div>

        <div className="bl-body">
          <div className="bl-toolbar">
            <label className="bl-search">
              {ICON.search}
              <input placeholder="Search bill ID, invoice number, or vendor" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
              {search && <button type="button" className="bl-search-x" onClick={() => setSearch("")} aria-label="Clear search">×</button>}
            </label>
            <div className="bl-toolbar-right">
              <div className="bl-sort-wrap">
                <button type="button" className={`bl-btn outline${fCount ? " active" : ""}`} onClick={() => setFilterOpen((o) => !o)}>
                  {ICON.filter}Filter{fCount > 0 && <span className="bl-btn-badge">{fCount}</span>}
                </button>
                {filterOpen && <FilterMenu value={filter} onChange={(v) => { setFilter(v); setPage(1); }} onClose={() => setFilterOpen(false)} />}
              </div>
              <div className="bl-sort-wrap" ref={sortRef}>
                <button type="button" className="bl-btn outline" onClick={() => setSortOpen((o) => !o)}>
                  {ICON.sort}Sort by: {SORTS.find((s) => s.k === sort).label}
                  {sort === "urgent" && <span className="bl-hint" title={SORTS[0].hint}>?</span>}
                  {ICON.caret}
                </button>
                {sortOpen && (
                  <div className="bl-menu bl-sort-menu">
                    <div className="bl-menu-title">Sort by</div>
                    {SORTS.map((s) => (
                      <button key={s.k} type="button" className={`bl-menu-item${sort === s.k ? " selected" : ""}`} onClick={() => { setSort(s.k); setSortOpen(false); }}>
                        {s.label}{sort === s.k && ICON.check}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="bl-table-card">
            <div className="bl-table-scroll">
              <div className="bl-grid bl-thead pl-grid">
                <div className="bl-c-check"><input type="checkbox" className="bl-check" checked={allOnPage} onChange={toggleAll} aria-label="Select all on this page" /></div>
                <div>Bill ID</div>
                <div>Vendor</div>
                <div>Payment Due Date</div>
                <div>Payment Status</div>
                <div className="bl-c-total">Total Amount (IDR)</div>
                <div className="bl-c-total">Outstanding (IDR)</div>
                <div className="bl-c-total">Pending Approval (IDR)</div>
                <div className="bl-c-total">Ready to Record (IDR)</div>
                <div>Request Status</div>
                <div>Approval</div>
              </div>

              {pageRows.length === 0 ? (
                <div className="bl-empty">
                  <div className="bl-empty-t">{search || fCount ? "No payments match" : tab === "paid" ? "No paid bills yet" : "No payments here"}</div>
                  <div className="bl-empty-s">{search || fCount ? "Try a different search or clear the filter." : "Posted bills show up here once they are ready to pay."}</div>
                  {(search || fCount > 0) && (
                    <button type="button" className="bl-btn outline" onClick={() => { setSearch(""); setFilter(BLANK_FILTER()); }}>Clear search and filter</button>
                  )}
                </div>
              ) : pageRows.map((r) => {
                const due = r.payKey === "paid" ? null : dueText(r.daysOverdue);
                const pay = PAY_META[r.payKey];
                const req = REQUEST_STATUS_META[r.reqKey];
                const isSel = selected.has(r.id);
                return (
                  <div key={r.id} className="bl-row-wrap">
                    <div className={`bl-grid bl-row pl-grid${isSel ? " checked" : ""}`} onClick={() => openRow(r)}>
                      <div className="bl-c-check" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" className="bl-check" checked={isSel} onChange={() => toggle(r.id)} aria-label={`Select ${r.billNo}`} />
                      </div>
                      <div className="pl-c-id">
                        <span className="pl-id">{r.source === "expense" && <span className="pl-src expense">Expense</span>}{r.billNo}</span>
                        <span className="pl-inv">{r.source === "expense" ? "Journal" : "Invoice No"}: <span className="mono">{r.reference || "-"}</span></span>
                      </div>
                      <div className="pl-c-vendor">
                        <span className="bl-vendor">{r.vendorName}</span>
                        <RelationshipTierControl vendorId={r.vendorId} editable={false} />
                      </div>
                      <div className="bl-c-date">
                        {formatDateEn(r.dueDate)}
                        {due && <div className={`pl-due ${due.cls}`}>{due.text}</div>}
                      </div>
                      <div className="bl-c-pay"><span className={`bl-pay ${pay.cls}`}><span className="bl-pay-dot" />{pay.label}</span></div>
                      <div className="bl-c-total pl-num">{fmt2(r.total)}</div>
                      <div className="bl-c-total pl-num">{dash(r.outstanding)}</div>
                      <div className="bl-c-total pl-num">{dash(r.pending)}</div>
                      <div className="bl-c-total pl-num">{dash(r.ready)}</div>
                      <div className="bl-c-status">
                        {r.payKey === "paid" ? <span className="pl-dash">-</span> : <span className={`bl-pill ${req.tone}`}>{req.label}</span>}
                        {r.payKey !== "paid" && r.blockingCount > 0 && (
                          <span className="bl-exc blocking" title={r.flags.filter((f) => f.tier === "blocking").map((f) => f.label).join(" · ")}>
                            <span className="bl-exc-dot" />{r.blockingCount} Blocking
                            {r.otherFlags > 0 && <span className="bl-exc-more">+{r.otherFlags}</span>}
                          </span>
                        )}
                        {r.mayApprove && <span className="pl-yours">Waiting for you</span>}
                      </div>
                      <div className={`pl-approval${r.approval ? (r.approval.done === r.approval.total ? " done" : " wait") : ""}`}>
                        {r.approval ? `${r.approval.done} of ${r.approval.total} approved` : "-"}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="bl-pager">
              <div className="bl-rows-wrap" ref={rowsRef}>
                <button type="button" className="bl-btn outline bl-rows-btn" onClick={() => setRowsOpen((o) => !o)}>{pageSize} Rows {ICON.caret}</button>
                {rowsOpen && (
                  <div className="bl-menu bl-rows-menu">
                    {[10, 20, 50].map((n) => (
                      <button key={n} type="button" className={`bl-menu-item${pageSize === n ? " selected" : ""}`} onClick={() => { setPageSize(n); setPage(1); setRowsOpen(false); }}>
                        {n} Rows{pageSize === n && ICON.check}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="bl-pages">
                {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
                  <button key={n} type="button" className={`bl-page-btn${n === curPage ? " on" : ""}`} onClick={() => setPage(n)}>{n}</button>
                ))}
              </div>
              <div className="bl-pager-nav">
                <button type="button" className="bl-btn outline" disabled={curPage <= 1} onClick={() => setPage(curPage - 1)}>‹ Previous</button>
                <button type="button" className="bl-btn outline" disabled={curPage >= pages} onClick={() => setPage(curPage + 1)}>Next ›</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="bl-footer">
        <div className="bl-footer-left">
          {picked.length > 0 && (
            <>
              <span><b className="bl-num">{picked.length}</b> Selected</span>
              <button type="button" className="bl-fbtn" onClick={() => setSelected(new Set())}>{ICON.x}Clear</button>
            </>
          )}
          <span className="bl-footer-showing">Showing <b className="bl-num">{rows.length}</b> payments</span>
        </div>
        <div className="bl-footer-right">
          <span className="bl-footer-lbl">{picked.length > 0 ? "Remaining subtotal selected" : "Outstanding subtotal page"}</span>
          <span className="bl-footer-total">IDR {fmt2(picked.length > 0 ? selectedOutstanding : pageOutstanding)}</span>
          <button type="button" className="bl-fbtn" onClick={() => downloadCsv(picked.length > 0 ? picked : rows, picked.length > 0 ? "payments-selected.csv" : "payments.csv")}>
            {ICON.download}{picked.length > 0 ? `Export ${picked.length} Selected` : "Export Visible"}
          </button>
          {bulk.approve && <button type="button" className="bl-fbtn light" onClick={() => setModal("approve")}>{ICON.approve}Approve</button>}
          {bulk.record && <button type="button" className="bl-fbtn light" onClick={() => goRecord(picked.map((l) => l.id))}>{ICON.record}Record Payment</button>}
          {bulk.request && <button type="button" className="bl-fbtn light" onClick={() => setModal("request")}>{ICON.send}Request Payment</button>}
          {picked.length > 0 && !bulk.approve && !bulk.record && !bulk.request && (
            <span className="pl-mixed" title="Request, approve and record apply only when every selected bill is at that step for you.">No action for this mix</span>
          )}
        </div>
      </div>

      {modal === "request" && <BulkRequestModal lines={picked} onSend={doBulkRequest} onClose={() => setModal(null)} />}
      {modal === "approve" && <BulkApproveModal lines={picked} onApprove={doBulkApprove} onClose={() => setModal(null)} />}
      <PrToast toast={toast} onClose={closeToast} />
    </div>
  );
}
