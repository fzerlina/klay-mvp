// Bank Reconciliation — every statement line, reconciled by a person.
//
// Production match of the Figma "Payment - Bank Recon" (Bank Reconciliation
// section, 13 Dec 2026). The engine is unchanged: lib/bankMatching.js suggests
// what each line is, lib/bankRecon.js derives each account's state, and
// BankReconContext holds what people decided. This file is the screen:
//
//   Header        title, subtitle, Upload Statement (opens the file picker;
//                 progress shows inline above the cards, then a result modal
//                 — Verified / Needs attention / Blocked — and nothing is
//                 imported until Confirm & Import)
//   Account cards selected first, then In progress → Reconciled → Not started
//                 (grooming 17 Nov); Ending Bank / Ending Klay / Difference
//   Tabs          To Reconcile · To Match · To Submit · Marked for Later |
//                 Reconciled · Submitted Journal
//
// Rules kept deliberately:
//   No confidence scores; nothing reconciles automatically.
//   Create Journal and a booked difference write the journal as Pending
//   review (grooming 17 Nov). A pending cash journal is listed in To Match but
//   can't be ticked until it is approved on Journal Entry.
//   To Submit is only for bank charges and interest.
//   Remove Line is on every To Match line, asks why, and never deletes: the
//   line is kept (and shown) with who removed it and why, and while it is out
//   the account cannot be reconciled.

import { useState, useEffect, useMemo, useRef, useCallback, Fragment } from "react";
import "../components/master-data.css";
import "./bank-recon-prod.css";
import { COMPANY_BANK_ACCOUNTS, bankAccountById } from "../data/seed/bankAccounts";
import { periodLabel, statementFor, nextStatementThrough, coverageOf, CURRENT_PERIOD } from "../data/seed/bankStatement";
import { isOpen, countOf, reconcile } from "../lib/bankMatching";
import { runReconciliation, stateOf, reconcilable } from "../lib/bankRecon";
import { draftEntry, draftProblem, postedEntry, differenceEntry } from "../lib/reconJournal";
import { useJournalEntries } from "../state/JournalEntriesContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { usePayments } from "../state/PaymentsContext";
import { useBankRecon } from "../state/BankReconContext";
import { useClosePeriod } from "../state/ClosePeriodContext";
import { useAccountingSettings } from "../state/AccountingSettingsContext";
import { matchBalance, allocate, inDirection } from "../lib/manualMatch";
import ReconJournalModal from "../components/ReconJournalModal";
import QuickDraftModal from "../components/QuickDraftModal";
import { balancesOf } from "../lib/bankBalance";
import { bookRecordsFor } from "../lib/bankLedger";
import { useBills } from "../state/BillsContext";
import { useVendors } from "../state/VendorsContext";
import { useCustomers } from "../state/CustomersContext";
import { useInvoices } from "../state/InvoicesContext";
import { auditTextFor, breakdownTotal } from "../lib/paymentBreakdown";
import { TODAY, addDays } from "../lib/clock";
import { COA } from "../data/seed/coa";
import { DEFAULT_ACCOUNTS } from "../data/seed/defaultAccounts";
import { ROLES } from "../data/seed/roles";

const TODAY_ISO = TODAY.toISOString().slice(0, 10);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ── Formatting ───────────────────────────────────────────────────────────────

