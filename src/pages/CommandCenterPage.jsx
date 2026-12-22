import { useMemo, useState } from "react";
import { useNavigate, NavLink } from "react-router-dom";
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
import "./cc-close.css";
import "./modules.css";

// Command Center — the landing page. One dashboard, no tabs:
//   • Company close — the entity view, the same for everyone (Slack with
//     Michael, 11 Dec 2026).
//   • Your tasks — My queue (everything the role can act on, from homeTasks.js)
//     and Assigned to me (close items with the person's name on them).
// Rebuilt 22 Dec 2026 from the benchmark in docs/research/command-center:
// one close answer up top, one ranked task list, every count with its unit.

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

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

// ── Company close ─────────────────────────────────────────────────────────
// Six checks: the four close-board gates, Subledger vs GL and Bank
// reconciliation. Each says what is left in its own unit, and who holds it.
function closeChecks({ reconOverlay, userId }) {
  const owners = (rows) => {
    const seen = new Map();
    for (const r of rows) if (r.assignee?.id && !seen.has(r.assignee.id)) seen.set(r.assignee.id, r.assignee);
    return [...seen.values()].map((a) => ({ ...a, you: a.id === userId }));
  };
  // Gates count only their own close records, so they carry no "X of Y"
  // line: the period's posting ratio counts a different set of bills and
  // would contradict the "N left" next to it.
  const gates = computeGates().map((g) => {
    const open = g.rows.filter((r) => !r.done);
    return {
      id: g.id,
      label: g.label,
      left: g.openCount,
      blocking: g.blockerCount,
      detail: null,
      unit: g.id === "accr" ? "accrual" : "bill",
      owners: owners(open),
    };
  });
  const recon = computeReconciliation();
  const subChecks = [recon.a, recon.b];
  const subOff = subChecks.filter((x) => !x.withinThreshold).length;
  const bank = computeBankRecon(reconOverlay);
  return [
    ...gates,
    // Off-threshold subledger checks hold the close, as on the Close board.
    { id: "subledger", label: "Subledger vs GL", left: subOff, blocking: subOff, unit: "account",
      detail: `${subChecks.length - subOff} of ${subChecks.length} accounts tie to the GL`, owners: [] },
    { id: "bank", label: "Bank reconciliation", left: bank.unrec, blocking: 0, unit: "account",
      detail: `${bank.reconciled} of ${bank.total} accounts reconciled`, owners: [] },
  ];
}

const checkState = (c) => (c.left === 0 ? "clear" : c.blocking > 0 ? "blocking" : "open");
const STATE_RANK = { blocking: 0, open: 1, clear: 2 };

function checkSummary(c) {
  if (c.left === 0) return "Clear";
  const base = `${plural(c.left, c.unit)} left`;
  return c.blocking > 0 ? `${base} · ${c.blocking} blocking` : base;
}

function Owners({ owners }) {
  if (!owners.length) return <span className="ccc-owners ccc-owners-none" aria-hidden />;
  return (
    <span className="ccc-owners" aria-label={`Assigned to ${owners.map((o) => o.name).join(", ")}`}>
      {owners.slice(0, 3).map((o) => (
        <span key={o.id} className="ccc-avatar" data-you={o.you || undefined} title={o.you ? `${o.name} (you)` : o.name}>
          {o.initials}
        </span>
      ))}
    </span>
  );
}

