import { useMemo, useState } from "react";
import { useNavigate, NavLink, useSearchParams } from "react-router-dom";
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
import { computeHomeInsights } from "../lib/homeInsights";
import { formatRupiah, formatDateEn } from "../lib/format";
import { TODAY } from "../lib/clock";
import { periodPresets } from "../lib/reportPeriods";
import { summarizeImpact, fmtHours, fmtRpShort } from "../lib/klayImpact";
import { daysSince } from "../lib/clock";
import {
  AP_CLOSE_PERIOD_LABEL,
  AP_CLOSE_TARGET_DATE,
  AP_CLOSE_TARGET_LABEL,
  computeGates,
  computeReconciliation,
  computeBankRecon,
} from "../data/seed/apClose";
import "./home.css";
import "./cc-close.css";
import "./klay-impact.css";
import "./insights.css";
import "./modules.css";

const SEV_META = {
  blocking: { label: "Blocking", tone: "danger" },
  action:   { label: "Needs action", tone: "action" },
  advisory: { label: "Advisory", tone: "advisory" },
};

function primaryRoleLabel(roleKeys = []) {
  const names = roleKeys.map((k) => ROLES.find((r) => r.key === k)?.name || k);
  if (names.length === 0) return "No role";
  if (names.length === 1) return names[0];
  return `${names[0]} +${names.length - 1}`;
}

function SparkleIcon({ size = 12 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M7 1.5l1.3 3.2L11.5 6l-3.2 1L7 10l-1.3-3L2.5 6l3.2-1.3L7 1.5z" />
      <path d="M11.5 9.5l.5 1.2 1.2.5-1.2.5-.5 1.2-.5-1.2-1.2-.5 1.2-.5.5-1.2z" />
    </svg>
  );
}

function TaskCard({ task, onOpen }) {
  return (
    <button type="button" className="hm-task" data-sev={task.severity} onClick={onOpen}>
      <span className="hm-task-rail" aria-hidden />
      <span className="hm-task-count">{task.count}</span>
      <span className="hm-task-body">
        <span className="hm-task-lbl-row">
          <span className="hm-task-lbl">{task.label}</span>
          {task.tag && <span className="hm-task-tag" data-tone={task.tag.tone}>{task.tag.text}</span>}
        </span>
        <span className="hm-task-sub">{task.sub}</span>
      </span>
      <span className="hm-task-tail">
        {task.amount ? <span className="hm-task-amt">{formatRupiah(task.amount)}</span> : null}
        <span className="hm-task-cta">{task.cta} →</span>
      </span>
    </button>
  );
}

function InsightCard({ insight, onOpen }) {
  return (
    <button type="button" className="ins-card" data-tone={insight.tone} onClick={onOpen}>
      <span className="ins-rail" aria-hidden />
      <span className="ins-head">
        <span className="ins-headline">{insight.headline}</span>
        <span className="ins-label">{insight.label}</span>
      </span>
      <span className="ins-detail">{insight.detail}</span>
      <span className="ins-cta">{insight.cta} →</span>
    </button>
  );
}

// ── Company close — the entity view (Slack with Michael, 11 Dec 2026) ──────
// How far the company is from closing the period: everyone sees it whatever
// their role, which is why it sits above the role-scoped Your Tasks lens.
// MVP shows the count of tasks left per category only: no drill-down. Later a
// category opens the Close Management module.
function closeCategories(reconOverlay) {
  const gates = computeGates().map((g) => ({
    id: g.id, label: g.label, left: g.openCount, blocking: g.blockerCount,
  }));
  const recon = computeReconciliation();
  const subOff = [recon.a, recon.b].filter((x) => !x.withinThreshold).length;
  const bank = computeBankRecon(reconOverlay);
  return [
    ...gates,
    // Off-threshold subledger checks hold the close, as on the Close board.
    { id: "subledger", label: "Subledger vs GL", left: subOff, blocking: subOff },
    { id: "bank", label: "Bank reconciliation", left: bank.unrec, blocking: 0, unit: "account" },
  ];
}