const fmtRp = (n) => Math.abs(n || 0).toLocaleString("id-ID", { maximumFractionDigits: 0 });
const fmt2 = (n) => Math.abs(n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed2 = (n) => (n < 0 ? `− (${fmt2(n)})` : fmt2(n));
const fmtDay = (iso) => (iso ? `${iso.slice(8, 10)} ${MONTHS[parseInt(iso.slice(5, 7), 10) - 1]} ${iso.slice(0, 4)}` : "—");
const plural = (n, w, ws) => `${n} ${n === 1 ? w : ws || `${w}s`}`;
const sizeOf = (b) => (b >= 1024 * 1024 ? `${Math.max(1, Math.round(b / (1024 * 1024)))}MB` : `${Math.max(1, Math.round(b / 1024))}KB`);
const LEAVES = COA.filter((a) => a.type !== "group");
const acctName = (code) => LEAVES.find((a) => a.code === code)?.name || code;
const stop = (fn) => (e) => { e.stopPropagation(); fn(); };

function Amt({ n, className = "" }) {
  if (n == null) return <span className={`br-amt ${className}`}>—</span>;
  return <span className={`br-amt${n < 0 ? " neg" : ""} ${className}`}>{signed2(n)}</span>;
}

// ── Icons ────────────────────────────────────────────────────────────────────

const ICONS = {
  upload: <><path d="M12 15V4" /><path d="M7 9l5-5 5 5" /><path d="M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  x: <><path d="M6 6l12 12" /><path d="M18 6L6 18" /></>,
  plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
  arrow: <><path d="M5 12h14" /><path d="M13 6l6 6-6 6" /></>,
  chevron: <path d="M6 9l6 6 6-6" />,
  dot: <circle cx="12" cy="12" r="3" />,
  sparkle: <><path d="M12 3l1.8 4.6 4.7 1.9-4.7 1.8L12 16l-1.8-4.7-4.7-1.8 4.7-1.9L12 3z" /><path d="M18.5 15l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z" /></>,
  alert: <><path d="M12 3.5l9 16H3l9-16z" /><path d="M12 10v4" /><path d="M12 17v.01" /></>,
  shield: <><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>,
  ban: <><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6l12.8 12.8" /></>,
  file: <><path d="M14 3H7a1 1 0 00-1 1v16a1 1 0 001 1h10a1 1 0 001-1V7l-4-4z" /><path d="M14 3v4h4" /></>,
  journal: <><rect x="5" y="3" width="14" height="18" rx="1.5" /><path d="M9 8h6M9 12h6M9 16h4" /></>,
  inbox: <><path d="M3 13l3-8h12l3 8" /><path d="M3 13v6h18v-6h-5l-1.5 2h-5L8 13H3z" /></>,
  trash: <><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /></>,
};
function Ic({ n, className = "md-ic" }) {
  return <svg viewBox="0 0 24 24" className={className} aria-hidden>{ICONS[n]}</svg>;
}

// ── Tabs ─────────────────────────────────────────────────────────────────────
//
// Every bank line is in exactly one tab. A removed line sits in none: it is
// listed under To Match's bank lines with who removed it and why.

const JOURNAL_DETECTORS = new Set(["FEE_PATTERN", "INTEREST_CREDIT", "INTEREST_TAX"]);

function tabOf(ex) {
  const r = ex.resolution;
  if (r?.removed) return "removed";
  if (r?.action === "later") return "later";
  if (r?.action === "post-journal") return "posted";
  if (r) return "reconciled";
  if (ex.manual) return "tomatch";
  if (JOURNAL_DETECTORS.has(ex.detector)) return "journals";
  return ex.detector === "EXACT_AMOUNT" ? "confirm" : "tomatch";
}

const TABS = [
  { k: "confirm", lbl: "To Reconcile" },
  { k: "tomatch", lbl: "To Match" },
  { k: "journals", lbl: "To Submit" },
  { k: "later", lbl: "Marked for Later" },
  { k: "reconciled", lbl: "Reconciled", done: true },
  { k: "posted", lbl: "Submitted Journal", done: true },
];
const TAB_LBL = Object.fromEntries(TABS.map((t) => [t.k, t.lbl]));
const JOURNAL_GROUPS = [
  { k: "fees", lbl: "Bank Charges", test: (e) => e.detector === "FEE_PATTERN" },
  { k: "interest", lbl: "Interest", test: (e) => e.detector !== "FEE_PATTERN" },
];
const NO_FILTER = { dir: "all", search: "" };
const DIRS = [["all", "All"], ["in", "Money In"], ["out", "Money Out"]];
const WHY_NOT = "Needs the Reconcile bank permission";
const SEARCH_PH = "Search description, vendor, customer, amount, or reference";

// What a cash journal is, in the words the Figma uses.
function txnType(r) {
  if (!r) return "Journal";
  if (r.kind === "ap_payment") return "Vendor Payment";
  const c = r.contraCodes || [];
  if (c.includes(DEFAULT_ACCOUNTS.ar)) return r.amount >= 0 ? "Customer Receipt" : "Customer Refund";
  if (c.includes(DEFAULT_ACCOUNTS.ap)) return r.amount < 0 ? "Vendor Payment" : "Vendor Refund";
  return "Journal";
}
const refLine = (ref, billId) => `${ref || "—"}${billId && billId !== ref ? ` · ${billId}` : ""}`;

const haystack = (e) => [
  e.description, e.counterparty, e.title, e.suggestion?.ref, e.suggestion?.billId, e.suggestion?.party,
  e.resolution?.note, ...(e.resolution?.journals || []), String(Math.abs(e.amount)), fmt2(e.amount), fmtDay(e.date),
].join(" ").toLowerCase();
const recordHay = (r) => [r.ref, r.billId, r.counterparty, r.label, txnType(r), fmtDay(r.date), String(Math.abs(r.amount)), fmt2(r.amount)]
  .join(" ").toLowerCase();

// ── Account card ─────────────────────────────────────────────────────────────

const STATE_RANK = { IN_PROGRESS: 0, RECONCILED: 1, NO_STATEMENT: 2, OUT_OF_SCOPE: 3 };
function pillOf(run) {
  const k = run.state.key;
  if (k === "RECONCILED") return { lbl: "Reconciled", tone: "success" };
  if (k === "IN_PROGRESS") return { lbl: "In Progress", tone: "warning" };
  if (k === "OUT_OF_SCOPE") return { lbl: "Not Reconciled Here", tone: "neutral" };
  return { lbl: "Not Started", tone: "neutral" };
}
function spanOf(st) {
  if (!st?.from || !st?.through) return "";
  return `${parseInt(st.from.slice(8, 10), 10)}-${parseInt(st.through.slice(8, 10), 10)} ${MONTHS[parseInt(st.through.slice(5, 7), 10) - 1]} ${st.through.slice(0, 4)}`;
}

function AccountCard({ run, bal, selected, onSelect }) {
  const { account, statement } = run;
  const pill = pillOf(run);
  const loaded = statement.loaded && reconcilable(account);
  const open = run.exceptions.filter(isOpen).length;
  const total = statement.lines?.length || 0;
  const diffWarn = bal?.diff != null && bal.diff !== 0;
  const why = bal?.diff == null ? undefined
    : `${plural(bal.notInKlay.n, "bank line")} not in Klay yet: Rp ${fmtRp(bal.notInKlay.amount)}\n`
      + `${plural(bal.notOnBank.n, "Klay entry", "Klay entries")} not on the statement yet: Rp ${fmtRp(bal.notOnBank.amount)}`;
  return (
    <button type="button" className={`br-card${selected ? " on" : ""}`} onClick={() => onSelect(account.id)} aria-pressed={selected}>
      <div className="br-card-head">
        <span className="br-card-name">{account.name}</span>
        <span className="br-card-no">{account.number}</span>
        <span className={`md-pill sm ${pill.tone}`}>{pill.lbl}</span>
      </div>
      <div className="br-card-rows">
        <span>Ending Bank:</span>
        <b>{bal?.bank != null ? `IDR ${fmtRp(bal.bank)}` : "-"}</b>
        <span>Ending Klay:</span>
        <b>IDR {fmtRp(bal ? bal.klay : statement.closingBalance)}</b>
        <span>Difference:</span>
        <b className={diffWarn ? "warn" : ""} title={why}>{bal?.diff != null ? `IDR ${bal.diff < 0 ? "−" : ""}${fmtRp(bal.diff)}` : "-"}</b>
      </div>
      <div className="br-card-foot">
        {loaded
          ? `Period: ${spanOf(statement)} • ${plural(total, "line")} (${open ? `${open} to be resolved` : "all resolved"})`
          : !reconcilable(account) ? "No GL account mapped" : "No statement yet"}
      </div>
    </button>
  );
}

// ── Small pieces ─────────────────────────────────────────────────────────────

function Search({ value, onChange, placeholder, className = "" }) {
  return (
    <label className={`md-search ${className}`}>
      <Ic n="search" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      {value && <button type="button" className="md-search-x" onClick={() => onChange("")} aria-label="Clear search">×</button>}
    </label>
  );
}

function Empty({ title, body, children }) {
  return (
    <div className="md-empty">
      <span className="md-empty-ic"><Ic n="inbox" /></span>
      <div className="md-empty-title">{title}</div>
      <div className="md-empty-body">{body}</div>
      {children}
    </div>
  );
}

function AcctCell({ lines }) {
  const l = lines[0];
  return (
    <span className="br-acct" title={lines.map((x) => `${x.account_code} • ${x.account_name || acctName(x.account_code)}`).join("\n")}>
      {l ? <><span className="mono">{l.account_code}</span><span className="dot">•</span>{l.account_name || acctName(l.account_code)}</> : "—"}
      {lines.length > 1 && <span className="br-sub sans">+{lines.length - 1} more</span>}
    </span>
  );
}

function Toast({ t, onClose }) {
  return (
    <div className="br-toast" role="status">
      <span className="br-toast-ico"><Ic n="check" /></span>
      <div>
        <div className="br-toast-title">{t.title}</div>
        {t.body && <div className="br-toast-body">{t.body}</div>}
      </div>
      <button type="button" className="br-toast-x" onClick={onClose} aria-label="Dismiss">×</button>
      <span className="br-toast-bar" />
    </div>
  );
}

// ── Upload ───────────────────────────────────────────────────────────────────

const STEPS = ["Read the file", "Recognize the bank", "Add only new lines", "Match the new lines", "Summary"];
const STEP_MS = 650;

function UploadProgress({ u }) {
  const pct = Math.min(100, Math.round(((u.step + 0.5) / STEPS.length) * 100));
  return (
    <div className="br-progress" role="status" aria-live="polite">
      <div className="br-progress-title"><span className="br-spin" />Uploading file…</div>
      <div className="br-progress-bar"><span style={{ width: `${pct}%` }} /></div>
      <div className="br-progress-file">{u.file.name} <span>• {sizeOf(u.file.size)}</span></div>
      <div className="br-steps">
        {STEPS.map((s, i) => (
          <Fragment key={s}>
            {i > 0 && <span className={`br-step-line${i <= u.step ? " done" : ""}`} />}
            <span className={`br-step${i < u.step ? " done" : i === u.step ? " active" : ""}`}>
              {i < u.step ? <Ic n="check" /> : i === u.step ? <span className="br-spin" /> : <Ic n="dot" />}
              {s}
            </span>
          </Fragment>
        ))}
      </div>
    </div>
  );
}

const RESULT_COPY = {
  verified: { ico: ["ok", "shield"], title: "Statement uploaded", sub: "Please review this upload before importing." },
  attention: { ico: ["warn", "alert"], title: "Statement uploaded", sub: "Some soft checks need a look before you rely on this. You can still import." },
  block: { ico: ["bad", "ban"], title: "Statement can't be used", sub: "A hard check failed. This statement can't be used until it's fixed." },
};

function UploadResult({ u, onConfirm, onClose }) {
  const [ok, setOk] = useState(false);
  const acct = bankAccountById(u.accountId);
  const st = u.issued;
  const copy = RESULT_COPY[u.kind];
  const blocked = u.kind === "block";
  return (
    <div className="br-modal-backdrop" onClick={onClose}>
      <div className="br-modal" role="dialog" aria-label={copy.title} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="br-modal-x" onClick={onClose} aria-label="Close"><Ic n="x" /></button>
        <div className="br-modal-body">
          <span className={`br-modal-ico ${copy.ico[0]}`}><Ic n={copy.ico[1]} /></span>
          <h2 className="br-modal-title">{copy.title}</h2>
          <p className="br-modal-sub">{copy.sub}</p>
          <div className="br-sum">
            <div className="br-sum-head">
              <b>Summary</b> • {periodLabel(CURRENT_PERIOD)} • {acct?.name} {acct?.number}
              <span className="file" title={u.file.name}><Ic n="file" />{u.file.name}</span>
            </div>
            <div className="br-checks">
              {blocked
                ? u.problems.map((p) => <div className="br-check bad" key={p}><Ic n="x" />{p}</div>)
                : (
                  <>
                    {u.kind === "verified" && <div className="br-check ok"><Ic n="check" />All automated checks passed.</div>}
                    {u.warnings.map((w) => <div className="br-check warn" key={w}><Ic n="alert" />{w}</div>)}
                    {u.balanceOk && <div className="br-check ok"><Ic n="check" />Opening balance matches the previous closing balance.</div>}
                  </>
                )}
            </div>
            {!blocked && st?.loaded && (
              <div className="br-sum-meta">
                Period <b>{fmtDay(st.from)} – {fmtDay(st.through)}</b> · Opening <b>IDR {fmt2(st.openingBalance)}</b> · Ending <b>IDR {fmt2(st.closingBalance)}</b>
              </div>
            )}
            {!blocked && (
              <div className="br-sum-foot">
                <b>{plural(u.added, "line")} added</b>
                {u.added
                  ? <>: {u.where.confirm} to reconcile · {u.where.tomatch} to match{u.dups ? <span className="dup"> ({plural(u.dups, "possible duplicate")})</span> : null} · {u.where.journals} to submit</>
                  : " — every line in this file is already on file."}
              </div>
            )}
          </div>
          {u.kind === "attention" && (
            <p className="br-confirm-note">This statement needs attention. Importing will flag it and notify the Finance Manager to review.</p>
          )}
          {!blocked && (
            <label className="br-confirm">
              <input type="checkbox" className="md-check" checked={ok} onChange={(e) => setOk(e.target.checked)} />
              I confirm this is a valid bank mutation
            </label>
          )}
        </div>
        <div className="br-modal-ft">
          {blocked ? (
            <button type="button" className="md-btn danger-solid" onClick={onClose}>Discard</button>
          ) : (
            <>
              <button type="button" className="md-btn outline neutral" onClick={onClose}>Cancel</button>
              <button type="button" className="md-btn primary" disabled={!ok} onClick={onConfirm}>Confirm &amp; Import</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Remove line ──────────────────────────────────────────────────────────────
//
// Agreed 17 Nov: Remove on every statement line, no approval, never deleted,
// and the account can't be reconciled while the lines no longer add up. vina
// asked for the reason, so the team learns the real cases.

const REMOVE_REASONS = ["Duplicate", "Misread by system", "Wrong account or period", "Other"];

function RemoveLineModal({ line, onRemove, onClose }) {
  const [reason, setReason] = useState(line.detector === "DUPLICATE_PAYMENT" ? "Duplicate" : "");
  const [note, setNote] = useState("");
  const blocked = !reason || (reason === "Other" && !note.trim());
  return (
    <div className="br-modal-backdrop" onClick={onClose}>
      <div className="br-modal" role="dialog" aria-label="Remove line" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="br-modal-x" onClick={onClose} aria-label="Close"><Ic n="x" /></button>
        <div className="br-modal-body">
          <span className="br-modal-ico bad"><Ic n="trash" /></span>
          <h2 className="br-modal-title">Remove this line?</h2>
          <p className="br-modal-sub">
            {fmtDay(line.date)} · {line.description} · {signed2(line.amount)}. It stays in the audit trail and can be restored.
            While it&rsquo;s out, the lines won&rsquo;t add up to the statement&rsquo;s ending balance, so the account can&rsquo;t be marked reconciled.
          </p>
          <div className="br-field" style={{ marginTop: 16 }}>
            <span className="br-label">Reason</span>
            <select className="md-select" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Choose a reason…</option>
              {REMOVE_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <div className="br-field">
            <span className="br-label">Note {reason !== "Other" && <span className="opt">(optional)</span>}</span>
            <textarea className="md-textarea" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What happened with this line?" />
            <span className="md-counter">{note.length}/300</span>
          </div>
        </div>
        <div className="br-modal-ft">
          <button type="button" className="md-btn outline neutral" onClick={onClose}>Cancel</button>
          <button type="button" className="md-btn danger-solid" disabled={blocked} onClick={() => onRemove(line, reason, note.trim())}>Remove Line</button>
        </div>
      </div>
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function BankReconciliationPage() {
  const { user, hasCapability } = useCurrentUser();
  // bank.reconcile covers matching and submitting alike. Create Journal alone
  // is also open to bank.quick_draft (Finance Manager).
  const canMatch = hasCapability("bank.reconcile");
  const canPost = canMatch;
  const canQuickDraft = canMatch || hasCapability("bank.quick_draft");
  const roleName = ROLES.find((r) => r.key === user.roleKeys?.[0])?.name || "";
  const { entries: jeEntries, addJournalEntry, peekNextJeNumber } = useJournalEntries();
  const { payments: allPayments, recordPayment } = usePayments();
  const { bills, updateBill } = useBills();
  const { vendors } = useVendors();
  const { customers } = useCustomers();
  const { invoices, recordReceipt } = useInvoices();
  const { resolutions, drafts, manual, reopened, quickDrafts, uploaded, markUploaded, resolve, unresolve, resolveMany, saveDraft, setManualFor, addQuickDraft } = useBankRecon();
  const { isLocked, nextOpenPeriod } = useClosePeriod();
  const { reconDifferenceAccounts } = useAccountingSettings();
  const openPostDate = `${nextOpenPeriod}-01`;
  const period = CURRENT_PERIOD;

  const [selectedAccount, setSelectedAccount] = useState("bca-op");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [journalFor, setJournalFor] = useState(null);
  const [quickFor, setQuickFor] = useState(null);
  const [removeFor, setRemoveFor] = useState(null);
  const [tab, setTab] = useState(null);
  const [filters, setFilters] = useState({});
  const [klaySearch, setKlaySearch] = useState("");
  const [selLines, setSelLines] = useState(() => new Set());
  const [selRecords, setSelRecords] = useState(() => new Set());
  const [diffAcct, setDiffAcct] = useState("");
  const [matchMode, setMatchMode] = useState("open");
  const [selConfirm, setSelConfirm] = useState(() => new Set());
  const [closedGroups, setClosedGroups] = useState({});
  const [showRemoved, setShowRemoved] = useState(false);
  const [upload, setUpload] = useState(null);
  const [toast, setToast] = useState(null);
  const toastTmr = useRef(null);
  const toastId = useRef(0);
  const fileRef = useRef(null);
  const clearMatch = useCallback(() => { setSelLines(new Set()); setSelRecords(new Set()); setDiffAcct(""); setMatchMode("open"); }, []);

  function showToast(title, body = "") {
    toastId.current += 1;
    setToast({ id: toastId.current, title, body });
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(null), 4000);
  }
  useEffect(() => () => toastTmr.current && clearTimeout(toastTmr.current), []);

  // Payments recorded in this session count.
  const livePayments = useMemo(() => {
    const out = {};
    for (const [billId, p] of Object.entries(allPayments || {})) if (p?.history?.length) out[billId] = p.history;
    return Object.keys(out).length ? out : null;
  }, [allPayments]);

  // Journals waiting for review. A cash journal Klay wrote from this page
  // (Create Journal) can't be matched until it is approved.
  const pendingJe = useMemo(() => new Set(jeEntries.filter((j) => j.status === "pending").map((j) => j.je_number)), [jeEntries]);

  // One account's run with this session's decisions laid over it.
  const overlaid = useCallback((accountId) => {
    const run = runReconciliation(accountId, { extraPayments: livePayments, period });
    if (!run) return null;
    const exceptions = run.exceptions.map((e) => (resolutions[e.id] || manual[e.id] || reopened[e.id]
      ? {
        ...e,
        ...(resolutions[e.id] ? { resolution: resolutions[e.id] } : {}),
        ...(manual[e.id] ? { manual: true } : {}),
        ...(reopened[e.id] && !resolutions[e.id] ? { reopened: true, reversed: reopened[e.id] } : {}),
      }
      : e));
    const withRes = { ...run, exceptions };
    return { ...withRes, state: stateOf(withRes, run.statement), counts: countOf(run.lines, exceptions) };
  }, [livePayments, resolutions, manual, reopened, uploaded, period]); // eslint-disable-line react-hooks/exhaustive-deps

  const runs = useMemo(() => COMPANY_BANK_ACCOUNTS.map((a) => overlaid(a.id)).filter(Boolean), [overlaid]);

  const balanceById = useMemo(() => Object.fromEntries(runs
    .filter((r) => reconcilable(r.account) && (r.statement.loaded || r.statement.awaitingUpload))
    .map((r) => {
      const books = r.statement.loaded
        ? r.records
        : bookRecordsFor(r.accountId, { from: r.statement.from, to: r.statement.through, extraPayments: livePayments });
      const quick = Object.values(quickDrafts).filter((q) => q.accountId === r.accountId && q.period === period && !pendingJe.has(q.ref));
      return [r.accountId, balancesOf({ statement: r.statement, exceptions: r.exceptions, records: [...books, ...quick] })];
    })), [runs, quickDrafts, period, livePayments, pendingJe]);

  // Selected first, then In progress → Reconciled → Not started.
  const ordered = useMemo(() => [...runs].sort((a, b) => (STATE_RANK[a.state.key] ?? 9) - (STATE_RANK[b.state.key] ?? 9)), [runs]);
  const run = runs.find((r) => r.accountId === selectedAccount);
  const visibleCards = run ? [run, ...ordered.filter((r) => r !== run).slice(0, 2)] : ordered.slice(0, 3);
  const moreCount = ordered.length - visibleCards.length;
  const inScope = runs.filter((r) => (r.statement.loaded || r.statement.awaitingUpload) && reconcilable(r.account));
  const accountsDone = inScope.filter((r) => r.state.key === "RECONCILED").length;

  const records = useMemo(() => [
    ...(run?.records || []),
    ...Object.values(quickDrafts).filter((r) => r.accountId === selectedAccount && r.period === period),
  ].map((r) => (pendingJe.has(r.ref) ? { ...r, pendingReview: true } : r)), [run, quickDrafts, selectedAccount, period, pendingJe]);
  const recordById = useMemo(() => Object.fromEntries(records.map((r) => [r.id, r])), [records]);
  const account = run?.account || bankAccountById(selectedAccount);

  // Every row in its tab, oldest first (grooming 17 Nov).
  const allByTab = useMemo(() => {
    const out = { confirm: [], journals: [], tomatch: [], reconciled: [], posted: [], later: [], removed: [] };
    for (const e of run?.exceptions || []) out[tabOf(e)].push(e);
    for (const k of Object.keys(out)) out[k].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return out;
  }, [run]);

  const byTab = useMemo(() => {
    const out = {};
    for (const [k, rows] of Object.entries(allByTab)) {
      const f = filters[k] || NO_FILTER;
      const q = f.search.trim().toLowerCase();
      out[k] = rows.filter((e) => (k !== "tomatch" || inDirection(f.dir, e.amount)) && (!q || haystack(e).includes(q)));
    }
    return out;
  }, [allByTab, filters]);

  const tabCount = Object.fromEntries(TABS.map((t) => [t.k, allByTab[t.k].length]));
  const activeTab = tab || ["confirm", "tomatch", "journals"].find((k) => tabCount[k] > 0) || "reconciled";
  const f = filters[activeTab] || NO_FILTER;
  const setTabFilter = (k, patch) => setFilters((prev) => ({ ...prev, [k]: { ...(prev[k] || NO_FILTER), ...patch } }));
  const tmDir = (filters.tomatch || NO_FILTER).dir;

  useEffect(() => { setTab(null); }, [selectedAccount]);
  const preselect = useRef(null);
  useEffect(() => {
    clearMatch();
    setSelConfirm(new Set());
    if (preselect.current) { setSelLines(new Set([preselect.current])); preselect.current = null; }
  }, [selectedAccount, tmDir, activeTab, clearMatch]);

  const draftOf = useCallback(
    (ex) => (drafts[ex.id] ? { draft: drafts[ex.id], edited: true } : { draft: draftEntry({ exception: ex, account }), edited: false }),
    [drafts, account],
  );
  const postedOf = (ex) => jeEntries.find((j) => j.je_number === ex.resolution?.jeNumber) || draftOf(ex).draft;

  // ── Deciding ───────────────────────────────────────────────────────────────

  // A journal this page writes goes to review, never straight to the ledger.
  const pendingOf = (je) => ({ ...je, status: "pending", posted_by: null, posted_date: null, submitted_by: user.name, submitted_date: TODAY_ISO });

  function submitJournal(ex, draft, jeNumber) {
    const problem = draftProblem(draft, ex);
    if (problem) { showToast("Can't submit yet", problem); return null; }
    const postDate = isLocked(draft.je_date) ? openPostDate : null;
    const je = pendingOf(postedEntry({ draft, exception: ex, jeNumber, by: user.name, today: TODAY_ISO, postDate }));
    addJournalEntry(je);
    const kind = ex.detector === "FEE_PATTERN" ? "Bank charge" : ex.detector === "INTEREST_TAX" ? "Tax on interest" : "Interest";
    const moved = postDate ? ` Dated ${fmtDay(postDate)} — ${periodLabel(draft.je_date.slice(0, 7))} is closed.` : "";
    return { action: "post-journal", at: TODAY_ISO, by: user.name, jeNumber: je.je_number, note: `${kind} journal ${je.je_number} submitted for review by ${user.name}.${moved}` };
  }

  function reconcileSuggestion(ex) {
    const s = ex.suggestion;
    return { action: "reconcile", at: TODAY_ISO, by: user.name, recordIds: [s.recordId], journals: [s.ref], note: `Matched to ${s.ref}${s.billId && s.billId !== s.ref ? ` (${s.billId})` : ""} by ${user.name}.` };
  }

  const laterRes = () => ({ action: "later", at: TODAY_ISO, by: user.name, role: roleName, note: `Marked for later by ${user.name}.` });

  // Moving a line back, from any tab, returns it to To Match (grooming 17 Nov)
  // — except a bank charge or interest line, which still needs its journal.
  function backToMatch(ex) {
    unresolve(ex.id);
    if (!JOURNAL_DETECTORS.has(ex.detector) && ex.detector === "EXACT_AMOUNT") setManualFor(ex.id, true);
    return JOURNAL_DETECTORS.has(ex.detector) ? "To Submit" : "To Match";
  }

  function onAction(action, ex) {
    if (action === "later") {
      resolve(ex.id, laterRes());
      setSelConfirm((prev) => { const n = new Set(prev); n.delete(ex.id); return n; });
      showToast("Marked for later", `The ${fmtDay(ex.date)} line is in Marked for Later — it still needs reconciling.`);
      return;
    }
    if (action === "move-back") {
      const where = backToMatch(ex);
      showToast("Moved back", `The ${fmtDay(ex.date)} line is in ${where}.`);
      return;
    }
    if (action === "manual-match") {
      setManualFor(ex.id, true);
      preselect.current = ex.id;
      setTab("tomatch");
      showToast("Moved to To Match", `Tick the cash journals the ${fmtDay(ex.date)} line belongs with.`);
      return;
    }
    if (action === "restore") {
      setManualFor(ex.id, false);
      setSelLines((prev) => { const n = new Set(prev); n.delete(ex.id); return n; });
      showToast("Suggestion restored", "The line is back in To Reconcile.");
      return;
    }
    if (action === "undo") {
      const r = ex.resolution || {};
      const group = r.group || [ex.id];
      const lines = (run?.exceptions || []).filter((e) => group.includes(e.id));
      (lines.length ? lines : [ex]).forEach(backToMatch);
      showToast("Undone", group.length > 1 ? `${group.length} bank lines are back in To Match.` : `The ${fmtDay(ex.date)} line is back in To Match.`);
      return;
    }
    if (action === "edit-journal") { setJournalFor(ex); return; }
    if (action === "post-journal") {
      const res = submitJournal(ex, draftOf(ex).draft, peekNextJeNumber());
      if (!res) return;
      resolve(ex.id, res);
      showToast("Submitted for review", res.note);
      return;
    }
    if (action === "reconcile" && ex.suggestion) {
      const res = reconcileSuggestion(ex);
      resolve(ex.id, res);
      setSelConfirm((prev) => { const n = new Set(prev); n.delete(ex.id); return n; });
      showToast("Line reconciled", `${ex.description} is now reconciled to ${ex.suggestion.ref}.`);
    }
  }

  function onConfirmBatch(action) {
    const items = byTab.confirm.filter((e) => selConfirm.has(e.id));
    if (!items.length) return;
    const next = Object.fromEntries(items.map((e) => [e.id, action === "later" ? laterRes() : reconcileSuggestion(e)]));
    resolveMany(next);
    setSelConfirm(new Set());
    showToast(action === "later" ? "Marked for later" : "Lines reconciled", `${plural(items.length, "line")} ${action === "later" ? "moved to Marked for Later" : "reconciled to their suggested cash journals"}.`);
  }

  function onJournalSave(draft) {
    saveDraft(journalFor.id, { ...draft, editedBy: user.name });
    setJournalFor(null);
    showToast("Draft saved", "Submit it for review when it's right.");
  }

  function onJournalPost(draft) {
    const ex = journalFor;
    saveDraft(ex.id, { ...draft, editedBy: user.name });
    const res = submitJournal(ex, draft, peekNextJeNumber());
    if (!res) return;
    resolve(ex.id, res);
    setJournalFor(null);
    showToast("Submitted for review", res.note);
  }

  // ── Remove ────────────────────────────────────────────────────────────────
  //
  // Stored as a parked decision (action "later") so the line stays open
  // everywhere — the close board included — and the account can't reach
  // Reconciled while it is out.
  function onRemove(ex, reason, note) {
    resolve(ex.id, { action: "later", removed: true, reason, reasonNote: note, at: TODAY_ISO, by: user.name, role: roleName, note: `Removed by ${user.name} — ${reason}${note ? `: ${note}` : ""}.` });
    setSelLines((prev) => { const n = new Set(prev); n.delete(ex.id); return n; });
    setRemoveFor(null);
    showToast("Line removed", "A bank statement line was removed. It stays in the audit trail and can be restored.");
  }
  function onRestoreRemoved(ex) {
    unresolve(ex.id);
    showToast("Line restored", `The ${fmtDay(ex.date)} line is back in ${TAB_LBL[tabOf({ ...ex, resolution: null })]}.`);
  }

  // ── To Match ───────────────────────────────────────────────────────────────

  const manualCandidates = useMemo(() => {
    if (!run) return [];
    const used = {};
    const seen = new Set();
    for (const e of run.exceptions) {
      const r = e.resolution;
      if (!r || r.action === "later") continue;
      const key = r.matchId || e.id;
      if (seen.has(key)) continue;
      seen.add(key);
      if (r.recordAlloc) for (const [id, amt] of Object.entries(r.recordAlloc)) used[id] = (used[id] || 0) + amt;
      else for (const id of r.recordIds || []) used[id] = recordById[id]?.amount || 0;
    }
    return records.flatMap((r) => {
      const rest = r.amount - (used[r.id] || 0);
      if (Math.abs(rest) < 1) return [];
      return used[r.id] ? [{ ...r, amount: rest, original: r.amount }] : [r];
    });
  }, [run, records, recordById]);

  const { matchCandidates, spokenFor } = useMemo(() => {
    if (!run) return { matchCandidates: [], spokenFor: 0 };
    const claimed = new Set();
    for (const e of run.exceptions) {
      if (!isOpen(e) || !e.suggestion || e.manual) continue;
      if (e.suggestion.recordId) claimed.add(e.suggestion.recordId);
    }
    const through = run.statement.through;
    const inWindow = manualCandidates.filter((r) => !through || r.date <= through);
    const free = inWindow.filter((r) => !claimed.has(r.id));
    return { matchCandidates: free, spokenFor: inWindow.length - free.length };
  }, [run, manualCandidates]);

  const klayShown = useMemo(() => {
    const q = klaySearch.trim().toLowerCase();
    return [...matchCandidates]
      .filter((r) => !q || recordHay(r).includes(q))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }, [matchCandidates, klaySearch]);

  const matchLines = byTab.tomatch.filter((e) => selLines.has(e.id));
  const matchRecords = matchCandidates.filter((r) => selRecords.has(r.id) && !r.pendingReview);
  const matchBankTotal = matchLines.reduce((s, l) => s + l.amount, 0);
  const matchBal = matchBalance(matchBankTotal, matchRecords, { diffAcct, mode: matchMode });
  const toggleIn = (setter) => (id) => setter((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleLine = toggleIn(setSelLines);
  const toggleRecord = toggleIn(setSelRecords);
  const quickLine = matchLines.length === 1 ? matchLines[0] : null;

  const diffPreview = useMemo(() => {
    if (!matchLines.length || !matchRecords.length || !matchBal.booking) return null;
    return differenceEntry({ account, date: matchLines[0].date, description: "", refs: "", diff: { accountCode: diffAcct, amount: matchBal.left } });
  }, [matchLines, matchRecords, matchBal, diffAcct, account]);

  function reconcileLines(lines, picked, diff = null) {
    if (!lines.length) return null;
    const primary = lines[0];
    const ex = lines.length === 1 ? primary : { ...primary, amount: lines.reduce((s, l) => s + l.amount, 0) };
    const settledAmount = ex.amount - (diff?.amount || 0);
    const alloc = allocate(settledAmount, picked).filter((a) => a.share !== 0);
    const restOf = (a) => `Rp ${fmtRp(Math.abs(a.item.amount - a.share))} left open`;
    const refs = alloc.map((a) => (a.full ? a.item.ref : `${a.item.ref} (${restOf(a)})`)).join(" + ");
    const together = lines.length > 1 ? ` together with ${plural(lines.length - 1, "other bank line")}` : "";
    let note = `Matched manually${together} to ${refs} by ${user.name}.`;
    let je = null;
    if (diff) {
      const entry = differenceEntry({ account, date: primary.date, description: lines.map((l) => l.description).join(" + "), refs, diff });
      const pseudo = { amount: diff.amount, lineId: primary.lineId };
      const problem = draftProblem(entry, pseudo);
      if (problem) { showToast("Can't reconcile yet", problem); return null; }
      const postDate = isLocked(entry.je_date) ? openPostDate : null;
      je = pendingOf(postedEntry({ draft: entry, exception: pseudo, jeNumber: peekNextJeNumber(), by: user.name, today: TODAY_ISO, postDate }));
      addJournalEntry(je);
      note += ` Rp ${fmtRp(diff.amount)} difference to ${diff.accountCode} sent for review as ${je.je_number}.`;
    }
    const res = {
      action: "manual-match", at: TODAY_ISO, by: user.name, note, matchId: primary.id,
      recordIds: alloc.map((a) => a.item.id),
      recordAlloc: Object.fromEntries(alloc.map((a) => [a.item.id, a.share])),
      journals: [...alloc.map((a) => a.item.ref), ...(je ? [je.je_number] : [])],
      ...(diff ? { difference: { accountCode: diff.accountCode, amount: diff.amount }, jeNumber: je.je_number } : {}),
      ...(lines.length > 1 ? { group: lines.map((l) => l.id) } : {}),
    };
    resolveMany(Object.fromEntries(lines.map((l) => [l.id, res])));
    showToast(lines.length > 1 ? "Lines reconciled" : "Line reconciled", note);
    return res;
  }

  function onMatchReconcile() {
    if (!matchLines.length || !matchBal.balanced || !canMatch) return;
    reconcileLines(matchLines, matchRecords, matchBal.booking ? { accountCode: diffAcct, amount: matchBal.left } : null);
    clearMatch();
  }

  function onMatchLater() {
    if (!matchLines.length) return;
    const res = laterRes();
    resolveMany(Object.fromEntries(matchLines.map((l) => [l.id, res])));
    showToast("Marked for later", `${plural(matchLines.length, "line")} moved to Marked for Later.`);
    clearMatch();
  }

  // Create Journal: the cash journal a To Match line is missing. A journal goes
  // to review first (grooming 17 Nov); a bill payment is recorded unapproved
  // and its approvers get a task, so it can be matched straight away.
  function onQuickPost(p) {
    const line = quickFor;
    const by = user.name;
    const base = { accountId: account.id, period, date: line.date, amount: line.amount, counterparty: p.party, quick: true, lineId: line.lineId };
    let record;
    if (p.kind === "bill-payment") {
      const index = allPayments[p.bill.id]?.history?.length || 0;
      const jeBy = recordPayment([{ id: p.bill.id, breakdown: p.breakdown, paysInFull: p.full, date: line.date, fromBank: { lineId: line.lineId, accountId: account.id } }], by, { unapproved: true });
      const open = p.bill.sisa != null ? p.bill.sisa : p.bill.total;
      updateBill(p.bill.id, p.full ? { pay: "paid", sisa: 0 } : { sisa: open - breakdownTotal(p.breakdown) }, {
        type: "paid", by, date: line.date, time: "",
        action: `${auditTextFor(p.breakdown, p.full, { sourceName: account.name })} — recorded from the bank statement without an approval`,
      });
      record = { ...base, id: `${p.bill.id}:${index}`, kind: "ap_payment", ref: jeBy?.[p.bill.id] || p.bill.id, label: `Payment to ${p.party}`, billId: p.bill.id };
      addQuickDraft(record);
      setSelLines(new Set([line.id]));
      setSelRecords(new Set([record.id]));
      setQuickFor(null);
      showToast("Payment recorded", `${record.ref} is ticked in Cash Journals. Reconcile to finish — payment approvers get a task to review it.`);
      return;
    }
    const postDate = isLocked(line.date) ? openPostDate : null;
    const jeNumber = peekNextJeNumber();
    addJournalEntry({
      je_number: jeNumber, je_date: postDate || line.date, status: "pending", memo: p.memo,
      reference_type: "bank_quick_draft", reference_id: line.lineId,
      created_by: by, created_date: TODAY_ISO, submitted_by: by, submitted_date: TODAY_ISO, posted_by: null, posted_date: null,
      lines: p.entry.lines.map((l) => ({ account_code: l.account_code, account_name: l.account_name, debit: l.debit || 0, credit: l.credit || 0, description: l.description || "" })),
    });
    if (p.invoice) recordReceipt(p.invoice.id, { amount: Math.abs(line.amount), date: line.date, lineId: line.lineId, by, paysInFull: p.paysInFull });
    record = { ...base, id: `${jeNumber}:qd`, kind: "je", ref: jeNumber, label: p.memo, contraCodes: [p.contra], billId: null };
    addQuickDraft(record);
    setSelLines(new Set([line.id]));
    setSelRecords(new Set());
    setQuickFor(null);
    showToast("Journal submitted for review", `${jeNumber} is in Cash Journals as Pending Review. Match it to the line once it's approved.`);
  }

  // ── Upload ─────────────────────────────────────────────────────────────────
  //
  // The file stands for the latest statement the bank has for the selected
  // account. Checks run first; nothing is imported until Confirm & Import.
  // Demo hooks: a file name containing "attention" adds a soft warning, one
  // containing "invalid" fails a hard check.
  function startUpload(file) {
    if (!account) return;
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const onFileThrough = coverageOf(account.id, period);
    const target = nextStatementThrough(account.id, period) || onFileThrough;
    const issued = target ? statementFor(account.id, { period, through: target, extraPayments: livePayments }) : null;
    const problems = [];
    if (!["pdf", "csv", "xls", "xlsx"].includes(ext)) problems.push("This file type can't be read. Upload the statement as PDF, CSV or Excel.");
    if (file.size > 20 * 1024 * 1024) problems.push("The file is over 20 MB.");
    if (!reconcilable(account)) problems.push(`${account.name} has no GL account mapped, so there is nothing to reconcile this statement against.`);
    else if (!issued?.loaded) problems.push(`No transactions for ${account.name} could be read from this file.`);
    if (/invalid|corrupt/i.test(file.name)) problems.push(`The account number on the statement doesn't match ${account.name} ${account.number}.`);

    let result = null;
    if (!problems.length) {
      const books = bookRecordsFor(account.id, { from: issued.from, to: addDays(issued.through, 21), extraPayments: livePayments });
      result = reconcile({ statement: issued, books });
    }
    const onFileIds = new Set((run?.statement?.loaded ? run.statement.lines : []).map((l) => l.id));
    const fresh = result ? result.exceptions.filter((e) => !onFileIds.has(e.lineId)) : [];
    const where = { confirm: 0, tomatch: 0, journals: 0 };
    let dups = 0;
    for (const e of fresh) {
      const t = tabOf(resolutions[e.id] ? { ...e, resolution: resolutions[e.id] } : e);
      if (where[t] != null) where[t]++;
      if (e.detector === "DUPLICATE_PAYMENT") dups++;
    }
    const warnings = [];
    const balanceOk = !!result?.balanceCheck?.ok;
    if (result?.balanceCheck && !balanceOk) warnings.push(result.balanceCheck.message);
    if (/attention|scan/i.test(file.name)) warnings.push("Some pages look scanned, so a few amounts were read with low confidence. Spot-check them against the file.");
    const kind = problems.length ? "block" : warnings.length ? "attention" : "verified";
    setUpload({ phase: "reading", step: 0, file: { name: file.name, size: file.size }, kind, problems, warnings, balanceOk, issued, target, added: fresh.length, where, dups, accountId: account.id });
  }

  useEffect(() => {
    if (upload?.phase !== "reading") return undefined;
    const stopAt = upload.kind === "block" ? 2 : STEPS.length;
    if (upload.step >= stopAt) { setUpload((u) => u && { ...u, phase: "result" }); return undefined; }
    const t = setTimeout(() => setUpload((u) => u && { ...u, step: u.step + 1 }), STEP_MS);
    return () => clearTimeout(t);
  }, [upload?.phase, upload?.step, upload?.kind]);

  function confirmImport() {
    const u = upload;
    markUploaded(u.accountId, { at: TODAY_ISO, period, through: u.target, file: u.file.name, added: u.added });
    setUpload(null);
    setSelectedAccount(u.accountId);
    showToast(u.kind === "attention" ? "Statement imported with a flag" : "Statement imported",
      `${plural(u.added, "line")} added to ${bankAccountById(u.accountId)?.name}.${u.kind === "attention" ? " The Finance Manager has been asked to review it." : ""}`);
  }

  // ── Render helpers ─────────────────────────────────────────────────────────

  const removedRows = allByTab.removed;
  const removedTotal = removedRows.reduce((s, e) => s + e.amount, 0);
  const loaded = !!run?.statement?.loaded && reconcilable(account);
  const dis = (ok) => (ok ? {} : { disabled: true, title: WHY_NOT });

  function renderConfirm() {
    const rows = byTab.confirm;
    if (!rows.length) return <Empty title="Nothing to confirm" body="Every suggested line on this account has been reconciled." />;
    const allOn = rows.every((e) => selConfirm.has(e.id));
    return (
      <div className="br-card-tbl">
        <div className="br-split-cap">
          <div />
          <div>Bank Statement Lines</div>
          <div />
          <div className="klay"><Ic n="sparkle" />Suggested Cash Journals</div>
        </div>
        <div className="br-split-th">
          <div className="br-split-chk">
            <input type="checkbox" className="md-check" checked={allOn} aria-label="Select all lines"
              onChange={() => setSelConfirm(allOn ? new Set() : new Set(rows.map((e) => e.id)))} />
          </div>
          <div className="br-split-side"><span>Date</span><span>Description</span><span className="br-num">Amount (IDR)</span></div>
          <div className="br-eq-h" />
          <div className="br-split-side klay"><span>Date</span><span>Transaction</span><span className="br-num">Amount (IDR)</span></div>
        </div>
        {rows.map((ex) => {
          const s = ex.suggestion;
          const r = recordById[s?.recordId];
          const on = selConfirm.has(ex.id);
          return (
            <div className={`br-split-row${on ? " on" : ""}`} key={ex.id}>
              <div className="br-split-tr">
                <div className="br-split-chk">
                  <input type="checkbox" className="md-check" checked={on} aria-label={`Select ${ex.description}`} onChange={() => toggleIn(setSelConfirm)(ex.id)} />
                </div>
                <div className="br-split-side">
                  <span>{fmtDay(ex.date)}</span>
                  <span className="br-desc" title={ex.explanation}>{ex.description}</span>
                  <Amt n={ex.amount} />
                </div>
                <div className="br-eq"><span>=</span></div>
                <div className="br-split-side klay">
                  <span>{fmtDay(r?.date || ex.date)}</span>
                  <span className="br-desc" title={ex.explanation}>
                    {txnType(r)}
                    <span className="br-sub">{refLine(s?.ref, s?.billId)}{r?.original != null ? " · Part paid" : ""}</span>
                  </span>
                  <Amt n={r?.amount ?? ex.amount} />
                </div>
              </div>
              <div className="br-split-acts">
                <button type="button" className="md-btn primary" {...dis(canMatch)} onClick={() => onAction("reconcile", ex)}>Reconcile</button>
                <button type="button" className="md-btn outline" {...dis(canMatch)} onClick={() => onAction("manual-match", ex)}>Match Manually</button>
                <button type="button" className="br-later-link" {...dis(canMatch)} onClick={() => onAction("later", ex)}>Mark for later</button>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  function renderMatch() {
    const rows = byTab.tomatch;
    const allOn = rows.length > 0 && rows.every((e) => selLines.has(e.id));
    const tm = filters.tomatch || NO_FILTER;
    return (
      <div className="br-match">
        <div className="br-pane">
          <div className="br-pane-head">
            <span className="br-pane-title">Bank Statement Lines</span>
            <span className="br-pane-count">{allByTab.tomatch.length} to match</span>
          </div>
          <div className="br-pane-tools">
            <Search value={tm.search} onChange={(v) => setTabFilter("tomatch", { search: v })} placeholder="Search date, description, account, or amount" />
            <div className="br-seg" role="group" aria-label="Direction">
              {DIRS.map(([k, l]) => (
                <button type="button" key={k} className={tm.dir === k ? "on" : ""} aria-pressed={tm.dir === k} onClick={() => setTabFilter("tomatch", { dir: k })}>{l}</button>
              ))}
            </div>
          </div>
          <div className="br-mrow th">
            <span>
              <input type="checkbox" className="md-check" checked={allOn} disabled={!rows.length} aria-label="Select all bank lines"
                onChange={() => setSelLines(allOn ? new Set() : new Set(rows.map((e) => e.id)))} />
            </span>
            <span>Date</span><span>Description</span><span className="br-num">Amount (IDR)</span>
          </div>
          <div className="br-mbody">
            {!rows.length && <div className="br-mempty">{allByTab.tomatch.length ? "No line matches the search." : "Nothing to match. Every line has a suggestion or is decided."}</div>}
            {rows.map((ex) => {
              const on = selLines.has(ex.id);
              const dup = ex.detector === "DUPLICATE_PAYMENT";
              return (
                <div key={ex.id} className={`br-mrow${on ? " on" : ""}`} onClick={() => toggleLine(ex.id)}>
                  <span>
                    <input type="checkbox" className="md-check" checked={on} aria-label={`Select ${ex.description}`}
                      onClick={(e) => e.stopPropagation()} onChange={() => toggleLine(ex.id)} />
                  </span>
                  <span>{fmtDay(ex.date)}</span>
                  <span className="br-desc wrap" title={ex.explanation}>
                    {ex.description}
                    <span className="br-mflags">
                      {dup && <span className="br-dup">Possible duplicate</span>}
                      {ex.reopened && <span className="br-tag">Journal reversed</span>}
                      {ex.manual && ex.suggestion && <button type="button" className="br-restore" onClick={stop(() => onAction("restore", ex))}>Restore suggestion</button>}
                      {canMatch && (
                        <button type="button" className={`br-remove${dup ? "" : " quiet"}`} onClick={stop(() => setRemoveFor(ex))}>
                          <Ic n="x" className="md-ic md-ic-sm" />Remove Line
                        </button>
                      )}
                    </span>
                  </span>
                  <Amt n={ex.amount} className="br-num" />
                </div>
              );
            })}
            {removedRows.length > 0 && (
              <div className="br-removed">
                <button type="button" className="br-removed-toggle" onClick={() => setShowRemoved((v) => !v)} aria-expanded={showRemoved}>
                  <Ic n="chevron" className={`md-ic md-ic-sm${showRemoved ? "" : " rot"}`} />
                  {plural(removedRows.length, "removed line")} — kept in the audit trail
                </button>
                {showRemoved && removedRows.map((ex) => (
                  <div key={ex.id} className="br-mrow removed">
                    <span />
                    <span>{fmtDay(ex.date)}</span>
                    <span className="br-desc wrap">
                      {ex.description}
                      <span className="br-sub sans">Removed by {ex.resolution.by} · {fmtDay(ex.resolution.at)} · {ex.resolution.reason}{ex.resolution.reasonNote ? ` — ${ex.resolution.reasonNote}` : ""}</span>
                      {canMatch && <button type="button" className="br-restore" onClick={() => onRestoreRemoved(ex)}>Restore line</button>}
                    </span>
                    <Amt n={ex.amount} className="br-num" />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="br-match-gap" aria-hidden />

        <div className="br-pane">
          <div className="br-pane-head">
            <span className="br-pane-title">Cash Journals</span>
            <span className="br-pane-count">{matchCandidates.length} not matched</span>
            <button type="button" className="md-btn primary" disabled={!quickLine || !canQuickDraft}
              title={!canQuickDraft ? "Needs the Reconcile bank or Quick draft from bank permission" : !quickLine ? "Select one bank line to create the journal it's missing" : undefined}
              onClick={() => setQuickFor(quickLine)}>
              <Ic n="plus" />Create Journal
            </button>
          </div>
          <div className="br-pane-tools">
            <Search value={klaySearch} onChange={setKlaySearch} placeholder="Search date, journal ID, vendor, customer, references, or amount" />
          </div>
          <div className="br-mrow th">
            <span /><span>Date</span><span>Transaction</span><span className="br-num">Amount (IDR)</span>
          </div>
          <div className="br-mbody">
            {!klayShown.length && <div className="br-mempty">{matchCandidates.length ? "No cash journal matches the search." : "No unmatched cash journals on this account."}</div>}
            {klayShown.map((r) => {
              const on = selRecords.has(r.id) && !r.pendingReview;
              const idle = matchBal.idle.includes(r);
              return (
                <div key={r.id} className={`br-mrow${on ? " on" : ""}${r.pendingReview ? " pending" : ""}`}
                  onClick={r.pendingReview ? undefined : () => toggleRecord(r.id)}
                  title={r.pendingReview ? "Pending review — it can be matched once it's approved on Journal Entry." : undefined}>
                  <span>
                    <input type="checkbox" className="md-check" checked={on} disabled={r.pendingReview} aria-label={`Select ${r.ref}`}
                      onClick={(e) => e.stopPropagation()} onChange={() => toggleRecord(r.id)} />
                  </span>
                  <span>{fmtDay(r.date)}</span>
                  <span className="br-desc wrap">
                    {txnType(r)}
                    {r.pendingReview && <span className="br-tag">Pending Review</span>}
                    {r.original != null && <span className="br-tag info">Part matched</span>}
                    {idle && <span className="br-tag">Not reached</span>}
                    <span className="br-sub">{refLine(r.ref, r.billId)}{r.counterparty ? ` · ${r.counterparty}` : ""}</span>
                  </span>
                  <Amt n={r.amount} className="br-num" />
                </div>
              );
            })}
            {spokenFor > 0 && (
              <div className="br-pane-note">{plural(spokenFor, "cash journal")} {spokenFor === 1 ? "is" : "are"} suggested for lines in To Reconcile and not listed here. Use Match Manually there to free {spokenFor === 1 ? "it" : "them"}.</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  function renderJournals() {
    const rows = byTab.journals;
    if (!rows.length) return <Empty title="Nothing to submit" body="Bank charges and interest on this statement show here with the journal Klay drafted." />;
    return (
      <div className="br-card-tbl">
        <div className="br-th br-cols-sub">
          <span>Date</span><span>Description</span><span>Debit</span><span>Credit</span><span className="br-num">Amount (IDR)</span><span />
        </div>
        {JOURNAL_GROUPS.map((g) => {
          const items = rows.filter(g.test);
          if (!items.length) return null;
          const closed = !!closedGroups[g.k];
          return (
            <Fragment key={g.k}>
              <div className={`br-group${closed ? " closed" : ""}`} role="button" tabIndex={0} aria-expanded={!closed}
                onClick={() => setClosedGroups((p) => ({ ...p, [g.k]: !closed }))}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setClosedGroups((p) => ({ ...p, [g.k]: !closed })); } }}>
                <Ic n="chevron" />{g.lbl}<span className="md-tab-count">{items.length}</span>
              </div>
              {!closed && items.map((ex) => {
                const { draft, edited } = draftOf(ex);
                return (
                  <div className="br-tr br-cols-sub" key={ex.id}>
                    <span>{fmtDay(ex.date)}</span>
                    <span className="br-desc wrap">
                      {ex.description}
                      {edited && <span className="br-tag info">Edited</span>}
                      {ex.reopened && <span className="br-tag">Reversed — submit again</span>}
                    </span>
                    <AcctCell lines={draft.lines.filter((l) => l.debit > 0)} />
                    <AcctCell lines={draft.lines.filter((l) => l.credit > 0)} />
                    <Amt n={ex.amount} className="br-num" />
                    <span className="br-acts">
                      <button type="button" className="md-btn outline sm" {...dis(canPost)} onClick={() => onAction("edit-journal", ex)}>Edit</button>
                      <button type="button" className="md-btn primary sm" {...dis(canPost)} onClick={() => onAction("post-journal", ex)}>Submit for Review</button>
                    </span>
                  </div>
                );
              })}
            </Fragment>
          );
        })}
      </div>
    );
  }

  function renderLater() {
    const rows = byTab.later;
    if (!rows.length) return <Empty title="Nothing marked for later" body="Lines you park show here with who parked them. They still hold the account open." />;
    return (
      <div className="br-card-tbl">
        <div className="br-th br-cols-later">
          <span>Date</span><span>Description</span><span>Marked By</span><span className="br-num">Amount (IDR)</span><span />
        </div>
        {rows.map((ex) => (
          <div className="br-tr br-cols-later" key={ex.id}>
            <span>{fmtDay(ex.date)}</span>
            <span className="br-desc wrap">{ex.description}</span>
            <span>{ex.resolution.by}<span className="br-sub sans">{[ex.resolution.role, fmtDay(ex.resolution.at)].filter(Boolean).join(" · ")}</span></span>
            <Amt n={ex.amount} className="br-num" />
            <span className="br-acts"><button type="button" className="md-btn outline sm" {...dis(canMatch)} onClick={() => onAction("move-back", ex)}>Move Back</button></span>
          </div>
        ))}
      </div>
    );
  }

  const UNDOABLE = new Set(["reconcile", "manual-match"]);
  function renderReconciled() {
    const rows = byTab.reconciled;
    if (!rows.length) return <Empty title="None yet" body="Reconciled lines show here with how, who, when and the journal number." />;
    return (
      <div className="br-card-tbl">
        <div className="br-th br-cols-recon">
          <span>Date</span><span>Description</span><span>Cash Journal Matched</span><span>Reconciled By</span><span className="br-num">Amount (IDR)</span><span />
        </div>
        {rows.map((ex) => {
          const r = ex.resolution;
          const how = r.action === "manual-match" ? (r.difference ? "Matched manually · difference booked" : "Matched manually") : "Suggested match";
          return (
            <div className="br-tr br-cols-recon" key={ex.id}>
              <span>{fmtDay(ex.date)}</span>
              <span className="br-desc wrap" title={r.note}>{ex.description}</span>
              <span className="br-desc wrap"><span className="mono">{(r.journals || []).join(", ") || "—"}</span><span className="br-sub sans">{how}</span></span>
              <span>{r.by}<span className="br-sub sans">{fmtDay(r.at)}</span></span>
              <Amt n={ex.amount} className="br-num" />
              <span className="br-acts">
                {UNDOABLE.has(r.action) && !r.jeNumber && (
                  <button type="button" className="md-btn ghost sm" {...dis(canMatch)} onClick={() => onAction("undo", ex)}>Undo</button>
                )}
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  function renderPosted() {
    const rows = byTab.posted;
    if (!rows.length) return <Empty title="None yet" body="Bank charge and interest lines you submit show here with the JE number and Debit/Credit." />;
    return (
      <div className="br-card-tbl">
        <div className="br-th br-cols-subd">
          <span>Date</span><span>Description</span><span>Debit</span><span>Credit</span><span className="br-num">Amount (IDR)</span>
        </div>
        {rows.map((ex) => {
          const je = postedOf(ex);
          const live = jeEntries.find((j) => j.je_number === ex.resolution?.jeNumber);
          const status = live?.status || "posted";
          const pill = status === "pending" ? ["warning", "Pending Review"] : status === "posted" ? ["success", "Posted"] : ["neutral", status[0].toUpperCase() + status.slice(1)];
          return (
            <div className="br-tr br-cols-subd" key={ex.id}>
              <span>{fmtDay(ex.date)}</span>
              <span className="br-desc wrap" title={ex.resolution?.note}>
                {ex.description}
                <span className="br-sub">{ex.resolution?.jeNumber || "—"} <span className={`md-pill sm ${pill[0]}`}>{pill[1]}</span></span>
              </span>
              <AcctCell lines={(je.lines || []).filter((l) => l.debit > 0)} />
              <AcctCell lines={(je.lines || []).filter((l) => l.credit > 0)} />
              <Amt n={ex.amount} className="br-num" />
            </div>
          );
        })}
      </div>
    );
  }

  function renderContent() {
    if (!account || !reconcilable(account)) {
      return <Empty title="No GL account mapped" body={`${account?.name || "This account"} has no GL account, so there is nothing to reconcile a statement against. Map one in Settings → Bank accounts.`} />;
    }
    if (!loaded) {
      return (
        <Empty title="No statement yet" body={`Upload ${account.name}'s statement for ${periodLabel(period)} to start reconciling it.`}>
          <button type="button" className="md-btn primary" disabled={!!upload} onClick={() => fileRef.current?.click()}><Ic n="upload" />Upload Statement</button>
        </Empty>
      );
    }
    switch (activeTab) {
      case "confirm": return renderConfirm();
      case "tomatch": return renderMatch();
      case "journals": return renderJournals();
      case "later": return renderLater();
      case "reconciled": return renderReconciled();
      default: return renderPosted();
    }
  }

  // ── Bars ───────────────────────────────────────────────────────────────────

  function renderMatchBar() {
    if (activeTab !== "tomatch" || matchLines.length + matchRecords.length === 0) return null;
    const left = matchBal.left;
    const zero = matchRecords.length > 0 && left === 0;
    const gap = matchBal.gap;
    const moreOnBank = Math.abs(matchBankTotal) > Math.abs(matchBal.total);
    const needsAccount = gap && (!matchBal.short || matchMode === "book");
    const clearBtn = <button type="button" className="br-bar-clear" onClick={clearMatch}><Ic n="x" className="md-ic md-ic-sm" />Clear</button>;
    const acts = (
      <div className="br-bar-acts">
        {clearBtn}
        <button type="button" className="md-footer-btn" disabled={!matchLines.length || !canMatch} onClick={onMatchLater}>Mark For Later</button>
        <button type="button" className="md-footer-btn solid" disabled={!matchBal.balanced || !matchLines.length || !canMatch}
          title={!canMatch ? WHY_NOT : undefined} onClick={onMatchReconcile}>
          <Ic n="check" className="md-ic md-ic-sm" />{matchBal.booking ? "Save & Reconcile" : "Reconcile"}
        </button>
      </div>
    );
    let line2 = null;
    if (gap) {
      if (matchBal.idle.length) {
        line2 = <span className="br-bar-note warn">Untick {matchBal.idle.map((r) => r.ref).join(", ")} — the bank amount never reaches {matchBal.idle.length === 1 ? "it" : "them"}.</span>;
      } else if (matchBal.leaving) {
        line2 = <span className="br-bar-note ok">{fmt2(left)} stays open on {matchBal.openOn?.ref || "the last journal"} until the rest arrives. Nothing is booked.</span>;
      } else if (diffPreview) {
        const dr = diffPreview.lines.find((l) => l.debit > 0);
        const cr = diffPreview.lines.find((l) => l.credit > 0);
        line2 = (
          <span className="br-bar-je">
            <Ic n="journal" />
            Debit: <b>{dr.account_code}</b> • {dr.account_name || acctName(dr.account_code)} <b>{fmt2(dr.debit)}</b>
            <span aria-hidden>/</span>
            Credit: <b>{cr.account_code}</b> • {cr.account_name || acctName(cr.account_code)} <b>{fmt2(cr.credit)}</b>
          </span>
        );
      } else {
        line2 = <span className="br-bar-note">Choose the account to book the difference to. The journal entry will be sent for review.</span>;
      }
    }
    return (
      <div className="br-bar">
        <div className="br-bar-row">
          <div className="br-bar-fig"><small>Bank Statement</small><b>{signed2(matchBankTotal)}<em>{plural(matchLines.length, "line")}</em></b></div>
          <div className="br-bar-fig"><small>Cash Journals</small><b>{signed2(matchBal.total)}<em>{matchRecords.length} selected</em></b></div>
          <div className="br-bar-fig">
            <small>Difference</small>
            {zero
              ? <b>{fmt2(0)} <span className="br-bar-pill">Balanced</span></b>
              : <b className="warn">{fmt2(left)}<em>{!matchRecords.length ? "select cash journals to match" : moreOnBank ? "more on the bank than in Klay" : "more in Klay than on the bank"}</em></b>}
          </div>
          {gap ? (
            <div className="br-bar-diff">
              {matchBal.short && (
                <div className="br-bar-mode" role="group" aria-label="Shortfall">
                  <button type="button" className={matchMode === "open" ? "on" : ""} onClick={() => setMatchMode("open")}>Leave open</button>
                  <button type="button" className={matchMode === "book" ? "on" : ""} onClick={() => setMatchMode("book")}>Book difference</button>
                </div>
              )}
              {needsAccount && (reconDifferenceAccounts.length ? (
                <div className="br-bar-diff-col">
                  <label className="br-bar-diff">
                    <span>Book difference to:</span>
                    <select className="md-select" value={diffAcct} onChange={(e) => setDiffAcct(e.target.value)}>
                      <option value="">Choose an account…</option>
                      {reconDifferenceAccounts.map((code) => <option key={code} value={code}>{code} · {acctName(code)}</option>)}
                    </select>
                  </label>
                  {diffAcct && <span className="br-bar-note">The journal entry will be sent for review.</span>}
                </div>
              ) : <span className="br-bar-note warn">Add a difference account in Settings → Reconciliation to book it.</span>)}
            </div>
          ) : acts}
        </div>
        {gap && (
          <div className="br-bar-row">
            {line2}
            {acts}
          </div>
        )}
      </div>
    );
  }

  function renderConfirmBar() {
    if (activeTab !== "confirm" || !selConfirm.size) return null;
    const items = byTab.confirm.filter((e) => selConfirm.has(e.id));
    if (!items.length) return null;
    return (
      <div className="br-bar">
        <div className="br-bar-row">
          <div className="br-bar-fig"><small>Selected</small><b>{plural(items.length, "line")}<em>{signed2(items.reduce((s, e) => s + e.amount, 0))}</em></b></div>
          <div className="br-bar-acts">
            <button type="button" className="br-bar-clear" onClick={() => setSelConfirm(new Set())}><Ic n="x" className="md-ic md-ic-sm" />Clear</button>
            <button type="button" className="md-footer-btn" {...dis(canMatch)} onClick={() => onConfirmBatch("later")}>Mark For Later</button>
            <button type="button" className="md-footer-btn solid" {...dis(canMatch)} onClick={() => onConfirmBatch("reconcile")}>
              <Ic n="check" className="md-ic md-ic-sm" />Reconcile {items.length}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const showSearch = loaded && activeTab !== "tomatch";

  return (
    <div className="br-page">
      <div className="br-scroll">
        <div className="br-head">
          <div>
            <h1 className="md-title">Bank Reconciliation</h1>
            <p className="md-sub">Match your books against bank statements. Track discrepancies, unmatched entries, and reconciliation status.</p>
          </div>
          <button type="button" className="md-btn primary lg" disabled={!!upload}
            title={upload ? "Wait for the current upload to finish" : `Upload a statement for ${account?.name || "the selected account"}`}
            onClick={() => fileRef.current?.click()}>
            <Ic n="upload" />Upload Statement
          </button>
          <input ref={fileRef} type="file" hidden accept=".pdf,.csv,.xls,.xlsx"
            onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) startUpload(file); }} />
        </div>

        {upload?.phase === "reading" && <UploadProgress u={upload} />}

        <div className="br-cards">
          {visibleCards.map((r) => (
            <AccountCard key={r.accountId} run={r} bal={balanceById[r.accountId]} selected={r.accountId === selectedAccount} onSelect={setSelectedAccount} />
          ))}
          {moreCount > 0 && (
            <button type="button" className="br-card-more" onClick={() => setDrawerOpen(true)}>
              <span className="br-card-more-n">+{moreCount}</span>
              <span className="br-card-more-l">more accounts</span>
              <span className="br-card-more-cta">View all <Ic n="arrow" className="md-ic md-ic-sm" /></span>
            </button>
          )}
        </div>

        {removedRows.length > 0 && (
          <div className="br-banner" role="alert">
            <Ic n="alert" />
            <div className="br-banner-body">
              {plural(removedRows.length, "statement line")} removed ({signed2(removedTotal)}). The lines no longer add up to the statement&rsquo;s ending balance,
              so {account?.name} can&rsquo;t be marked reconciled until {removedRows.length === 1 ? "it's" : "they're"} restored or a corrected statement is uploaded.
            </div>
          </div>
        )}
        {loaded && run.balanceCheck && !run.balanceCheck.ok && (
          <div className="br-banner" role="alert"><Ic n="alert" /><div className="br-banner-body">{run.balanceCheck.message}</div></div>
        )}

        <div className="br-tabs" role="tablist">
          {TABS.map((t, i) => (
            <Fragment key={t.k}>
              {t.done && !TABS[i - 1]?.done && <span className="br-tab-sep" aria-hidden />}
              <button type="button" role="tab" aria-selected={activeTab === t.k} className={`md-tab${activeTab === t.k ? " active" : ""}`} onClick={() => setTab(t.k)}>
                {t.lbl}<span className="md-tab-count">{tabCount[t.k]}</span>
              </button>
            </Fragment>
          ))}
        </div>

        <div className="br-body">
          {showSearch && (
            <div className="br-toolbar">
              <Search value={f.search} onChange={(v) => setTabFilter(activeTab, { search: v })} placeholder={SEARCH_PH} />
            </div>
          )}
          {renderContent()}
        </div>
      </div>

      {renderMatchBar()}
      {renderConfirmBar()}

      {drawerOpen && (
        <>
          <div className="br-drawer-backdrop" onClick={() => setDrawerOpen(false)} />
          <aside className="br-drawer" role="dialog" aria-label="All bank accounts">
            <div className="br-drawer-head">
              <div style={{ flex: 1 }}>
                <h2>All bank accounts</h2>
                <p>{accountsDone} of {inScope.length} reconciled for {periodLabel(period)}</p>
              </div>
              <button type="button" className="md-x" onClick={() => setDrawerOpen(false)} aria-label="Close"><Ic n="x" /></button>
            </div>
            <div className="br-drawer-body">
              {ordered.map((r) => (
                <AccountCard key={r.accountId} run={r} bal={balanceById[r.accountId]} selected={r.accountId === selectedAccount}
                  onSelect={(id) => { setSelectedAccount(id); setDrawerOpen(false); }} />
              ))}
            </div>
          </aside>
        </>
      )}

      {upload?.phase === "result" && <UploadResult u={upload} onConfirm={confirmImport} onClose={() => setUpload(null)} />}
      {removeFor && <RemoveLineModal line={removeFor} onRemove={onRemove} onClose={() => setRemoveFor(null)} />}
      {journalFor && (
        <ReconJournalModal exception={journalFor} draft={draftOf(journalFor).draft} canPost={canPost}
          onSave={onJournalSave} onPost={onJournalPost} onClose={() => setJournalFor(null)} />
      )}
      {quickFor && (
        <QuickDraftModal line={quickFor} account={account} vendors={vendors} customers={customers} bills={bills} invoices={invoices}
          paymentHistoryOf={(id) => allPayments[id]?.history || []} canPost={canQuickDraft}
          onPost={onQuickPost} onClose={() => setQuickFor(null)} />
      )}
      {toast && <Toast key={toast.id} t={toast} onClose={() => setToast(null)} />}
    </div>
  );
}
