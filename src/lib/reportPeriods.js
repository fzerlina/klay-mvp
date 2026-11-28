// Report periods — the presets the financial reports share (Trial Balance,
// Profit & Loss): this month, last month, this quarter, year to date, last
// year, plus custom. Built from the demo clock and the company's fiscal year
// start (Settings → Accounting → General Settings → Preferences), so nothing is
// hard-coded to a calendar year. Dates are ISO strings computed without time
// zones (see clock.js on why).

import { TODAY } from "./clock";

const pad = (n) => String(n).padStart(2, "0");
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Today as an ISO date in local (WIB) terms — never toISOString(), which is UTC.
export const todayIso = (today = TODAY) => ymd(today.getFullYear(), today.getMonth() + 1, today.getDate());

// Shift a (year, month) by n months.
function addMonths(y, m, n) {
  const t = y * 12 + (m - 1) + n;
  return [Math.floor(t / 12), (t % 12) + 1];
}

// The first month of the fiscal year containing (y, m).
function fiscalYearStartOf(y, m, fyStart) {
  return m >= fyStart ? [y, fyStart] : [y - 1, fyStart];
}

export function monthLabel(iso) {
  const [y, m] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

// "1 Jan – 23 Apr 2025", or a single month as "Apr 2025" when it's whole.
export function rangeLabel(from, to) {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  if (fy === ty && fm === tm && fd === 1 && td === lastDay(ty, tm)) return `${MONTHS[fm - 1]} ${fy}`;
  const left = fy === ty ? `${fd} ${MONTHS[fm - 1]}` : `${fd} ${MONTHS[fm - 1]} ${fy}`;
  return `${left} – ${td} ${MONTHS[tm - 1]} ${ty}`;
}

// Presets for a report period. `to` never runs past today: a month or quarter
// still in progress ends today ("to date").
export function periodPresets({ fiscalYearStart = 1, today = TODAY } = {}) {
  const t = todayIso(today);
  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  const cap = (iso) => (iso > t ? t : iso);

  const [ly, lm] = addMonths(y, m, -1);
  const [fyY, fyM] = fiscalYearStartOf(y, m, fiscalYearStart);
  // Fiscal quarter containing today.
  const monthsIn = (y * 12 + m) - (fyY * 12 + fyM);
  const [qy, qm] = addMonths(fyY, fyM, Math.floor(monthsIn / 3) * 3);
  const [qey, qem] = addMonths(qy, qm, 2);
  const [pfy, pfm] = addMonths(fyY, fyM, -12);
  const [pfey, pfem] = addMonths(fyY, fyM, -1);

  return [
    { key: "this_month", label: "This month", from: ymd(y, m, 1), to: t },
    { key: "last_month", label: "Last month", from: ymd(ly, lm, 1), to: ymd(ly, lm, lastDay(ly, lm)) },
    { key: "this_quarter", label: "This quarter", from: ymd(qy, qm, 1), to: cap(ymd(qey, qem, lastDay(qey, qem))) },
    { key: "ytd", label: "Year to date", from: ymd(fyY, fyM, 1), to: t },
    { key: "last_year", label: "Last fiscal year", from: ymd(pfy, pfm, 1), to: ymd(pfey, pfem, lastDay(pfey, pfem)) },
  ];
}

// The period of the same length immediately before [from, to], month-aligned
// when the range is whole months; otherwise the same day span shifted back.
export function previousPeriod(from, to) {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const months = (ty * 12 + tm) - (fy * 12 + fm) + 1;
  if (fd === 1) {
    const [py, pm] = addMonths(fy, fm, -months);
    const [pey, pem] = addMonths(ty, tm, -months);
    // Keep "to date" ranges comparable: same day of month, capped at month end.
    const endDay = td === lastDay(ty, tm) ? lastDay(pey, pem) : Math.min(td, lastDay(pey, pem));
    return { from: ymd(py, pm, 1), to: ymd(pey, pem, endDay) };
  }
  const span = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000) + 1;
  const end = new Date(Date.UTC(fy, fm - 1, fd) - 86400000);
  const start = new Date(end.getTime() - (span - 1) * 86400000);
  const iso = (d) => d.toISOString().slice(0, 10); // UTC on both ends — no local conversion
  return { from: iso(start), to: iso(end) };
}

// The same day a year earlier; a month-end stays a month-end (29 Feb → 28 Feb).
export function sameDayLastYear(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const day = d === lastDay(y, m) ? lastDay(y - 1, m) : Math.min(d, lastDay(y - 1, m));
  return ymd(y - 1, m, day);
}

// Last day of the month an ISO date falls in.
export function monthEnd(iso) {
  const [y, m] = iso.split("-").map(Number);
  return ymd(y, m, lastDay(y, m));
}

// First day of the fiscal year an ISO date falls in.
export function fiscalYearStartFor(iso, fyStart = 1) {
  const [y, m] = iso.split("-").map(Number);
  const [fy, fm] = fiscalYearStartOf(y, m, fyStart);
  return ymd(fy, fm, 1);
}

