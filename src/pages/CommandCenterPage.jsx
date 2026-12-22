import { useMemo, useState } from "react";
import { useNavigate, NavLink } from "react-router-dom";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useBankRecon } from "../state/BankReconContext";
import { useBills } from "../state/BillsContext";
import { useInvoices } from "../state/InvoicesContext";
import { useJournalEntries } from "../state/JournalEntriesContext";
import { usePayments } from "../state/PaymentsContext";
import { useClosePeriod } from "../state/ClosePeriodContext";
import { buildAgingLines } from "../lib/apAging";
import { computeHomeTasks } from "../lib/homeTasks";
import { formatRupiahShort } from "../lib/format";
import { TODAY } from "../lib/clock";
import {
  AP_CLOSE_PERIOD_LABEL,
  AP_CLOSE_RECORDS,
  AP_CLOSE_TARGET_LABEL,
  GATE_ACTION,
  GATE_BY_ID,
  computeGates,
  computeApCloseSummary,
  computeReconciliation,
  computeBankRecon,
  closeStatus,
  closeDaysToTarget,
} from "../data/seed/apClose";
import "./home.css";
import "./command-center.css";
import "./modules.css";

// Command Center — the landing page (22 Dec 2026):
//   • Close progress — one card: status, target, a progress bar and a plain
//     list of what's left. The same for everyone.
//   • Your tasks — My queue (everything the role can act on, homeTasks.js)
//     and Assigned to me (close items with the person's name on them).
// Layout from the benchmark in docs/research/command-center.

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ── Close progress ────────────────────────────────────────────────────────
// Six checks, each said in plain words: what's left, or that it's done.
// Blocking checks first, done checks last.
function closeChecks(reconOverlay) {
  const byId = Object.fromEntries(computeGates().map((g) => [g.id, g]));
  const recon = computeReconciliation();
  const subOff = [recon.a, recon.b].filter((x) => !x.withinThreshold).length;
  const bank = computeBankRecon(reconOverlay);
  const g = (id) => ({ left: byId[id]?.openCount || 0, blocking: byId[id]?.blockerCount || 0 });
  return [
    { id: "bills", ...g("bills"), todo: (n) => `${plural(n, "bill")} to post`, done: "All bills posted" },
    { id: "exc", ...g("exc"), todo: (n) => `${plural(n, "exception")} to resolve`, done: "No open exceptions" },
    { id: "lock", ...g("lock"), todo: (n) => `${plural(n, "bill")} in a locked period`, done: "No bills in a locked period" },
    { id: "accr", ...g("accr"), todo: (n) => `${plural(n, "accrual")} to review`, done: "Accruals reviewed" },
    { id: "bank", left: bank.unrec, blocking: 0, todo: (n) => `${plural(n, "bank account")} to reconcile`, done: "Bank accounts reconciled" },
    { id: "sub", left: subOff, blocking: subOff, todo: (n) => `${plural(n, "subledger")} not tying to the GL`, done: "Subledger ties to the GL" },
  ];
}

