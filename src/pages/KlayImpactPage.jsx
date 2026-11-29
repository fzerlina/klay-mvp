// Reports → Klay Impact.
//
// Time saved and money guarded over a period, so a client sees from day 1 what
// Klay does for them (Michael Andreas, 16 Nov 2026).
//
// A Snapshot report (Report Builder, 29 Nov 2026): it follows the same
// convention as the Director's Summary instead of its own layout —
//   · the standard report header: ← Reports, title, status line, and a toolbar
//     where the reader picks the period (no comparison — removed 29 Nov, user)
//   · titled sections of MetricCards on a grid (no dates in the section
//     titles — the period button already says them, 29 Nov, user)
//   · every card opens a read-only drill-down panel (SummaryDrill) with a
//     breadcrumb, a total that is the number clicked, and a link to the page
//     the records live on; no Excel export, print gets the print header.
// Clicking a month on a card's chart opens the drawer for just that month;
// chips at the top of the drawer switch between the whole period and each
// month. Clicking a part of the Documents flagged bar opens that part.
//
// The minutes per task are set by Klay (backend config) and shown read-only —
// on the Time saved breakdown and on every activity in its panel — so the
// estimate is never hidden (Michael, 16 Nov). How the numbers are counted and
// valued lives in lib/klayImpact.js; nothing here counts on its own.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { COMPANY } from "../data/seed/company";
import { useAccountingSettings } from "../state/AccountingSettingsContext";
import SummaryDrill from "../components/SummaryDrill";
import MetricCard, { TrendBars, SegmentBar } from "../components/MetricCard";
import { PeriodPopover } from "../components/ReportControls";
import { CAL, PrintHead, forPeriod } from "../components/StatementKit";
import { periodPresets, rangeLabel, dayLabel, todayIso, trailingMonths } from "../lib/reportPeriods";
import {
  OUTCOMES, NOT_COUNTED, KLAY_START, CHECK_BY_KEY,
  summarizeImpact, isGuarded, outcomeLabel, fmtDuration, fmtHours, fmtRpShort,
} from "../lib/klayImpact";
import "./modules.css";
import "./invoices-ledger.css";
import "./trial-balance.css";
import "./profit-loss.css";
import "./statements.css";

const TOP_N = 3;          // breakdown rows on a card before "Other"
const LIST_CAP = 100;     // records listed in a panel before "open the page"
const num = (v) => (v || 0).toLocaleString("id-ID");
const plural = (k, one, many = one.endsWith("y") ? `${one.slice(0, -1)}ies` : `${one}s`) => `${num(k)} ${k === 1 ? one : many}`;
const hrs = (min) => `≈ ${fmtHours(min)}`;
const docName = (e) => [e.docNo, e.party].filter(Boolean).join(" · ");

// What happened to a flagged document, in the words the panel uses. Guarded
// = it counts; the rest were reviewed and let through, or are still open.
const FLAG_STATES = [
  { key: "guarded", label: "Stopped or fixed", color: "#2E7D44", hint: "The flag stopped the document or got the mistake fixed — counted as guarded." },
  { key: "acknowledged", label: "Marked correct", color: "#B2B2B2", hint: OUTCOMES.acknowledged.hint },
  { key: "cleared", label: "Cleared", color: "#C8D8FA", hint: "Resolved in a way that wasn't a catch — e.g. the vendor was approved, or the invoice number was mis-keyed." },
  { key: "overridden", label: "Overridden", color: "#C99A2E", hint: OUTCOMES.overridden.hint },
  { key: "open", label: "Still open", color: "#A8620C", hint: OUTCOMES.open.hint },
];
const flagState = (e) => (isGuarded(e) ? "guarded" : e.outcome === "resolved" || e.outcome === "stopped" ? "cleared" : e.outcome);
// Discounts offered aren't flags — they stay out of the flag counts.
const isFlag = (e) => CHECK_BY_KEY[e.check].codes.length > 0;

// One row per document (several flags on one bill count once, the way the
// total does): a guarded event first, then the largest value.
const beats = (e, b) => (isGuarded(e) !== isGuarded(b) ? isGuarded(e) : e.value > b.value);
function byDocument(events) {
  const best = new Map();
  events.forEach((e) => { const b = best.get(e.docId); if (!b || beats(e, b)) best.set(e.docId, e); });
  return [...best.values()];
}