function CloseProgressCard({ reconOverlay }) {
  const cats = useMemo(() => closeCategories(reconOverlay), [reconOverlay]);
  const left = cats.reduce((a, c) => a + c.left, 0);
  const blocking = cats.reduce((a, c) => a + c.blocking, 0);
  const clear = cats.filter((c) => c.left === 0).length;
  const pct = Math.round((clear / cats.length) * 100);
  const days = -daysSince(AP_CLOSE_TARGET_DATE);
  const daysText = days > 0 ? `${days} day${days === 1 ? "" : "s"} left`
    : days === 0 ? "Due today" : `${Math.abs(days)} day${days === -1 ? "" : "s"} over target`;
  const status = left === 0
    ? { tone: "ok", text: "Ready to close" }
    : blocking > 0 ? { tone: "danger", text: "Blocked" } : { tone: "warn", text: "In progress" };

  return (
    <section className="ccc" aria-label={`Company close, ${AP_CLOSE_PERIOD_LABEL}`}>
      <header className="ccc-head">
        <div className="ccc-id">
          <span className="ccc-eyebrow">Company close</span>
          <span className="ccc-period">{AP_CLOSE_PERIOD_LABEL}</span>
          <span className="ccc-status" data-tone={status.tone}><span className="ccc-dot" aria-hidden />{status.text}</span>
        </div>
        <div className="ccc-meta">
          <span>Target <strong>{AP_CLOSE_TARGET_LABEL}</strong></span>
          <span className="ccc-sep" aria-hidden>·</span>
          <span data-over={days < 0 || undefined}>{daysText}</span>
        </div>
      </header>

      <div className="ccc-progress">
        <div className="ccc-bar" role="progressbar" aria-valuemin={0} aria-valuemax={cats.length} aria-valuenow={clear}
          aria-label={`${clear} of ${cats.length} close categories clear`}>
          {cats.map((c) => (
            <span key={c.id} className="ccc-seg" data-state={c.left === 0 ? "clear" : c.blocking > 0 ? "blocking" : "open"} />
          ))}
        </div>
        <div className="ccc-summary">
          <span><strong>{clear} of {cats.length}</strong> categories clear ({pct}%)</span>
          <span className="ccc-sep" aria-hidden>·</span>
          <span><strong>{left}</strong> task{left === 1 ? "" : "s"} left</span>
          {blocking > 0 && (<><span className="ccc-sep" aria-hidden>·</span><span className="ccc-blocking"><strong>{blocking}</strong> blocking</span></>)}
        </div>
      </div>

      <ul className="ccc-cats">
        {cats.map((c) => (
          <li key={c.id} className="ccc-cat" data-state={c.left === 0 ? "clear" : c.blocking > 0 ? "blocking" : "open"}>
            <span className="ccc-cat-num">{c.left === 0 ? "✓" : c.left}</span>
            <span className="ccc-cat-body">
              <span className="ccc-cat-lbl">{c.label}</span>
              <span className="ccc-cat-sub">
                {c.left === 0 ? "Clear" : c.blocking > 0 ? `${c.blocking} blocking`
                  : c.unit ? `${c.left} ${c.unit}${c.left === 1 ? "" : "s"} to reconcile` : `${c.left} left`}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ── Your Tasks panel — work to do, role-scoped (from homeTasks.js) ──────────
function TasksPanel({ hub, navigate }) {
  const { bySeverity, groups } = hub;
  return (
    <>
      {/* Severity strip — quantifies the workload by urgency. */}
      <div className="hm-sev-strip">
        {["blocking", "action", "advisory"].map((k) => (
          <div key={k} className="hm-sev-cell" data-tone={SEV_META[k].tone} data-empty={bySeverity[k] === 0}>
            <span className="hm-sev-dot" aria-hidden />
            <span className="hm-sev-num">{bySeverity[k]}</span>
            <span className="hm-sev-lbl">{SEV_META[k].label}</span>
          </div>
        ))}
      </div>

      <div className="hm-body">
        {groups.length === 0 ? (
          <div className="hm-empty">
            <div className="hm-empty-ico" aria-hidden>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 6L9 17l-5-5" />
              </svg>
            </div>
            <div className="hm-empty-title">All clear</div>
            <div className="hm-empty-sub">No open tasks for your role. New work across Bills, Invoices, the ledger, and close will surface here automatically.</div>
          </div>
        ) : (
          groups.map((g) => {
            const gItems = g.tasks.reduce((a, t) => a + t.count, 0);
            return (
              <section key={g.key} className="hm-group">
                <header className="hm-group-head">
                  <span className="hm-group-title">{g.label}</span>
                  <span className="hm-group-count">{gItems}</span>
                  <NavLink to={g.to} className="hm-group-open">Open {g.label} →</NavLink>
                </header>
                <div className="hm-tasklist">
                  {g.tasks.map((t) => (
                    <TaskCard key={t.id} task={t} onOpen={() => navigate(t.to)} />
                  ))}
                </div>
              </section>
            );
          })
        )}
      </div>
    </>
  );
}

// ── Insights panel — what the data shows, links back to the ledger ──────────
function InsightsPanel({ hub, navigate }) {
  const { groups } = hub;
  return (
    <div className="hm-body">
      {groups.length === 0 ? (
        <div className="hm-empty">
          <div className="hm-empty-ico" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" />
            </svg>
          </div>
          <div className="hm-empty-title">Nothing to surface yet</div>
          <div className="hm-empty-sub">Analytics for the modules you can access will appear here as their data grows.</div>
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.key} className="hm-group">
            <header className="hm-group-head">
              <span className="hm-group-title">{g.label}</span>
              <span className="hm-group-count">{g.insights.length}</span>
              <NavLink to={g.to} className="hm-group-open">Open {g.label} →</NavLink>
            </header>
            <div className="ins-grid">
              {g.insights.map((i) => (
                <InsightCard key={i.id} insight={i} onOpen={() => navigate(i.to)} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

// Command Center — the single work-hub landing (MoM 2026-07-10). Merges the two
// capability-scoped registries into one page with a tab per lens:
//   • Your Tasks (homeTasks.js)  — the work to DO, ranked by severity.
//   • Insights   (homeInsights.js) — what the data SHOWS, links into the ledger.
// Distinct from the /close "Close Command Center", which is the period-close board.
export default function CommandCenterPage() {
  const navigate = useNavigate();
  const { user, hasCapability, can } = useCurrentUser();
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
  const insightHub = useMemo(
    () => computeHomeInsights({ agingLines, invoices, can }),
    [agingLines, invoices, can],
  );
  // Klay Impact, year to date — the day-1 proof of value (Michael, 16 Nov 2026).
  // The report offers YTD and since inception only (18 Nov), so the strip uses YTD.
  const impact = useMemo(() => {
    const p = periodPresets().find((x) => x.key === "ytd");
    return summarizeImpact(p);
  }, []);

  // Tab lens — defaults to Your Tasks. The retired /insights route redirects
  // here with ?tab=insights so its deep-links land on the right lens. We leave
  // the param in the URL (shareable, and survives the dev StrictMode remount).
  const [params] = useSearchParams();
  const [tab, setTab] = useState(params.get("tab") === "insights" ? "insights" : "tasks");

  const firstName = (user.name || "").trim().split(/\s+/)[0] || "there";
  const roleLabel = primaryRoleLabel(user.roleKeys);
  const { taskCount, groupCount, bySeverity } = taskHub;
  const insightCount = insightHub.count;
  const s = (n) => (n === 1 ? "" : "s");

  const lede = tab === "tasks"
    ? (taskCount > 0
        ? <>You have <strong>{taskCount}</strong> open task{s(taskCount)} across <strong>{groupCount}</strong> area{s(groupCount)}.{bySeverity.blocking > 0 ? " Start with anything marked blocking." : ""}</>
        : <>You're all caught up — nothing needs your attention right now.</>)
    : (insightCount > 0
        ? <>What the data shows right now — <strong>{insightCount}</strong> insight{s(insightCount)} across <strong>{insightHub.groupCount}</strong> area{s(insightHub.groupCount)}. Each links back into the ledger.</>
        : <>No insights surfaced for your role right now. As Bills, Invoices, and the ledger fill up, patterns appear here.</>);

  return (
    <div className="lg-page">
      <div className="lg-scroll-container">
        {/* ── Editorial header ─────────────────────────────────────────── */}
        <div className="lg-head hm-head">
          <div className="hm-head-top">
            <div className="hm-head-id">
              <div className="hm-eyebrow"><SparkleIcon /> {roleLabel} · {formatDateEn(TODAY.toISOString().slice(0, 10))}</div>
              <h1 className="lg-title">Welcome back, {firstName}</h1>
              <p className="hm-lede">{lede}</p>
            </div>
            <div className="hm-head-tally" aria-hidden={(tab === "tasks" ? taskCount : insightCount) === 0}>
              <span className="hm-tally-num">{tab === "tasks" ? taskCount : insightCount}</span>
              <span className="hm-tally-lbl">{tab === "tasks" ? `open task${s(taskCount)}` : `insight${s(insightCount)}`}</span>
            </div>
          </div>

          {can("reports") && (
            <button type="button" className="ki-home" onClick={() => navigate("/reports/klay-impact?period=ytd")}>
              <span className="ki-home-lbl">Klay this year</span>
              <span className="ki-home-stat"><strong>≈ {fmtHours(impact.totalMinutes)}</strong> saved</span>
              <span className="ki-home-sep">·</span>
              <span className="ki-home-stat"><strong>{fmtRpShort(impact.guardedValue)}</strong> guarded</span>
              <span className="ki-home-go">See impact →</span>
            </button>
          )}

          {/* Entity view — the company's close, the same for everyone. */}
          <CloseProgressCard reconOverlay={reconOverlay} />

          {/* Lens tabs — Your Tasks (work to do) vs Insights (what the data shows). */}
          <div className="cc-tabs" role="tablist">
            <button role="tab" aria-selected={tab === "tasks"} className={`cc-tab${tab === "tasks" ? " active" : ""}`} onClick={() => setTab("tasks")}>
              Your Tasks
              <span className="cc-tab-count">{taskCount}</span>
            </button>
            <button role="tab" aria-selected={tab === "insights"} className={`cc-tab${tab === "insights" ? " active" : ""}`} onClick={() => setTab("insights")}>
              Insights
              <span className="cc-tab-count">{insightCount}</span>
            </button>
          </div>
        </div>

        {tab === "tasks"
          ? <TasksPanel hub={taskHub} navigate={navigate} />
          : <InsightsPanel hub={insightHub} navigate={navigate} />}
      </div>
    </div>
  );
}