function CloseProgress({ reconOverlay }) {
  const checks = useMemo(() => {
    const rank = (c) => (c.left === 0 ? 2 : c.blocking > 0 ? 0 : 1);
    return closeChecks(reconOverlay)
      .map((c, i) => ({ ...c, i }))
      .sort((a, b) => rank(a) - rank(b) || a.i - b.i);
  }, [reconOverlay]);
  const summary = useMemo(() => computeApCloseSummary(), []);
  const done = checks.filter((c) => c.left === 0).length;
  const days = closeDaysToTarget();
  const status = closeStatus({ ready: summary.ready, daysToTarget: days });
  const when = days > 0 ? `${plural(days, "day")} left` : days === 0 ? "due today" : `${plural(Math.abs(days), "day")} late`;
  const pct = Math.round((done / checks.length) * 100);

  return (
    <section className="cp" aria-labelledby="cp-title">
      <header className="cp-head">
        <h2 id="cp-title" className="cp-title">{AP_CLOSE_PERIOD_LABEL} close</h2>
        <span className="hm-task-tag" data-tone={{ ready: "ok", late: "danger", progress: "warn" }[status.key]}>{status.text}</span>
        <span className="cp-when">
          Target {AP_CLOSE_TARGET_LABEL} · <span data-late={days < 0 || undefined}>{when}</span>
        </span>
        <NavLink to="/close" className="cp-link">Open close →</NavLink>
      </header>

      <div className="cp-progress">
        <div className="cp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={checks.length} aria-valuenow={done}
          aria-label={`${done} of ${checks.length} checks done`}>
          <span className="cp-bar-fill" style={{ width: `${pct}%` }} />
        </div>
        <span className="cp-count"><strong>{done} of {checks.length}</strong> checks done</span>
      </div>

      <ul className="cp-list">
        {checks.map((c) => (
          <li key={c.id} className="cp-item" data-state={c.left === 0 ? "done" : c.blocking > 0 ? "blocking" : "open"}>
            <span className="cp-mark" aria-hidden>{c.left === 0 ? "✓" : ""}</span>
            <span className="cp-text">{c.left === 0 ? c.done : c.todo(c.left)}</span>
            {c.left > 0 && c.blocking > 0 && <span className="cp-flag">Blocks close</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}


function Chevron() {
  return (
    <svg className="cc-row-chev" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 3.5L10.5 8 6 12.5" />
    </svg>
  );
}

// ── Your tasks ────────────────────────────────────────────────────────────
const SEV = {
  blocking: { label: "Blocking", tone: "danger" },
  action: { label: "Needs action", tone: "warn" },
  advisory: { label: "Advisory", tone: "neutral" },
};
const TOP_N = 6;

function TaskRow({ count, unit, label, module, sub, amount, severity, onOpen }) {
  return (
    <button type="button" className="cc-row" data-sev={severity} data-nocount={count == null || undefined} onClick={onOpen}>
      <span className="cc-row-rail" aria-hidden />
      {count != null && (
        <span className="cc-row-count">
          <span className="cc-row-num">{count}</span>
          <span className="cc-row-unit">{unit}{count === 1 ? "" : "s"}</span>
        </span>
      )}
      <span className="cc-row-body">
        <span className="cc-row-lbl-line">
          <span className="cc-row-lbl">{label}</span>
          {severity === "blocking" && <span className="hm-task-tag" data-tone="danger">Blocking</span>}
        </span>
        <span className="cc-row-sub">
          <span className="cc-row-module">{module}</span>
          {sub && <><span className="cc-row-sep" aria-hidden>·</span>{sub}</>}
        </span>
      </span>
      <span className="cc-row-amt">{amount ? formatRupiahShort(amount) : ""}</span>
      <Chevron />
    </button>
  );
}

function Chips({ value, onChange, options }) {
  return (
    <div className="cc-chips" role="group" aria-label="Filter by urgency">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          className="cc-chip"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
        >
          {o.label}
          <span className="cc-chip-count">{o.count}</span>
        </button>
      ))}
    </div>
  );
}

function EmptyState({ title, sub }) {
  return (
    <div className="hm-empty cc-empty">
      <div className="hm-empty-ico" aria-hidden>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6L9 17l-5-5" />
        </svg>
      </div>
      <div className="hm-empty-title">{title}</div>
      <div className="hm-empty-sub">{sub}</div>
    </div>
  );
}

function YourTasks({ hub, mine, navigate }) {
  const [view, setView] = useState("queue");
  const [sev, setSev] = useState("all");
  const [showAll, setShowAll] = useState(false);

  const queue = sev === "all" ? hub.tasks : hub.tasks.filter((t) => t.severity === sev);
  const list = view === "queue" ? queue : mine;
  const shown = showAll ? list : list.slice(0, TOP_N);
  const hidden = list.length - shown.length;

  const chipOptions = [
    { key: "all", label: "All", count: hub.tasks.length },
    ...["blocking", "action", "advisory"]
      .filter((k) => hub.bySeverity[k] > 0)
      .map((k) => ({ key: k, label: SEV[k].label, count: hub.bySeverity[k] })),
  ];

  const pick = (v) => { setView(v); setShowAll(false); };

  return (
    <section className="cc-sec" aria-labelledby="cct-title">
      {/* The page is only tasks, so the section title is for screen readers. */}
      <h2 id="cct-title" className="cc-vh">Your tasks</h2>
      <div className="cc-tabs" role="tablist" aria-label="Whose tasks">
        <button type="button" role="tab" id="cct-tab-queue" aria-controls="cct-panel" aria-selected={view === "queue"} className="cc-tab" onClick={() => pick("queue")}
          title="Everything your role can act on, most urgent first">
          My queue <span className="cc-tab-count">{hub.tasks.length}</span>
        </button>
        <button type="button" role="tab" id="cct-tab-mine" aria-controls="cct-panel" aria-selected={view === "mine"} className="cc-tab" onClick={() => pick("mine")}
          title={`${AP_CLOSE_PERIOD_LABEL} close items with your name on them`}>
          Assigned to me <span className="cc-tab-count">{mine.length}</span>
        </button>
      </div>

      {/* Tab content: the urgency filter belongs to My queue, so it sits
          inside the panel, above the list. */}
      <div className="cc-panel" role="tabpanel" id="cct-panel" aria-labelledby={view === "queue" ? "cct-tab-queue" : "cct-tab-mine"}>
      {view === "queue" && hub.tasks.length > 0 && (
        <Chips value={sev} onChange={(k) => { setSev(k); setShowAll(false); }} options={chipOptions} />
      )}

      {list.length === 0 ? (
        view === "queue"
          ? <EmptyState title="All caught up" sub="Nothing waits on your role right now. New work from Bills, Invoices, Payments and the ledger shows up here." />
          : <EmptyState title="Nothing assigned to you" sub={`No ${AP_CLOSE_PERIOD_LABEL} close items have your name on them.`} />
      ) : (
        <div className="cc-list">
          {shown.map((t) => (view === "queue" ? (
            <TaskRow
              key={t.id}
              count={t.count}
              unit={t.unit || "item"}
              label={t.label}
              module={t.groupLabel}
              sub={t.sub}
              amount={t.amount}
              severity={t.severity}
              onOpen={() => navigate(t.to)}
            />
          ) : (
            <TaskRow
              key={t.id}
              label={`${GATE_ACTION[t.gate]?.label || "Open"} · ${t.vendor}`}
              module={GATE_BY_ID[t.gate]?.label || "Close"}
              sub={t.status_clause}
              amount={t.amount}
              severity={t.is_blocker ? "blocking" : "action"}
              onOpen={() => navigate(t.gate === "accr" ? "/close" : GATE_ACTION[t.gate].route(t))}
            />
          )))}
          {list.length > TOP_N && (
            <button type="button" className="cc-more" onClick={() => setShowAll((v) => !v)}>
              {hidden > 0 ? `Show ${hidden} more` : "Show fewer"}
            </button>
          )}
        </div>
      )}
      </div>
    </section>
  );
}

export default function CommandCenterPage() {
  const navigate = useNavigate();
  const { user, hasCapability } = useCurrentUser();
  const { bills } = useBills();
  const { invoices } = useInvoices();
  const { entries } = useJournalEntries();
  const { requestStatusOf, payments } = usePayments();
  const { closedThrough, autoAssignLateBills } = useClosePeriod();
  // Bank-rec decisions taken this session, so a written-off fee stops being a
  // task here the moment it stops being one on the reconciliation page.
  const reconOverlay = useBankRecon();

  const agingLines = useMemo(() => buildAgingLines(TODAY, bills), [bills]);

  const taskHub = useMemo(
    () => computeHomeTasks({
      bills, invoices, entries, agingLines,
      requestStatusOf, payments,
      closedThrough, autoAssignLateBills,
      hasCapability,
      reconOverlay,
    }),
    [bills, invoices, entries, agingLines, requestStatusOf, payments, closedThrough, autoAssignLateBills, hasCapability, reconOverlay],
  );

  // The same assignment the close board's "By assignee" counts.
  const mine = useMemo(
    () => AP_CLOSE_RECORDS
      .filter((r) => r.assignee?.id === user.id && !r.done)
      .sort((a, b) => Number(b.is_blocker) - Number(a.is_blocker) || (b.amount || 0) - (a.amount || 0)),
    [user.id],
  );

  const firstName = (user.name || "").trim().split(/\s+/)[0] || "there";

  return (
    <div className="lg-page">
      <div className="lg-scroll-container">
        <div className="hm-body cc-dash">
          <header className="cc-head">
            <h1 className="cc-head-title">Welcome back, {firstName}</h1>
          </header>

          <CloseProgress reconOverlay={reconOverlay} />
          <YourTasks hub={taskHub} mine={mine} navigate={navigate} />
        </div>
      </div>
    </div>
  );
}