function CompanyClose({ reconOverlay, userId }) {
  const checks = useMemo(
    () => closeChecks({ reconOverlay, userId })
      .map((c, i) => ({ ...c, state: checkState(c), i }))
      .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || a.i - b.i),
    [reconOverlay, userId],
  );
  const summary = useMemo(() => computeApCloseSummary(), []);
  const clear = checks.filter((c) => c.state === "clear").length;
  const blockingChecks = checks.filter((c) => c.blocking > 0);
  const blocking = blockingChecks.reduce((a, c) => a + c.blocking, 0);
  const days = closeDaysToTarget();
  const status = closeStatus({ ready: summary.ready, daysToTarget: days });
  const daysText = days > 0 ? `${plural(days, "day")} to go`
    : days === 0 ? "Due today" : `${plural(Math.abs(days), "day")} late`;

  return (
    <section className="cc-sec ccc" aria-labelledby="ccc-title">
      <header className="cc-sec-head">
        <h2 id="ccc-title" className="cc-sec-title">Company close</h2>
        <span className="cc-sec-period">{AP_CLOSE_PERIOD_LABEL}</span>
        <span className="hm-task-tag" data-tone={{ ready: "ok", late: "danger", progress: "warn" }[status.key]}>{status.text}</span>
        <NavLink to="/close" className="hm-group-open cc-sec-link">Open the close board →</NavLink>
      </header>

      <div className="ccc-grid">
        {/* The answer: how many checks are clear, what holds the close, when. */}
        <div className="ccc-lead">
          <p className="ccc-big">
            <strong>{clear}</strong> of {checks.length} checks clear
          </p>
          <div className="ccc-bar" role="img" aria-label={`${clear} of ${checks.length} close checks clear`}>
            {checks.map((c) => <span key={c.id} className="ccc-bar-seg" data-state={c.state} title={`${c.label}: ${checkSummary(c)}`} />)}
          </div>
          <dl className="ccc-dates">
            <div><dt>Target</dt><dd>{AP_CLOSE_TARGET_LABEL}</dd></div>
            <div><dt>Time left</dt><dd data-late={days < 0 || undefined}>{daysText}</dd></div>
          </dl>
          {blocking > 0 ? (
            <div className="ccc-callout" role="note">
              <span className="ccc-callout-title">{plural(blocking, "item")} block the close</span>
              <span className="ccc-callout-body">
                {blockingChecks.map((c) => `${c.blocking} in ${c.label}`).join(" · ")}
              </span>
            </div>
          ) : (
            <div className="ccc-callout" data-tone="ok" role="note">
              <span className="ccc-callout-title">Nothing blocks the close</span>
              <span className="ccc-callout-body">Open items left won't stop it.</span>
            </div>
          )}
        </div>

        {/* The breakdown: one row per check, blocking first. Rows don't link
            yet; drill-down into the close board is a later step (12 Dec). */}
        <ul className="ccc-list" aria-label="Close checks">
          {checks.map((c) => (
            <li key={c.id} className="ccc-row" data-state={c.state}>
              <span className="ccc-dot" aria-hidden />
              <span className="ccc-row-body">
                <span className="ccc-row-lbl">{c.label}</span>
                {c.detail && <span className="ccc-row-detail">{c.detail}</span>}
              </span>
              <span className="ccc-row-state">{checkSummary(c)}</span>
              <Owners owners={c.owners} />
            </li>
          ))}
        </ul>
      </div>
    </section>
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
      <header className="cc-sec-head">
        <h2 id="cct-title" className="cc-sec-title">Your tasks</h2>
        <div className="cc-tabs" role="tablist" aria-label="Whose tasks">
          <button type="button" role="tab" aria-selected={view === "queue"} className="cc-tab" onClick={() => pick("queue")}>
            My queue <span className="cc-tab-count">{hub.tasks.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={view === "mine"} className="cc-tab" onClick={() => pick("mine")}>
            Assigned to me <span className="cc-tab-count">{mine.length}</span>
          </button>
        </div>
      </header>

      <p className="cc-sec-note">
        {view === "queue"
          ? "Everything your role can act on, most urgent first. Each row opens the list in its module."
          : `Close items with your name on them for ${AP_CLOSE_PERIOD_LABEL}, blocking first.`}
      </p>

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
        </div>
      )}

      {list.length > TOP_N && (
        <button type="button" className="cc-more" onClick={() => setShowAll((v) => !v)}>
          {hidden > 0 ? `Show all ${list.length}` : "Show fewer"}
        </button>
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
              <span className="ccc-sep" aria-hidden>·</span>
              As of {formatDateEn(TODAY)}
            </span>
          </header>

          {/* Entity view — the company's close, the same for everyone. */}
          <CompanyClose reconOverlay={reconOverlay} userId={user.id} />
          {/* Individual view — this person's own work. */}
          <YourTasks hub={taskHub} mine={mine} navigate={navigate} />
        </div>
      </div>
    </div>
  );
}
