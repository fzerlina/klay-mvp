// Reports → Director's Summary (Ringkasan Direksi; the CEO calls it the
// Executive Summary).
//
// Simplified 25 Nov 2026 (user): no breakdown tables, no rule-based
// highlights (they repeated the boxes), bigger boxes, and AR / AP aging —
// because what the CEO always asks is:
//   · how much cash do I have now        → Cash now
//   · how much is still owed             → Customers owe us · We owe vendors
//   · how much cash will I have          → Cash in 30 days
// then how the period went (revenue, profit, equity). The Finance commentary
// was removed on 29 Nov 2026 (user).
//
// 29 Nov 2026 (user): the "Who owes what" aging cards are gone — they
// repeated the Cash row's receivables / payables boxes, which now name the
// largest overdue. Added a Runway & obligations row: runway at the recent
// burn, tax to pay (PPN + PPh, with the masa deadlines) and bank loans; and
// gross margin on Net revenue.
//
// Nothing is computed on its own: cash and performance come from the
// statements' libs (cashFlow, profitLoss, balanceSheet), aging from the same
// libs as Reports → Cashflow Report (apAging, arAging), so every number is the
// number its report shows; each box opens its drill-down (lib/directorsDrill).
//
// Worth a look (26 Nov 2026): the system can't say why a number moved, but
// it lists what might explain it — new and changed customers and vendors,
// large documents, manual journals that move profit without cash, cash
// outside operations, cash below the minimum (lib/anomalies.js). Finance can
// mark one as known with a note; that goes to the shared Review log, and the
// item comes back if its amount changes.
//
// Two views (30 Nov 2026, user): Established books (the demo company with
// its months of history) and Just went live (lib/goLive): the same page on
// the opening Trial Balance and the open invoices and bills migrated at the
// cut-off, plus the first weeks posted on Klay. Balances are complete from
// day one; trends, comparisons, runway and the customer/vendor rules wait for
// history and say when they start. In the product the page knows the go-live
// date — the switch is a prototype control.
//
// SME review (Fidya, 1 Dec 2026; built 4 Dec):
//   · Stock box (trading / manufacturing clients): stock value, days of sales
//     it covers, and its age since each item last went out. Not shown when
//     the company has no stocked items (lib/stockSummary).
//   · Worth a look checks each expense account against its usual, so costs
//     that don't come through a vendor bill (salaries, THR, BPJS, utilities,
//     reimbursements, manual journals) are caught too (lib/anomalies).
//   · Customers owe us adds "over 90 days late" and the largest customer's
//     share of receivables.
//   · Total equity box removed: it only moves by the month's profit, already
//     on Net profit. A warning shows instead when equity is negative.

const PL_CODES = new Set(COA.filter((a) => a.code && a.fs === "PL").map((a) => a.code));

import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { COA, COA_BY_CODE } from "../data/seed/coa";
import SummaryDrill from "../components/SummaryDrill";
import MetricCard, { TrendBars, TrendLine, SegmentBar, Bridge, ChartPending } from "../components/MetricCard";
import { simulateGoLive, DEMO_GO_LIVE } from "../lib/goLive";
import { resolveDrill, AGE_LABEL } from "../lib/directorsDrill";
import { detectAnomalies, BOX_LABEL } from "../lib/anomalies";
import { useVarianceReviews, reviewKey } from "../state/VarianceReviewsContext";
import { useJournalEntries } from "../state/JournalEntriesContext";
import { useAccountingSettings } from "../state/AccountingSettingsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useClosePeriod } from "../state/ClosePeriodContext";
import { useBills } from "../state/BillsContext";
import { useInvoices } from "../state/InvoicesContext";
import { usePayments } from "../state/PaymentsContext";
import { useItems } from "../state/ItemsContext";
import { useInventorySubledger } from "../state/InventorySubledgerContext";
import { stockSummary, daysText, STOCK_AGE, SLOW_DAYS } from "../lib/stockSummary";
import { computeProfitLoss, change, unpostedInPeriod } from "../lib/profitLoss";
import { computeBalanceSheet } from "../lib/balanceSheet";
import { computeCashFlow } from "../lib/cashFlow";
import { computeChangesInEquity } from "../lib/changesInEquity";
import { buildAgingLines, buildSnapshot, buildVendorPivot, isAgingTableRow, AGE_BUCKETS } from "../lib/apAging";
import { buildArAgingLines, buildArSnapshot, buildCustomerPivot } from "../lib/arAging";
import { periodCloseState } from "../lib/trialBalance";
import { periodPresets, rangeLabel, dayLabel, dayBefore, previousPeriod, sameDayLastYear, monthLabel, todayIso, trailingMonths } from "../lib/reportPeriods";
import { ChoicePopover, PeriodPopover, loadLocal, saveLocal } from "../components/ReportControls";
import { rp, rpShort, pct, plural, forPeriod, CAL, PrintHead, SignOff } from "../components/StatementKit";
import "./modules.css";
import "./invoices-ledger.css";
import "./trial-balance.css";
import "./profit-loss.css";
import "./statements.css";

const COMPARE_LABELS = { prev: "Previous period", prev_year: "Same period last year" };
const DEFAULTS = { period: { key: "last_month" }, compare: "prev" };
// The period each view opens on: the last closed month, or the go-live month.
const STAGE_PERIOD = { established: { key: "last_month" }, golive: { key: "this_month" } };
const STAGES = [{ k: "established", lbl: "Established books" }, { k: "golive", lbl: "Just went live" }];
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// Same colours as the Cashflow Report's aging bars.
const AGE_COLOR = { current: "#2E7D44", b1_30: "#C99A2E", b31_60: "#B8770F", b61_90: "#A8620C", b91_120: "#A32D2D", b_gt120: "#8C2420" };

