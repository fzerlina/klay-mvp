import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useBankRecon } from "../state/BankReconContext";
import { useBills } from "../state/BillsContext";
import { useInvoices } from "../state/InvoicesContext";
import { useJournalEntries } from "../state/JournalEntriesContext";
import { usePayments } from "../state/PaymentsContext";
import { useClosePeriod } from "../state/ClosePeriodContext";
import { ROLES } from "../data/seed/roles";
import { buildAgingLines } from "../lib/apAging";
import { computeHomeTasks } from "../lib/homeTasks";
import { formatRupiahShort, formatDateEn } from "../lib/format";
import { TODAY } from "../lib/clock";
import {
  AP_CLOSE_PERIOD_LABEL,
  AP_CLOSE_RECORDS,
  GATE_ACTION,
  GATE_BY_ID,
} from "../data/seed/apClose";
import "./home.css";
import "./command-center.css";
import "./modules.css";

// Command Center — the landing page: Your tasks only (22 Dec 2026).
//   • My queue — everything the role can act on (homeTasks.js), ranked.
//   • Assigned to me — close items with the person's name on them.
// Company close (the entity view agreed with Michael on 11 Dec) is off the
// page for now; it lived here as CompanyClose up to commit c1cd7df. Layout
// from the benchmark in docs/research/command-center.

function primaryRoleLabel(roleKeys = []) {
  const names = roleKeys.map((k) => ROLES.find((r) => r.key === k)?.name || k);
  if (names.length === 0) return "No role";
  if (names.length === 1) return names[0];
  return `${names[0]} +${names.length - 1}`;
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
      {/* One toolbar: whose tasks on the left, urgency filter on the right.
          The page is only tasks, so the section title is for screen readers. */}
      <h2 id="cct-title" className="cc-vh">Your tasks</h2>
      <div className="cc-toolbar">
        <div className="cc-tabs" role="tablist" aria-label="Whose tasks">
          <button type="button" role="tab" aria-selected={view === "queue"} className="cc-tab" onClick={() => pick("queue")}
            title="Everything your role can act on, most urgent first">
            My queue <span className="cc-tab-count">{hub.tasks.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={view === "mine"} className="cc-tab" onClick={() => pick("mine")}
            title={`${AP_CLOSE_PERIOD_LABEL} close items with your name on them`}>
            Assigned to me <span className="cc-tab-count">{mine.length}</span>
          </button>
        </div>
        {view === "queue" && hub.tasks.length > 0 && (
          <Chips value={sev} onChange={(k) => { setSev(k); setShowAll(false); }} options={chipOptions} />
        )}
      </div>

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
            <span className="cc-head-meta">
              {primaryRoleLabel(user.roleKeys)}
              <span className="cc-sep" aria-hidden>·</span>
              As of {formatDateEn(TODAY)}
            </span>
          </header>

          <YourTasks hub={taskHub} mine={mine} navigate={navigate} />
        </div>
      </div>
    </div>
  );
}