// Everything the cards and the drawer show for one date range.
function impactFor(from, to) {
  const s = summarizeImpact({ from, to });
  const flagDocs = byDocument(s.moneyRows.flatMap((r) => r.events).filter(isFlag));
  const flagCounts = Object.fromEntries(FLAG_STATES.map((f) => [f.key, 0]));
  flagDocs.forEach((e) => { flagCounts[flagState(e)] += 1; });
  return { ...s, flagDocs, flagCounts };
}

// Top rows of a breakdown, then the rest as one "Other" line, so the rows
// add up to the card's number.
function topParts(rows, fmt, [one, many]) {
  const ranked = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const top = ranked.slice(0, TOP_N);
  const rest = ranked.slice(TOP_N);
  const out = top.map((r, i) => ({ op: i ? "+" : "", label: r.label, value: fmt(r.value) }));
  if (rest.length) out.push({ op: "+", label: `Other ${plural(rest.length, one, many)}`, value: fmt(rest.reduce((t, r) => t + r.value, 0)) });
  return out;
}

export default function KlayImpactPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { fiscalYearStart } = useAccountingSettings();
  const today = todayIso();

  // ── Period (the reader's only choice) ───────────────────────────────────
  // The shared report presets plus Since inception (go-live). Kept in the URL
  // so the Home strip can open "?period=ytd".
  const presets = useMemo(() => [
    ...periodPresets({ fiscalYearStart }),
    { key: "inception", label: "Since inception", from: KLAY_START, to: today },
  ], [fiscalYearStart, today]);
  const period = useMemo(() => {
    const key = params.get("period");
    if (key === "custom" && params.get("from") && params.get("to")) return { key, from: params.get("from"), to: params.get("to"), label: "Custom" };
    const p = presets.find((x) => x.key === key) || presets.find((x) => x.key === "ytd");
    return { key: p.key, from: p.from, to: p.to, label: p.label };
  }, [params, presets]);
  const setPeriod = (c) => {
    const next = new URLSearchParams(params);
    next.set("period", c.key);
    if (c.key === "custom") { next.set("from", c.from); next.set("to", c.to); } else { next.delete("from"); next.delete("to"); }
    setParams(next, { replace: true });
  };
  const { from, to } = period;
  const asOf = to > today ? today : to;
  const range = rangeLabel(from, asOf);
  const [periodOpen, setPeriodOpen] = useState(false);

  // ── Numbers, all from lib/klayImpact ────────────────────────────────────
  const s = useMemo(() => impactFor(from, asOf), [from, asOf]);
  // Guarded documents with no flag catch (only a discount captured) — so
  // Money guarded's count = Documents flagged's "stopped or fixed" + these.
  const discountDocs = s.guardedDocs - s.flagCounts.guarded;

  // Up to 12 months ending with the period, from go-live to today; the
  // months inside the period are the highlighted ones. Each month is also a
  // window the drawer can be filtered to, clipped to the period and today.
  const trend = useMemo(() => trailingMonths(to, 12)
    .filter((mo) => mo.to >= KLAY_START && mo.from <= today)
    .map((mo) => {
      const win = { key: mo.key, label: mo.label, short: mo.short, from: mo.from < KLAY_START ? KLAY_START : mo.from, to: mo.to > today ? today : mo.to };
      const m = summarizeImpact(win);
      return { ...win, current: mo.to >= from && mo.from <= to, minutes: m.totalMinutes, guarded: m.guardedValue, tasks: m.taskCount };
    }), [from, to, today]);
  const series = (field) => trend.map((m) => ({ key: m.key, short: m.short, label: m.label, current: m.current, value: m[field] }));
  const monthWin = (key) => {
    const m = trend.find((x) => x.key === key);
    // A month inside the period is clipped to it, so the months add up to it.
    return m && (m.current ? { ...m, from: m.from < from ? from : m.from, to: m.to > asOf ? asOf : m.to } : m);
  };

  // ── Drill-down (side panel, read only) ──────────────────────────────────
  // A stack of views, like the Director's Summary: the card clicked first,
  // then each level down. A view's `win` is the month it is filtered to
  // (none = the whole period); the levels below it keep the same month.
  // Changing the period closes it.
  const [drill, setDrill] = useState(null);
  useEffect(() => { setDrill(null); }, [from, to]);
  const openDrill = (view) => setDrill([view]);
  const pushDrill = useCallback((view) => setDrill((d) => [...d, { ...view, win: d[d.length - 1].win }]), []);
  const backDrill = useCallback(() => setDrill((d) => (d && d.length > 1 ? d.slice(0, -1) : null)), []);
  const closeDrill = useCallback(() => setDrill(null), []);
  // The month chips swap the top view's month in place.
  const chipDrill = (key) => setDrill((d) => [...d.slice(0, -1), { ...d[d.length - 1], win: key ? monthWin(key) : null }]);
  const isOn = (t) => drill && drill[0].t === t;
  const pickedFor = (t) => (isOn(t) && drill.length === 1 ? drill[0].win?.key || drill[0].key : undefined);

  const cache = useMemo(() => new Map(), [from, asOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const dataFor = (win) => {
    if (!win) return s;
    if (!cache.has(win.key)) cache.set(win.key, impactFor(win.from, win.to));
    return cache.get(win.key);
  };
  const capRows = (rows, source) => (rows.length > LIST_CAP
    ? [...rows.slice(0, LIST_CAP), { key: "more", label: `${num(rows.length - LIST_CAP)} more`, meta: `Newest ${LIST_CAP} shown — the rest are on ${source.label}`, values: [null] }]
    : rows);
  // Whole period, then each month in it (and the picked month, if it lies
  // outside the period).
  const chipsFor = (v) => {
    const months = trend.filter((m) => m.current || m.key === v.win?.key);
    if (months.length < 2) return undefined;
    return [{ key: null, label: range, on: !v.win }, ...months.map((m) => ({ key: m.key, label: m.label, on: v.win?.key === m.key }))];
  };

  const resolve = (v) => {
    const D = dataFor(v.win);
    const when = v.win ? v.win.label : range;
    const tag = v.win ? ` · ${v.win.short}` : "";
    if (v.t === "time") {
      const rows = D.timeRows.filter((r) => r.count > 0).sort((a, b) => b.totalMinutes - a.totalMinutes);
      return {
        crumb: `Time saved${tag}`, title: `Time saved · ${when}`, sub: "Count × minutes each. Minutes each are Klay's estimate of doing the task by hand, set by Klay.",
        chips: chipsFor(v),
        blocks: [{ cols: ["Time saved"], rows: rows.map((r) => ({
          key: r.key, label: r.label, meta: `${plural(r.count, r.unit)} × ≈ ${r.minutes} min each · ${r.module}`,
          values: [fmtDuration(r.totalMinutes)], open: { t: "activity", key: r.key },
        })) }],
        foot: { label: `Time saved · ${plural(D.taskCount, "task")}`, amount: fmtDuration(D.totalMinutes) },
      };
    }
    if (v.t === "tasks") {
      const rows = D.timeRows.filter((r) => r.count > 0).sort((a, b) => b.count - a.count);
      return {
        crumb: `Tasks${tag}`, title: `Tasks Klay did · ${when}`, sub: "Counted once your team accepted them — a draft that never posted isn't counted.",
        chips: chipsFor(v),
        blocks: [{ cols: ["Count"], rows: rows.map((r) => ({ key: r.key, label: r.label, meta: `${r.module} · ${r.counts}`, values: [num(r.count)], open: { t: "activity", key: r.key } })) }],
        foot: { label: "Tasks", amount: num(D.taskCount) },
      };
    }
    if (v.t === "activity") {
      const r = D.timeRows.find((x) => x.key === v.key);
      const rows = r.events.map((e) => ({
        key: e.id, label: docName(e), meta: [dayLabel(e.date), e.detail].filter(Boolean).join(" · "),
        values: [e.qty > 1 ? `${num(e.qty)} × ${r.minutes} min` : `${r.minutes} min`],
      }));
      return {
        crumb: r.label, title: r.label, sub: `${when} · ${r.counts}`,
        blocks: [
          { facts: [{ k: "Count", v: plural(r.count, r.unit) }, { k: "Minutes each", v: `≈ ${r.minutes} min · Klay estimate` }, { k: "Module", v: r.module }] },
          { head: "Newest first", cols: ["Saved"], rows: capRows(rows, r.source) },
        ],
        foot: { label: "Time saved", amount: fmtDuration(r.totalMinutes) },
        report: { label: r.source.label, to: r.source.to },
      };
    }
    if (v.t === "money") {
      const rows = D.moneyRows.filter((r) => r.events.length).sort((a, b) => b.guarded - a.guarded);
      const overlap = rows.reduce((t, r) => t + r.guarded, 0) - D.guardedValue;
      const out = rows.map((r) => ({
        key: r.key, label: r.label, meta: `${plural(r.stoppedDocs, "document")} guarded of ${num(r.flaggedDocs)} ${r.flaggedLabel ? r.flaggedLabel.toLowerCase() : "flagged"} · valued at ${r.basis.toLowerCase()}`,
        values: [r.guarded || null], open: { t: "check", key: r.key },
      }));
      if (overlap > 0.5) out.push({ key: "overlap", label: "Less: caught by more than one check", meta: "A document counts once, at its largest value", values: [-overlap] });
      return {
        crumb: `Money guarded${tag}`, title: `Money guarded · ${when}`, sub: "Guarded: the flag stopped a bill, invoice or payment, or got a mistake fixed. Marked correct or overridden flags aren't counted.",
        chips: chipsFor(v),
        blocks: [{ cols: ["Guarded"], rows: out }],
        foot: { label: `Money guarded · ${plural(D.guardedDocs, "document")}`, amount: D.guardedValue },
      };
    }
    if (v.t === "check") {
      const r = D.moneyRows.find((x) => x.key === v.key);
      const docs = byDocument(r.events).sort((a, b) => b.date.localeCompare(a.date));
      const row = (e) => ({ key: e.id, label: docName(e), meta: `${dayLabel(e.date)} · ${e.flagLabel} · ${outcomeLabel(e)}`, values: [isGuarded(e) ? e.value : null] });
      const guarded = docs.filter(isGuarded), rest = docs.filter((e) => !isGuarded(e));
      const codes = [...new Set(r.codes.map((c) => c.label))];
      return {
        crumb: r.label, title: r.label, sub: `${when} · ${r.desc}`,
        blocks: [
          { facts: [
            { k: "Valued at", v: r.basis },
            { k: "Guarded when", v: (r.guardNote || r.guards.map((g) => (g === "resolved" ? r.resolvedLabel : OUTCOMES[g].label)).join(" or ")).replace(/^Guarded when /, "") },
            { k: codes.length ? "Flags" : "Read from", v: codes.length ? codes.join("; ") : "Each paid bill's discount due date" },
          ] },
          { head: `Guarded · ${guarded.length}`, cols: ["Amount"], rows: capRows(guarded.map(row), r.source) },
          rest.length ? { head: `${r.flaggedLabel || "Flagged"}, not counted · ${rest.length}`, cols: [""], rows: capRows(rest.map(row), r.source) } : null,
        ].filter(Boolean),
        foot: { label: "Money guarded", amount: r.guarded },
        report: { label: r.source.label, to: r.source.to },
      };
    }
    if (v.t === "flags") {
      return {
        crumb: `Flagged${tag}`, title: `Documents flagged · ${when}`, sub: "Bills, invoices and payments Klay flagged, by what happened next. Each document once.",
        chips: chipsFor(v),
        blocks: [{ cols: ["Documents"], rows: FLAG_STATES.filter((f) => D.flagCounts[f.key]).map((f) => ({ key: f.key, label: f.label, meta: f.hint, values: [num(D.flagCounts[f.key])], open: { t: "state", key: f.key } })) }],
        foot: { label: "Documents flagged", amount: num(D.flagDocs.length) },
      };
    }
    if (v.t === "state") {
      const f = FLAG_STATES.find((x) => x.key === v.key);
      const docs = D.flagDocs.filter((e) => flagState(e) === v.key).sort((a, b) => b.date.localeCompare(a.date));
      return {
        crumb: `${f.label}${tag}`, title: `${f.label} · ${when}`, sub: f.hint,
        chips: chipsFor(v),
        blocks: [{ head: "Newest first", cols: ["Documents"], rows: capRows(docs.map((e) => ({
          key: e.id, label: docName(e), meta: `${dayLabel(e.date)} · ${CHECK_BY_KEY[e.check].label} · ${e.flagLabel}`, values: ["1"], open: { t: "check", key: e.check },
        })), { label: "Bills" }) }],
        foot: { label: f.label, amount: num(docs.length) },
      };
    }
    return { crumb: "", title: "", blocks: [] };
  };
  // Chips only on the level they filter — the first one.
  const specs = drill ? drill.map((v, i) => { const sp = resolve(v); return i === drill.length - 1 ? sp : { ...sp, chips: undefined }; }) : null;

  // ── Cards ───────────────────────────────────────────────────────────────
  const Tile = ({ view, ...props }) => (
    <MetricCard {...props} on={isOn(view.t)} onClick={() => openDrill(view)} aria-haspopup="dialog" />
  );
  // A month on a chart opens the card's drawer for that month.
  const pickMonth = (t) => (p) => openDrill({ t, win: monthWin(p.key) });
  const flagParts = FLAG_STATES.map((f) => ({ key: f.key, label: f.label, value: s.flagCounts[f.key], color: f.color }));

  return (
    <div className={`lg-page tb-report pl-page ds-page${drill ? " txp-is-open" : ""}`}>
      <div className="lg-scroll-container">
        <PrintHead title="Klay Impact" lines={[COMPANY.legalName, forPeriod(from, asOf, "en")]} />
        <div className="lg-head">
          <div className="lg-head-top">
            <div style={{ flex: 1, minWidth: 0 }}>
              <button type="button" className="cfr-back no-print" onClick={() => navigate("/reports")}>← Reports</button>
              <h1 className="lg-title">Klay Impact</h1>
            </div>
          </div>
          <div className="tb-status no-print">
            <span>Counts only work your team accepted and flags that stopped or fixed something. Minutes each are Klay&apos;s estimate.</span>
            <span className="tb-status-sep">·</span>
            <span>Klay live since {dayLabel(KLAY_START)}</span>
          </div>
          <div className="lg-filter-row no-print tb-filter-row pl-toolbar" style={{ border: "none", padding: "10px 0 14px" }}>
            <div className="tb-toolbar-left">
              <div className="lg-meta-btn-wrap">
                <button className="lg-meta-btn tb-period-btn" onClick={() => setPeriodOpen((o) => !o)}>{CAL}<span className="meta-lbl">Period</span><span className="meta-val">{range}</span>{period.key !== "custom" && <span className="meta-lbl">· {period.label}</span>}</button>
                {periodOpen && <PeriodPopover presets={presets} period={period} onPick={(c) => { setPeriod(c); setPeriodOpen(false); }} onClose={() => setPeriodOpen(false)} />}
              </div>
            </div>
          </div>
        </div>

        <div className="ds-wrap">
          <div className="ds-sec-lbl">Impact</div>
          <div className="ds-tiles two">
            <Tile hero label="Time saved" value={hrs(s.totalMinutes)} view={{ t: "time" }}
              breakdown={topParts(s.timeRows.map((r) => ({ label: `${r.label} · ${r.minutes} min each`, value: r.totalMinutes })), fmtDuration, ["activity", "activities"])}
              chart={<TrendBars points={series("minutes")} format={hrs} onPick={pickMonth("time")} picked={pickedFor("time")} />}>
              <span>{plural(s.taskCount, "task")}</span>
            </Tile>
            <Tile hero label="Money guarded" value={fmtRpShort(s.guardedValue)} view={{ t: "money" }}
              breakdown={topParts(s.moneyRows.map((r) => ({ label: r.label, value: r.guarded })), fmtRpShort, ["check", "checks"])}
              chart={<TrendBars points={series("guarded")} format={fmtRpShort} onPick={pickMonth("money")} picked={pickedFor("money")} />}>
              <span>{plural(s.guardedDocs, "document")}{discountDocs > 0 ? `: ${num(s.flagCounts.guarded)} caught by a flag, ${num(discountDocs)} discounts captured` : ""}</span>
            </Tile>
          </div>

          <div className="ds-sec-lbl">Behind the numbers</div>
          <div className="ds-tiles two">
            <Tile label="Tasks Klay did" value={num(s.taskCount)} view={{ t: "tasks" }}
              chart={<TrendBars points={series("tasks")} format={num} onPick={pickMonth("tasks")} picked={pickedFor("tasks")} />} />
            <Tile label="Documents flagged" value={num(s.flagDocs.length)} view={{ t: "flags" }}
              chart={<SegmentBar parts={flagParts} format={num} onPick={(p) => openDrill({ t: "state", key: p.key })} picked={pickedFor("state")} />}>
              <span><b>{num(s.flagCounts.guarded)}</b> stopped or fixed</span>
              <span>· {num(s.flagCounts.acknowledged + s.flagCounts.cleared + s.flagCounts.overridden)} let through</span>
              {s.flagCounts.open > 0 && <span>· {num(s.flagCounts.open)} open</span>}
            </Tile>
          </div>

          <p className="pl-foot" style={{ marginTop: 4 }}>
            Click a box to see what makes it up, down to the bill, invoice or bank line, without leaving this page; click a month on a chart to see just that month.
            Minutes each are set by Klay from the time the same task takes by hand, and apply to every period; ask your Klay contact to adjust them for your team.
            A duplicate is valued at the full document, a suspicious-vendor catch at the bill, a tax mistake at the tax difference only.
            Not counted: {NOT_COUNTED}.
          </p>
        </div>
      </div>
      {drill && (
        <SummaryDrill
          spec={specs[specs.length - 1]}
          crumbs={specs.map((x) => x.crumb)}
          onOpen={pushDrill} onBack={backDrill} onClose={closeDrill}
          onJump={(i) => setDrill((d) => d.slice(0, i + 1))}
          onChip={chipDrill}
        />
      )}
    </div>
  );
}