// A change with its direction judged: "good" when it moves the way a
// director wants (revenue up, costs down…).
function Delta({ cur, prev, goodUp = true }) {
  if (cur == null || prev == null) return null;
  const { diff, pct: p } = change(cur, prev);
  if (Math.abs(diff) < 0.5) return <span className="ds-delta flat">no change</span>;
  const good = goodUp ? diff > 0 : diff < 0;
  const text = p == null ? `${diff > 0 ? "+" : "−"}${rpShort(Math.abs(diff))}` : `${diff > 0 ? "▲" : "▼"} ${Math.abs(p * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;
  return <span className={`ds-delta ${good ? "up" : "down"}`}>{text}</span>;
}

// Overdue plus due within 30 days of the date — what is realistically coming
// in / going out next (the Cashflow Report's "Cash in 30 days" rule).
const dueWithin30 = (lines) => lines.reduce((s, l) => s + (l.daysOverdue >= -30 ? l.remaining : 0), 0);

// AP and AR as of one date, scoped like the Cashflow Report: AP = posted
// bills (accruals reported apart), AR = every open invoice.
// `lines` are the open documents behind each total — the drill-down lists them.
function agingAsOf(asOf, { bills, invoices, paymentHistory }) {
  const apAll = buildAgingLines(asOf, bills, { paymentHistory });
  const apSnap = buildSnapshot(apAll, asOf);
  const apLines = apAll.filter((l) => isAgingTableRow(l) && !l.is_accrual && l.workflow_status === "POSTED" && l.remaining > 0);
  const arLines = buildArAgingLines(asOf, invoices).filter((l) => l.remaining > 0);
  const arSnap = buildArSnapshot(arLines, asOf);
  const top = (rows) => rows.filter((r) => r.overdue > 0).sort((a, b) => b.overdue - a.overdue).slice(0, 3);
  // The customer owed the most, overdue or not — how much of the receivables
  // hang on one name (SME, 1 Dec 2026).
  const customers = buildCustomerPivot(arLines).map((r) => ({ id: r.customerId, name: r.customerName, total: r.total })).sort((a, b) => b.total - a.total);
  const biggest = customers[0] && arSnap.arOutstanding > 0.5 ? { ...customers[0], share: customers[0].total / arSnap.arOutstanding } : null;
  return {
    ap: {
      lines: apLines,
      total: apSnap.apOutstanding, buckets: apSnap.bucketTotals, accrued: apSnap.accruedLiabilities,
      overdue: apSnap.apOutstanding - apSnap.bucketTotals.current, due30: dueWithin30(apLines),
      top: top(buildVendorPivot(apLines).map((r) => ({ id: r.vendorId, name: r.vendorName, overdue: r.total - r.buckets.current }))),
    },
    ar: {
      lines: arLines,
      total: arSnap.arOutstanding, buckets: arSnap.bucketTotals,
      overdue: arSnap.overdue, due30: dueWithin30(arLines),
      over90: (arSnap.bucketTotals.b91_120 || 0) + (arSnap.bucketTotals.b_gt120 || 0), biggest,
      top:top(buildCustomerPivot(arLines).map((r) => ({ id: r.customerId, name: r.customerName, overdue: r.total - r.buckets.current }))),
    },
  };
}

// ── Runway & obligations (29 Nov 2026) ──────────────────────────────────────
// Tax to pay: PPN Keluaran less PPN Masukan (only when it nets to payable —
// a credit is carried forward, not refunded), plus PPh payable and PPh
// withheld. Balances from the Balance Sheet, so they match its lines.
export const TAX_CODES = { ppnOut: "2-2100", ppnIn: "1-5100", pph: "2-2200", pphWithheld: "2-2300" };
export const LOAN_CODES = { short: "2-3100", long: "2-5100" };
function taxOwed(byCode) {
  const b = (c) => byCode[c] || 0;
  const ppnNet = b(TAX_CODES.ppnOut) - b(TAX_CODES.ppnIn);
  const ppn = Math.max(0, ppnNet);
  return { ppnOut: b(TAX_CODES.ppnOut), ppnIn: b(TAX_CODES.ppnIn), ppn, ppnCredit: Math.max(0, -ppnNet), pph: b(TAX_CODES.pph), pphWithheld: b(TAX_CODES.pphWithheld), due: ppn + b(TAX_CODES.pph) + b(TAX_CODES.pphWithheld) };
}
function loansOwed(byCode) {
  const short = byCode[LOAN_CODES.short] || 0, long = byCode[LOAN_CODES.long] || 0;
  return { short, long, total: short + long };
}
// Monthly tax (masa pajak) for the month of the date: PPh and PPN paid by the
// 15th and the SPT Masa filed by the 20th of the next month (PMK 81/2024).
function taxDeadlines(asOf) {
  const [y, m] = asOf.split("-").map(Number);
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const iso = (d) => `${ny}-${String(nm).padStart(2, "0")}-${d}`;
  return { masa: monthLabel(`${asOf.slice(0, 7)}-01`), payBy: iso("15"), fileBy: iso("20") };
}

// ── Performance breakdowns (29 Nov 2026, user) ─────────────────────────────
// How each Performance number is made, stated on the box and in each month's
// hover tip. Same formulas as the P&L and Balance Sheet, so the rows add up
// to the box. A minus is shown as the operator, the amount as a positive.
const signed = (v) => ({ op: v < 0 ? "−" : "+", value: rpShort(Math.abs(v)) });
function revenueParts(t) {
  return [
    { label: "Revenue", value: rpShort(t.revenue) },
    { op: "−", label: "Returns & discounts", value: rpShort(t.contra) },
  ];
}
function profitParts(t) {
  const other = t.otherIncome - t.otherExpense;
  return [
    { label: "Gross profit", value: rpShort(t.grossProfit) },
    { op: "−", label: "Operating expenses", value: rpShort(t.opex) },
    Math.abs(other) >= 0.5 && { ...signed(other), label: "Other income/expenses" },
    Math.abs(t.tax) >= 0.5 && { op: "−", label: "Income tax", value: rpShort(t.tax) },
  ].filter(Boolean);
}
// (Total equity's breakdown — capital, retained earnings, profit this year —
// went with its box, 4 Dec 2026.)

// Runway & obligations breakdowns — same idea as Performance.
// Runway = cash now ÷ average monthly burn (only when burning).
function runwayParts(cashNow, r) {
  if (!r) return [{ label: "Cash now", value: rpShort(cashNow) }];
  return [
    { label: "Cash now", value: rpShort(cashNow) },
    r.burn > 0.5
      ? { op: "÷", label: "Burn a month", value: rpShort(r.burn) }
      : { op: "+", label: "Growth a month", value: rpShort(-r.burn) },
  ];
}
// PPN as it's paid (Keluaran − Masukan); a net credit isn't paid, so the
// PPN line shows 0 and the credit is noted on the box.
function taxParts(t) {
  return [
    t.ppnCredit > 0.5
      ? { label: "PPN to pay", value: rpShort(0) }
      : { label: "PPN (Keluaran − Masukan)", value: rpShort(t.ppn) },
    { op: "+", label: "PPh payable", value: rpShort(t.pph) },
    { op: "+", label: "PPh withheld", value: rpShort(t.pphWithheld) },
  ];
}
function loanParts(l) {
  return [
    { label: "Due within 12 months", value: rpShort(l.short) },
    { op: "+", label: "Due after 12 months", value: rpShort(l.long) },
  ];
}

export default function DirectorsSummaryPage() {
  const navigate = useNavigate();
  const { entries: ledger } = useJournalEntries();
  const { fiscalYearStart, cfGroups, cfAssign, varianceThreshold, anomalyThresholds } = useAccountingSettings();
  const { reviews, markReviewed, reopen } = useVarianceReviews();
  const { user, hasCapability } = useCurrentUser();
  const { closedThrough } = useClosePeriod();
  const { bills: allBills } = useBills();
  const { invoices: allInvoices } = useInvoices();
  const { payments } = usePayments();
  const storeKey = (what) => `klay.directorsSummary.${what}.${user?.id || "anon"}`;

  const [periodChoice, setPeriodChoice] = useState(() => loadLocal(storeKey("period"), DEFAULTS.period));
  // Opened from the Review log with a period: show that period.
  const location = useLocation();
  useEffect(() => {
    const p = location.state?.period;
    if (!p) return;
    setPeriodChoice({ key: "custom", from: p.from, to: p.to });
    navigate(location.pathname, { replace: true, state: null });
  }, [location.state]); // eslint-disable-line react-hooks/exhaustive-deps
  // Prototype switch: Established books / Just went live. ?view=golive opens
  // the go-live view (for sharing a link).
  const [stage, setStage] = useState(() => (new URLSearchParams(location.search).get("view") === "golive" ? "golive" : loadLocal(storeKey("stage"), "established")));
  const pickStage = (k) => { if (k === stage) return; setStage(k); saveLocal(storeKey("stage"), k); setPeriodChoice(STAGE_PERIOD[k]); };
  const goLive = stage === "golive" ? DEMO_GO_LIVE : null;
  const cutoff = goLive?.cutoff;
  const [compare, setCompare] = useState(DEFAULTS.compare);
  const [openPop, setOpenPop] = useState(null);
  const togglePop = (k) => setOpenPop((p) => (p === k ? null : k));
  const closePop = () => setOpenPop(null);
  const [toast, setToast] = useState("");
  const showToast = (m) => { setToast(m); setTimeout(() => setToast(""), 1800); };

  const presets = useMemo(() => periodPresets({ fiscalYearStart }), [fiscalYearStart]);
  const period = useMemo(() => {
    if (periodChoice.key === "custom") return { key: "custom", from: periodChoice.from, to: periodChoice.to, label: "Custom" };
    const p = presets.find((x) => x.key === periodChoice.key) || presets.find((x) => x.key === DEFAULTS.period.key);
    return { key: p.key, from: p.from, to: p.to, label: p.label };
  }, [periodChoice, presets]);
  useEffect(() => { saveLocal(storeKey("period"), period.key === "custom" ? { key: "custom", from: period.from, to: period.to } : { key: period.key }); }, [period.key, period.from, period.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const { from, to } = period;
  const prior = compare === "prev" ? previousPeriod(from, to) : { from: sameDayLastYear(from), to: sameDayLastYear(to) };
  // "Now" is the end of the period, or today while the period is still running.
  const today = todayIso();
  const asOf = to > today ? today : to;

  // Payments recorded this session count — the same map the Cashflow Report reads.
  const paymentHistory = useMemo(() => {
    const out = {};
    for (const [billId, p] of Object.entries(payments || {})) if (p?.history?.length) out[billId] = p.history;
    return Object.keys(out).length ? out : null;
  }, [payments]);

  // The books the page reads: as they are, or as they stand after the go-live.
  const { entries, invoices, bills } = useMemo(() => (goLive
    ? simulateGoLive({ entries: ledger, invoices: allInvoices, bills: allBills, paymentHistory, fiscalYearStart, cutoff: goLive.cutoff })
    : { entries: ledger, invoices: allInvoices, bills: allBills }), [goLive, ledger, allInvoices, allBills, paymentHistory, fiscalYearStart]);
  // Before go-live Klay holds only the opening balances at the cut-off: a
  // period amount can't be compared with a period before it, and a balance
  // compared at a date before it is compared at the cut-off ("at go-live").
  const beforeLive = !!goLive && to <= cutoff;
  const straddles = !!goLive && from <= cutoff && to > cutoff;
  const flowCompareOk = !goLive || prior.from > cutoff;
  const priorBal = goLive && prior.to < cutoff ? { from: prior.from, to: cutoff } : prior;
  const priorAtGoLive = !!goLive && priorBal.to === cutoff;

  // ── Numbers, all from the reports' own libs ──────────────────────────────
  const data = useMemo(() => {
    const opts = { fiscalYearStart };
    const cfOpts = { groups: cfGroups, assign: cfAssign, fiscalYearStart };
    return {
      pl: computeProfitLoss(entries, { from, to }),
      plPrev: computeProfitLoss(entries, prior),
      bs: computeBalanceSheet(entries, to, opts),
      bsPrev: computeBalanceSheet(entries, priorBal.to, opts),
      cf: computeCashFlow(entries, { from, to }, cfOpts),
      cfPrev: computeCashFlow(entries, priorBal, cfOpts),
      eq: computeChangesInEquity(entries, { from, to }, opts),
    };
  }, [entries, from, to, prior.from, prior.to, priorBal.to, fiscalYearStart, cfGroups, cfAssign]); // eslint-disable-line react-hooks/exhaustive-deps
  const { pl, plPrev, bs, bsPrev, cf, cfPrev, eq } = data;
  const aging = useMemo(() => agingAsOf(asOf, { bills, invoices, paymentHistory }), [asOf, bills, invoices, paymentHistory]);
  const { ar, ap } = aging;
  const cashNow = cf.cashEnd;
  const cash30 = cashNow + ar.due30 - ap.due30;

  // ── Trends for the box charts (Michael, 27 Nov) ──────────────────────────
  // Up to 12 months ending with the period, from the same libs as the boxes:
  // revenue and profit per month, cash and equity at each month-end. Months
  // before the books start and after today are left out; the months inside
  // the period are the highlighted ones.
  const trend = useMemo(() => {
    const first = entries.reduce((m, e) => (e.status === "posted" && e.je_date < m ? e.je_date : m), "9999-12-31");
    return trailingMonths(to, 12)
      .filter((mo) => mo.to >= first && mo.from <= asOf)
      .map((mo) => {
        const end = mo.to > asOf ? asOf : mo.to;
        const p = computeProfitLoss(entries, { from: mo.from, to: end });
        const b = computeBalanceSheet(entries, end, { fiscalYearStart });
        return {
          key: mo.key, short: mo.short, label: mo.label, current: mo.to >= from && mo.from <= to,
          revenue: p.totals.netRevenue, profit: p.totals.netProfit,
          parts: { revenue: revenueParts(p.totals), profit: profitParts(p.totals), tax: taxParts(taxOwed(b.byCode)), loans: loanParts(loansOwed(b.byCode)) },
          cash: cf.cashCodes.reduce((s, c) => s + (b.byCode[c] || 0), 0),
          tax: taxOwed(b.byCode).due, loans: loansOwed(b.byCode).total, end,
        };
      });
  }, [entries, from, to, asOf, fiscalYearStart, cf.cashCodes]);
  // Runway (29 Nov 2026): average monthly change in cash over about the last
  // three months (every cash movement, loans included), and how long cash
  // now lasts at that rate. Not burning → no runway figure.
  const runway = useMemo(() => {
    if (trend.length < 2) return null;
    const back = trend[Math.max(0, trend.length - 4)];
    const days = (Date.parse(asOf) - Date.parse(back.end)) / 86400000;
    if (days < 28) return null;
    const span = days / 30.44;
    const burn = (back.cash - cashNow) / span; // + = cash going down
    const steps = trend.slice(1).map((m, i) => ({ key: m.key, label: m.label, cash: m.cash, change: m.cash - trend[i].cash, current: m.current }));
    return { burn, months: burn > 0.5 ? cashNow / burn : null, since: back.end, cashThen: back.cash, span, steps };
  }, [trend, asOf, cashNow]);
  // ── Stock (SME, 1 Dec 2026) ───────────────────────────────────────────────
  // From the Inventory Sub-Ledger's read, item by item. null = no stocked
  // items (a services company): no box. After a go-live, age counts from the
  // cut-off at the latest — what moved before it isn't in Klay.
  const { items: allItems } = useItems();
  const { read: readStockOf } = useInventorySubledger();
  const { inventoryCostingMethod } = useAccountingSettings();
  const stock = useMemo(
    () => stockSummary(allItems.map((item) => ({ item, read: readStockOf(item, inventoryCostingMethod) })), asOf, { since: cutoff || null }),
    [allItems, readStockOf, inventoryCostingMethod, asOf, cutoff],
  );
  const tax = useMemo(() => ({ ...taxOwed(bs.byCode), ...taxDeadlines(asOf) }), [bs, asOf]);
  const loans = useMemo(() => loansOwed(bs.byCode), [bs]);
  const loansPrev = loansOwed(bsPrev.byCode);
  // Revenue and profit are flows: the cut-off month holds only the opening
  // balances (the year so far in one journal), so their bars start the month
  // after. Balances start at the cut-off — the opening point.
  const FLOWS = new Set(["revenue", "profit"]);
  const series = (field) => trend.filter((m) => !(goLive && FLOWS.has(field) && m.end <= cutoff)).map((m) => ({ key: m.key, short: m.short, label: m.label, current: m.current, value: m[field], parts: m.parts?.[field] }));
  // Month-on-month change in cash, for the Runway box.
  const changeSeries = trend.slice(1).map((m, i) => ({
    key: m.key, short: m.short, label: m.label, current: m.current, value: m.cash - trend[i].cash,
    parts: [
      { label: `Cash at ${dayLabel(trend[i].end)}`, value: rpShort(trend[i].cash) },
      { ...signed(m.cash - trend[i].cash), label: m.cash >= trend[i].cash ? "Cash in, net" : "Cash out, net" },
      { op: "=", label: `Cash at ${dayLabel(m.end)}`, value: rpShort(m.cash) },
    ],
  }));
  const ageParts = (d) => AGE_BUCKETS.map((b) => ({ key: b.key, label: AGE_LABEL[b.key], value: d.buckets[b.key] || 0, color: AGE_COLOR[b.key] }));

  // ── Worth a look ──────────────────────────────────────────────────────────
  const anomalies = useMemo(() => detectAnomalies({
    from, to, invoices, bills, entries, cf, cash30, plCodes: PL_CODES, cashCodes: new Set(cf.cashCodes),
    t: { pct: varianceThreshold.pct, floor: varianceThreshold.amount, large: anomalyThresholds.large, minCash: anomalyThresholds.minCash },
    booksStart: goLive?.live || null,
  }), [from, to, invoices, bills, entries, cf, cash30, varianceThreshold, anomalyThresholds, goLive]);
  // Marked as known for this period, at this amount — a different amount
  // brings it back, like a variance review.
  const knownKey = (a) => reviewKey(`ds:${a.id}`, from, to);
  const knownOf = (a) => {
    const rv = reviews[knownKey(a)];
    return rv && !rv.reopened && Math.round(rv.amount) === Math.round(a.impact) ? rv : null;
  };
  const openAnoms = anomalies.list.filter((a) => !knownOf(a));
  const knownAnoms = anomalies.list.filter((a) => knownOf(a));
  // Directors see anomalies on the box they might explain (user, 26 Nov):
  // a count on the box (29 Nov; was its biggest one), all of them at the top of its panel. What
  // Finance marked as known isn't shown.
  const anomsFor = (box) => openAnoms.filter((a) => a.box === box);
  const BOX_OF = { cash: "cash", ar: "ar", ap: "ap", outlook: "outlook", stock: "stock" };
  const boxOfView = (v) => (v.t === "pl" ? (v.src === "revenue" ? "revenue" : "profit") : BOX_OF[v.t] && !v.bucket ? BOX_OF[v.t] : null);
  // Finance reviews the full list before sending: anyone who can post journals.
  const canReview = hasCapability("gl.post"); // eslint-disable-line no-unused-vars -- review panel has no entry point since 29 Nov 2026
  const [reviewing, setReviewing] = useState(false);
  const [showKnown, setShowKnown] = useState(false);
  const [noting, setNoting] = useState(null); // anomaly id being marked as known
  const [noteText, setNoteText] = useState("");
  useEffect(() => { setNoting(null); }, [from, to]);
  useEffect(() => {
    if (!reviewing) return undefined;
    const onKey = (e) => { if (e.key === "Escape") setReviewing(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [reviewing]);
  const markKnown = (a) => {
    markReviewed(knownKey(a), { note: noteText.trim(), by: user?.name || "You", amount: a.impact, prev: null, report: "ds", title: `${a.label}: ${a.title}` });
    setNoting(null); setNoteText("");
    showToast("Marked as known — it's in the Review log");
  };

  // ── Drill-down (side panel, read only) ───────────────────────────────────
  // A stack of views: the box clicked first, then each level down. Changing
  // the period or the comparison closes it — the numbers under it changed.
  const [drill, setDrill] = useState(null);
  useEffect(() => { setDrill(null); }, [from, to, compare]);
  const bsOpen = useMemo(() => computeBalanceSheet(entries, dayBefore(from), { fiscalYearStart }), [entries, from, fiscalYearStart]);
  const drillCtx = {
    entries, from, to, asOf, dayBeforeFrom: dayBefore(from), aging, pl, bs, bsOpen, cf, eq, cashNow, cash30, invoices, bills, runway, tax, loans, stock, stockSince: cutoff || null,
    accountName: (code) => COA_BY_CODE[code]?.name || code,
  };
  const openDrill = (view) => { setReviewing(false); setDrill([view]); };
  // A box's panel opens with its Worth a look block above the breakdown.
  // The top few in the box panel; the rest one click further, so the
  // breakdown underneath stays in view.
  const ANOM_PREVIEW = 5;
  const anomRow = (a) => ({ key: a.id, label: a.title, meta: `${a.label} · ${a.detail}`, values: [a.impact], tone: a.impact < 0 ? "late" : null, open: a.view });
  const withAnoms = (spec, view) => {
    const box = boxOfView(view);
    const list = box ? anomsFor(box) : [];
    if (!list.length) return spec;
    const rows = list.slice(0, ANOM_PREVIEW).map(anomRow);
    if (list.length > ANOM_PREVIEW) rows.push({ key: "more", label: `See all ${list.length}`, meta: "Biggest first", values: [null], open: { t: "anoms", box } });
    return { ...spec, blocks: [{ head: `Worth a look · ${list.length}`, cols: ["Effect"], rows }, ...spec.blocks] };
  };
  // The full list for one box — a level of its own in the panel.
  const resolveView = (v) => (v.t === "anoms"
    ? { crumb: "Worth a look", title: `Worth a look · ${BOX_LABEL[v.box]}`, sub: "What might explain this number — not reasons. Biggest first.", blocks: [{ cols: ["Effect"], rows: anomsFor(v.box).map(anomRow) }] }
    : resolveDrill(v, drillCtx));
  const drillSpecs = drill ? drill.map((v, i) => (i === 0 ? withAnoms(resolveView(v), v) : resolveView(v))) : null;
  const pushDrill = useCallback((view) => setDrill((s) => [...s, view]), []);
  const backDrill = useCallback(() => setDrill((s) => (s && s.length > 1 ? s.slice(0, -1) : null)), []);
  const closeDrill = useCallback(() => setDrill(null), []);
  // The bucket chips swap the top view's filter in place.
  const chipDrill = (bucket) => setDrill((s) => [...s.slice(0, -1), { ...s[s.length - 1], bucket }]);
  const isOn = (t) => drill && drill[0].t === t;

  // ── Status ────────────────────────────────────────────────────────────────
  const isFinal = periodCloseState(from, to, closedThrough) === "closed";
  const unposted = unpostedInPeriod(entries, { from, to });
  // (The "Statements agree" proof was shown here until 29 Nov 2026.)

  // Finance commentary removed (user, 29 Nov 2026). Notes saved earlier stay
  // in the browser under klay.directorsSummary.note.* but are no longer shown.

  // No Export (user, 26 Nov): directors read it on screen. The browser's own
  // print still gets the print header and sign-off.
  const curLbl = rangeLabel(from, to), prevLbl = rangeLabel(prior.from, prior.to);

  // A box opens its drill-down; the report it comes from is one click further,
  // at the foot of the panel.
  // Each box is a MetricCard: the number, its chart, a line of context, and
  // how many Worth a look items it has (just the count, user 29 Nov 2026 — the items are in its panel).
  const Tile = ({ label, sub, value, children, view, loss, hero, chart, breakdown }) => {
    const list = anomsFor(boxOfView(view));
    return (
      <MetricCard label={label} sub={sub} value={value} loss={loss} hero={hero} chart={chart} breakdown={breakdown}
        on={isOn(view.t) && !drill[0].bucket && drill[0].src === view.src}
        onClick={() => openDrill(view)} aria-haspopup="dialog"
        footer={list.length > 0 && (
          <span className="ds-tile-anom">
            <span className="ds-tile-anom-txt">{list.length} worth a look</span>
          </span>
        )}>
        {children}
      </MetricCard>
    );
  };
  const signedShort = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${rpShort(Math.abs(v))}`;
  const AnomalyRow = ({ a, known }) => (
    <article className={`ds-anom${known ? " known" : ""}`}>
      <button type="button" className="ds-anom-main" onClick={() => openDrill(a.view)} aria-haspopup="dialog" title="Show what's behind it">
        <span className="ds-anom-tag">{a.label}</span>
        <span className="ds-anom-title">{a.title}</span>
        <span className="ds-anom-detail">{a.detail} · might explain <b>{BOX_LABEL[a.box]}</b></span>
        {known && <span className="ds-anom-known-note">Known — {known.note} <em>· {known.by}</em></span>}
      </button>
      <span className={`ds-anom-amt ${a.impact >= 0 ? "up" : "down"}`} title="Effect on cash or profit">{signedShort(a.impact)}</span>
      <span className="ds-anom-acts no-print">
        {known
          ? <button type="button" className="ds-anom-btn" onClick={() => reopen(knownKey(a), user?.name || "You", "ds")}>Bring back</button>
          : <button type="button" className="ds-anom-btn" onClick={() => { setNoting(a.id); setNoteText(""); }}>Mark as known</button>}
      </span>
      {noting === a.id && (
        <form className="ds-anom-note no-print" onSubmit={(e) => { e.preventDefault(); if (noteText.trim()) markKnown(a); }}>
          <input autoFocus value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Why it's known, e.g. one-off machine purchase approved by the board" aria-label="Note" />
          <button type="submit" className="lg-btn-brand" disabled={!noteText.trim()}>Save</button>
          <button type="button" className="lg-btn-ghost" onClick={() => setNoting(null)}>Cancel</button>
        </form>
      )}
    </article>
  );
  // flow = a period amount (revenue, profit); otherwise a balance at a date.
  const Vs = ({ cur, prev, goodUp = true, flow = false }) => {
    if (flow && !flowCompareOk) return <span>First period on Klay — nothing to compare yet</span>;
    return <><Delta cur={cur} prev={prev} goodUp={goodUp} /> <span>vs {rpShort(prev)}{!flow && priorAtGoLive ? ` at go-live (${dayLabel(cutoff)})` : ""}</span></>;
  };
  // A trend with under two months to draw: the slot says when it starts.
  const nextMonth = goLive ? monthLabel(`${addDays(`${goLive.live.slice(0, 7)}-28`, 7).slice(0, 7)}-01`) : "";
  const orPending = (points, el, flow = false) => (goLive && points.length < 2
    ? <ChartPending>{flow ? `Monthly bars start once ${nextMonth} is posted` : `Trend starts at go-live, ${dayLabel(cutoff)}`}</ChartPending>
    : el);
  const compareItems = [
    { k: "prev", lbl: "Previous period", hint: rangeLabel(previousPeriod(from, to).from, previousPeriod(from, to).to) },
    { k: "prev_year", lbl: "Same period last year", hint: rangeLabel(sameDayLastYear(from), sameDayLastYear(to)) },
  ];

  // The customer / vendor owing (or owed) the most overdue — the one name a
  // director asks about. The rest is a click away in the box's drill-down.
  // (Replaces the "Who owes what" aging cards, removed 29 Nov 2026: they
  // repeated the Cash row's tiles.)
  const LargestOverdue = ({ d }) => d.top.length > 0 && (
    <span className="ds-tile-line" title={d.top.map((r) => `${r.name}: ${rp(r.overdue)}`).join("\n")}>
      Largest overdue: <b className="ds-tile-name">{d.top[0].name}</b> {rpShort(d.top[0].overdue)}
    </span>
  );

  return (
    <div className={`lg-page tb-report pl-page ds-page${drill || reviewing ? " txp-is-open" : ""}`}>
      <div className="lg-scroll-container">
        <PrintHead title="Ringkasan Direksi — Director's Summary" lines={[forPeriod(from, to, "id"), `Dibandingkan dengan ${prevLbl} · ${isFinal ? "Final" : "Sementara"}`]} />
        <div className="lg-head">
          <div className="lg-head-top">
            <div style={{ flex: 1, minWidth: 0 }}>
              <button type="button" className="cfr-back no-print" onClick={() => navigate("/reports")}>← Reports</button>
              <h1 className="lg-title">Director&apos;s Summary</h1>
            </div>
            <div className="ds-seg no-print" role="group" aria-label="Prototype view" title="Prototype only: in Klay the page knows the go-live date">
              <span className="ds-seg-lbl">Prototype view</span>
              {STAGES.map((x) => <button key={x.k} type="button" className={stage === x.k ? "on" : ""} aria-pressed={stage === x.k} onClick={() => pickStage(x.k)}>{x.lbl}</button>)}
            </div>
          </div>
          <div className="tb-status no-print">
            <span>{isFinal ? `Books are closed through ${monthLabel(`${closedThrough}-01`)}.` : "This period is open — close it before sending this to the directors."}</span>
            {unposted.length > 0 && (<><span className="tb-status-sep">·</span><button className="tb-status-link" onClick={() => navigate("/journal-entry")}>{plural(unposted.length, "draft or pending journal")} not included</button></>)}
            {/* "Statements agree" and "N things worth a look — review before
                sending" removed from the status line (user, 29 Nov 2026). The
                review panel below is kept but has no entry point for now. */}
          </div>
          <div className="lg-filter-row no-print tb-filter-row pl-toolbar" style={{ border: "none", padding: "10px 0 14px" }}>
            <div className="tb-toolbar-left">
              <div className="lg-meta-btn-wrap">
                <button className="lg-meta-btn tb-period-btn" onClick={() => togglePop("period")}>{CAL}<span className="meta-lbl">Period</span><span className="meta-val">{curLbl}</span>{period.key !== "custom" && <span className="meta-lbl">· {period.label}</span>}</button>
                {openPop === "period" && <PeriodPopover presets={presets} period={period} onPick={(c) => { setPeriodChoice(c); closePop(); }} onClose={closePop} />}
              </div>
              <div className="lg-meta-btn-wrap">
                <button className="lg-meta-btn active" onClick={() => togglePop("compare")}><span className="meta-lbl">Compare:</span><span className="meta-val">{COMPARE_LABELS[compare]}</span></button>
                {openPop === "compare" && <ChoicePopover className="tb-compare-pop" items={compareItems} value={compare} onPick={(k) => { setCompare(k); closePop(); }} onClose={closePop} />}
              </div>
            </div>
          </div>
        </div>

        <div className="ds-wrap">
          {goLive && (
            <div className="ds-golive">
              <b>Live on Klay since {dayLabel(goLive.live)}.</b> The opening balances at {dayLabel(cutoff)} come from the migration Trial Balance, with the invoices and bills still open then.
              {" "}Balances are complete from day one. Monthly trends, comparisons, runway, days of stock and the customer, vendor and expense checks fill in as months are posted.
            </div>
          )}
          {beforeLive ? (
            <div className="ds-before-live">
              <div className="ds-before-live-t">This period is before go-live</div>
              <p>Klay holds this company&apos;s books from {dayLabel(goLive.live)}. Before that there are only the opening balances at {dayLabel(cutoff)}, not the transactions behind them.</p>
              <button type="button" className="lg-btn-brand" onClick={() => setPeriodChoice(STAGE_PERIOD.golive)}>Show this month</button>
            </div>
          ) : (<>
          {bs.totals.totalEquity < 0 && (
            // Negative equity (SME, 1 Dec 2026): the one equity fact a director
            // must not miss. Opens how equity moved.
            <button type="button" className="ds-alert" onClick={() => openDrill({ t: "equity" })} aria-haspopup="dialog">
              <b>Equity is negative: −{rpShort(Math.abs(bs.totals.totalEquity))} at {dayLabel(asOf)}.</b>
              {" "}The company owes more than it owns{bsPrev.totals.totalEquity >= 0 ? ` (it was ${rpShort(bsPrev.totals.totalEquity)} at ${dayLabel(priorBal.to)})` : ""}.
              <span className="ds-alert-link">See how equity moved →</span>
            </button>
          )}
          <div className="ds-sec-lbl">Cash · at {dayLabel(asOf)}</div>
          <div className="ds-tiles">
            <Tile hero label="Cash now" value={rpShort(cashNow)} view={{ t: "cash" }}
              chart={orPending(series("cash"), <TrendLine points={series("cash")} format={rpShort} />)}>
              <Vs cur={cashNow} prev={cfPrev.cashEnd} />
            </Tile>
            <Tile label="Customers owe us" value={rpShort(ar.total)} view={{ t: "ar" }}
              chart={<SegmentBar parts={ageParts(ar)} format={rpShort} />}>
              {ar.overdue > 0.5 ? <span className="warn">{rpShort(ar.overdue)} overdue</span> : <span>nothing overdue</span>}
              <span>· <b>{rpShort(ar.due30)}</b> due in 30 days</span>
              <LargestOverdue d={ar} />
              <span className="ds-tile-line">{ar.over90 > 0.5 ? <span className="warn">Over 90 days late: {rpShort(ar.over90)}</span> : "Nothing over 90 days late"}</span>
              {ar.biggest && (
                <span className="ds-tile-line" title={`${ar.biggest.name}: ${rp(ar.biggest.total)} of ${rp(ar.total)}`}>
                  Largest customer: <b className="ds-tile-name">{ar.biggest.name}</b> {pct(ar.biggest.share)} of receivables
                </span>
              )}
            </Tile>
            <Tile label="We owe vendors" value={rpShort(ap.total)} view={{ t: "ap" }}
              chart={<SegmentBar parts={ageParts(ap)} format={rpShort} />}>
              {ap.overdue > 0.5 ? <span className="warn">{rpShort(ap.overdue)} overdue</span> : <span>nothing overdue</span>}
              <span>· <b>{rpShort(ap.due30)}</b> due in 30 days</span>
              <LargestOverdue d={ap} />
              {ap.accrued > 0.5 && <span className="ds-tile-line">+ {rpShort(ap.accrued)} accrued, not yet billed (not in total)</span>}
            </Tile>
            <Tile hero label="Cash in 30 days" value={`${cash30 < 0 ? "−" : ""}${rpShort(Math.abs(cash30))}`} loss={cash30 < 0} view={{ t: "outlook" }}
              chart={<Bridge start={cashNow} plus={ar.due30} minus={ap.due30} labels={["Now", "In", "Out", "30 days"]} format={rpShort} />}>
              <span>Cash now + {rpShort(ar.due30)} in − {rpShort(ap.due30)} out, if invoices and bills are paid when due (overdue counted as due now).</span>
            </Tile>
          </div>

          <div className="ds-sec-lbl">Performance · {curLbl}{straddles && <span className="ds-sec-note"> · up to {dayLabel(cutoff)} from the opening Trial Balance</span>}</div>
          <div className={`ds-tiles ${stock ? "three" : "two"}`}>
            <Tile label="Net revenue" sub={pl.margins.grossMargin != null ? `${pct(pl.margins.grossMargin)} gross margin` : null} value={rpShort(pl.totals.netRevenue)} view={{ t: "pl", src: "revenue" }} breakdown={revenueParts(pl.totals)}
              chart={orPending(series("revenue"), <TrendBars points={series("revenue")} format={rpShort} />, true)}>
              <Vs flow cur={pl.totals.netRevenue} prev={plPrev.totals.netRevenue} />
            </Tile>
            <Tile label="Net profit/(loss)" sub={pl.margins.netMargin != null ? `${pct(pl.margins.netMargin)} margin` : null} value={rpShort(pl.totals.netProfit)} loss={pl.totals.netProfit < 0} view={{ t: "pl", src: "profit" }} breakdown={profitParts(pl.totals)}
              chart={orPending(series("profit"), <TrendBars points={series("profit")} format={rpShort} />, true)}>
              <Vs flow cur={pl.totals.netProfit} prev={plPrev.totals.netProfit} />
            </Tile>
            {/* Total equity was here until 4 Dec 2026 (SME): month to month it
                only moves by the profit, already on Net profit. Negative
                equity shows as a warning above the boxes instead. In its
                place: Stock, for companies that hold it. */}
            {stock && (
              <Tile label="Stock" sub={`at ${dayLabel(asOf)}`} value={rpShort(stock.value)} view={{ t: "stock" }}
                chart={<SegmentBar parts={STOCK_AGE.map((b) => ({ key: b.key, label: `${b.label} since last out`, value: stock.buckets[b.key] || 0, color: b.color }))} format={rpShort} />}>
                {stock.days == null
                  ? <span>Days of sales: needs 30 days of history{goLive ? ` — from ${dayLabel(addDays(cutoff, 30))}` : ""}</span>
                  : <span>Covers <b>{daysText(stock.days)}</b> of sales at the last {stock.winDays} days&apos; rate</span>}
                <span className="ds-tile-line">{stock.slow.count > 0
                  ? <span className="warn">{rpShort(stock.slow.value)} not moved in {SLOW_DAYS}+ days · {plural(stock.slow.count, "item")}</span>
                  : `Nothing unmoved for ${SLOW_DAYS}+ days`}</span>
              </Tile>
            )}
          </div>

          <div className="ds-sec-lbl">Runway &amp; obligations · at {dayLabel(asOf)}</div>
          <div className="ds-tiles three">
            <Tile label="Runway" view={{ t: "runway" }}
              value={cashNow <= 0 ? "Out of cash" : !runway ? "—" : runway.months == null ? "Not burning" : runway.months >= 24 ? "24+ months" : `${runway.months.toLocaleString("id-ID", { maximumFractionDigits: 1 })} months`}
              loss={cashNow <= 0 || (runway?.months != null && runway.months < 3)}
              breakdown={runwayParts(cashNow, runway)}
              chart={orPending(changeSeries, <TrendBars points={changeSeries} format={rpShort} />, true)}>
              {!runway ? <span>{goLive ? `Needs a month of history — from ${dayLabel(addDays(cutoff, 28))}` : "Needs a month of history"}</span>
                : <span>{runway.burn > 0.5 ? "Burn" : "Growth"} is the monthly average since {dayLabel(runway.since)}</span>}
            </Tile>
            <Tile label="Tax to pay" value={rpShort(tax.due)} view={{ t: "tax" }} breakdown={taxParts(tax)}
              chart={orPending(series("tax"), <TrendBars points={series("tax")} format={rpShort} />)}>
              <span>Masa {tax.masa}: pay by <b>{dayLabel(tax.payBy)}</b>, file by {dayLabel(tax.fileBy)}</span>
              {tax.ppnCredit > 0.5 && <span className="ds-tile-line">+ {rpShort(tax.ppnCredit)} PPN credit carried forward</span>}
            </Tile>
            <Tile label="Bank loans" value={rpShort(loans.total)} view={{ t: "loans" }} breakdown={loanParts(loans)}
              chart={orPending(series("loans"), <TrendLine points={series("loans")} format={rpShort} />)}>
              <Vs cur={loans.total} prev={loansPrev.total} goodUp={false} />
            </Tile>
          </div>

          </>)}
          <SignOff lang="id" preparedBy={user?.name} roles={["Disiapkan oleh (Finance)", "Disetujui oleh (Direktur Keuangan)", "Diketahui oleh (Direktur Utama)"]} />
          <p className="pl-foot no-print" style={{ marginTop: 10 }}>Every figure is the number its report shows for these dates. Click a box, an age bucket or a name to see what makes it up — down to the invoice or bill — without leaving this page. Cash is cash and cash equivalents in the books; receivables and payables are open invoices and posted bills.{goLive && ` Before ${dayLabel(goLive.live)} the books hold only the opening balances migrated at ${dayLabel(cutoff)}.`}</p>
        </div>
      </div>
      {reviewing && (
        // Finance only: every anomaly, biggest first, to mark as known before
        // the summary goes to the directors. The boxes then show what is left.
        <aside className="txp sd ds-review no-print" role="dialog" aria-label="Worth a look — review">
          <div className="txp-head">
            <div className="txp-title-row">
              <div className="txp-title"><span className="txp-name">Worth a look · {openAnoms.length}</span></div>
              <button type="button" className="txp-x" onClick={() => setReviewing(false)} aria-label="Close">×</button>
            </div>
            <div className="txp-sub">Before this goes to the directors: mark what is known, with a note. The rest shows on the box it might explain. Biggest first.</div>
          </div>
          <div className="txp-body">
            {openAnoms.length === 0 && <div className="txp-empty">Nothing left to look at.</div>}
            {openAnoms.map((a) => <AnomalyRow key={a.id} a={a} />)}
            {knownAnoms.length > 0 && (
              <div className="ds-anom-foot">
                <button type="button" className="ds-anom-btn" onClick={() => setShowKnown((v) => !v)}>{showKnown ? "Hide" : "Show"} {knownAnoms.length} marked as known</button>
              </div>
            )}
            {showKnown && knownAnoms.map((a) => <AnomalyRow key={a.id} a={a} known={knownOf(a)} />)}
          </div>
          <div className="txp-foot">
            <div className="ds-anom-rules">
              Customers, vendors and expense accounts against their usual (average of {anomalies.baseline.months.map((m) => monthLabel(`${m}-01`).split(" ")[0]).join(", ")}) · moves of {Math.round(varianceThreshold.pct * 100)}% and {rpShort(varianceThreshold.amount)} · large is {rpShort(anomalyThresholds.large)}+ · <Link to="/accounting-preferences#directors-summary">Change</Link>
              {anomalies.skipped.length > 0 && <> · Changes in {anomalies.skipped.join(", ")} need 3 months of history before the period — not checked yet.</>}
            </div>
          </div>
        </aside>
      )}
      {drill && (
        <SummaryDrill
          spec={drillSpecs[drillSpecs.length - 1]}
          crumbs={drillSpecs.map((s) => s.crumb)}
          onOpen={pushDrill} onBack={backDrill} onClose={closeDrill}
          onJump={(i) => setDrill((s) => s.slice(0, i + 1))}
          onChip={chipDrill}
        />
      )}
      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