// [from, to] cut into calendar months or fiscal quarters, each clipped to the
// range. Labels read "Apr 2025" for a whole month and "Q2 2025" (fiscal year
// starting in January) or "Q2 FY2025/26" for a quarter; a clipped piece shows
// its own dates.
export function splitPeriod(from, to, mode, fyStart = 1) {
  if (!from || !to || from > to) return [];
  const out = [];
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  if (mode === "month") {
    for (let [y, m] = [fy, fm]; y * 12 + m <= ty * 12 + tm; [y, m] = addMonths(y, m, 1)) {
      const a = ymd(y, m, 1) < from ? from : ymd(y, m, 1);
      const b = ymd(y, m, lastDay(y, m)) > to ? to : ymd(y, m, lastDay(y, m));
      out.push({ from: a, to: b, label: rangeLabel(a, b) });
    }
    return out;
  }
  // Fiscal quarters: start from the quarter containing `from`.
  const [sy, sm] = fiscalYearStartOf(fy, fm, fyStart);
  const q0 = Math.floor(((fy * 12 + fm) - (sy * 12 + sm)) / 3);
  let [qy, qm] = addMonths(sy, sm, q0 * 3);
  while (ymd(qy, qm, 1) <= to) {
    const [ey, em] = addMonths(qy, qm, 2);
    const qs = ymd(qy, qm, 1);
    const qe = ymd(ey, em, lastDay(ey, em));
    const a = qs < from ? from : qs;
    const b = qe > to ? to : qe;
    const [fyy, fym] = fiscalYearStartOf(qy, qm, fyStart);
    const n = Math.floor(((qy * 12 + qm) - (fyy * 12 + fym)) / 3) + 1;
    const fyName = fyStart === 1 ? `${fyy}` : `FY${fyy}/${String((fyy + 1) % 100).padStart(2, "0")}`;
    const whole = a === qs && b === qe;
    out.push({ from: a, to: b, label: whole ? `Q${n} ${fyName}` : `Q${n} ${fyName} (${rangeLabel(a, b)})` });
    [qy, qm] = addMonths(qy, qm, 3);
  }
  return out;
}

// A single date as the reports print it: "31 Mar 2025".
export function dayLabel(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

// The day before an ISO date.
export function dayBefore(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return d > 1 ? ymd(y, m, d - 1) : (() => { const [py, pm] = addMonths(y, m, -1); return ymd(py, pm, lastDay(py, pm)); })();
}

// The end of the month before the one an ISO date falls in.
export function previousMonthEnd(iso) {
  const [y, m] = iso.split("-").map(Number);
  const [py, pm] = addMonths(y, m, -1);
  return ymd(py, pm, lastDay(py, pm));
}

// As-of presets for a point-in-time report (Balance Sheet): today, the end of
// last month / last fiscal quarter / last fiscal year, and the end of the last
// locked period (`closedThrough` "YYYY-MM"), so a saved view rolls forward
// with the close.
export function asOfPresets({ fiscalYearStart = 1, closedThrough = null, today = TODAY } = {}) {
  const t = todayIso(today);
  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  const [ly, lm] = addMonths(y, m, -1);
  const [fyY, fyM] = fiscalYearStartOf(y, m, fiscalYearStart);
  const monthsIn = (y * 12 + m) - (fyY * 12 + fyM);
  const [qy, qm] = addMonths(fyY, fyM, Math.floor(monthsIn / 3) * 3); // this fiscal quarter's first month
  const [pqy, pqm] = addMonths(qy, qm, -1);
  const [pfy, pfm] = addMonths(fyY, fyM, -1);
  const out = [
    { key: "today", label: "Today", date: t },
    { key: "last_month_end", label: "End of last month", date: ymd(ly, lm, lastDay(ly, lm)) },
    { key: "last_quarter_end", label: "End of last quarter", date: ymd(pqy, pqm, lastDay(pqy, pqm)) },
    { key: "last_fy_end", label: "End of last fiscal year", date: ymd(pfy, pfm, lastDay(pfy, pfm)) },
  ];
  if (closedThrough) {
    const [cy, cm] = closedThrough.split("-").map(Number);
    out.push({ key: "locked", label: "End of last locked period", date: ymd(cy, cm, lastDay(cy, cm)) });
  } else {
    out.push({ key: "locked", label: "End of last locked period", disabled: true, hint: "no period locked yet", title: "Lock a period in the close to use this." });
  }
  return out;
}

// Month-ends (or fiscal quarter-ends) from `from` through `to`; the last one
// is `to` itself when it falls mid-month — a balance "to date".
export function periodEnds(from, to, mode = "month", fyStart = 1) {
  return splitPeriod(from, to, mode, fyStart).map((p) => p.to);
}

// The `count` calendar months ending with the month of `to`, oldest first —
// for trend charts. `short` is the month alone ("Mar"), `label` adds the year.
export function trailingMonths(to, count = 12) {
  const [ty, tm] = to.split("-").map(Number);
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const [y, m] = addMonths(ty, tm, -i);
    out.push({ key: `${y}-${pad(m)}`, from: ymd(y, m, 1), to: ymd(y, m, lastDay(y, m)), short: MONTHS[m - 1], label: `${MONTHS[m - 1]} ${y}` });
  }
  return out;
}

// Recent month-ends up to today, newest first — for as-of pickers.
export function recentMonthEnds(count = 6, today = TODAY) {
  const out = [];
  let [y, m] = [today.getFullYear(), today.getMonth() + 1];
  for (let i = 0; i < count; i++) {
    [y, m] = addMonths(y, m, -1);
    out.push(ymd(y, m, lastDay(y, m)));
  }
  return out;
}
