// Director's Summary — "Just went live" view (30 Nov 2026, user).
//
// What a client sees in the first weeks on Klay. Migration requires only the
// CoA and the opening Trial Balance at the cut-off date; open invoices and
// bills come with it whenever the TB carries an AR or AP balance (go-live
// refuses an AR/AP balance with no documents behind it). So at go-live the
// books hold:
//   · one opening-balance journal dated the cut-off: every account's TB
//     balance (P&L accounts for the fiscal year so far; earlier years' profit
//     already sits in retained earnings)
//   · the invoices and bills still open at the cut-off (the AR / AP upload)
//   · and from the go-live date on, whatever the client posts.
// Nothing before the cut-off: no monthly history, no paid documents.
//
// The prototype builds that from the demo company: it collapses everything
// posted up to the cut-off into the opening journal and keeps only the
// documents open at the cut-off. Every number on the page then comes from the
// same libs as before — nothing here is special-cased in the report.

import { COA_BY_CODE } from "../data/seed/coa";
import { DEFAULT_ACCOUNTS } from "../data/seed/defaultAccounts";
import { fiscalYearStartFor } from "./balanceSheet";
import { buildAgingLines } from "./apAging";
import { buildArAgingLines } from "./arAging";

// The demo's go-live: books cut off at the end of March 2025, live from
// 1 April. The demo's "today" is 23 April 2025, so the page shows the first
// three weeks on Klay.
export const DEMO_GO_LIVE = { cutoff: "2025-03-31", live: "2025-04-01" };

const r2 = (n) => Math.round(n * 100) / 100;

export const OPENING_REF = "opening_balance";
export const isOpeningEntry = (e) => e.reference_type === OPENING_REF;

// One posted journal holding every account's balance at the cut-off.
function openingJournal(entries, cutoff, fiscalYearStart) {
  const fyStart = fiscalYearStartFor(cutoff, fiscalYearStart);
  const net = {}; // code → debit − credit
  for (const e of entries) {
    if (e.status !== "posted" || e.je_date > cutoff) continue;
    for (const l of e.lines || []) {
      const acct = COA_BY_CODE[l.account_code];
      // Profit from earlier fiscal years is already in retained earnings on
      // the client's TB.
      const code = acct?.fs === "PL" && e.je_date < fyStart ? DEFAULT_ACCOUNTS.retainedEarnings : l.account_code;
      net[code] = (net[code] || 0) + (l.debit || 0) - (l.credit || 0);
    }
  }
  const lines = Object.entries(net)
    .map(([code, v]) => [code, r2(v)])
    .filter(([, v]) => Math.abs(v) >= 0.5)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([code, v]) => ({
      account_code: code,
      account_name: COA_BY_CODE[code]?.name || code,
      debit: v > 0 ? v : 0,
      credit: v < 0 ? -v : 0,
      description: "Opening balance (migration)",
    }));
  return {
    je_number: "OB-0001",
    je_date: cutoff,
    status: "posted",
    memo: `Opening balances at ${cutoff} — from the migration Trial Balance`,
    reference_type: OPENING_REF,
    is_opening: true,
    reference_id: null,
    created_by: "Migration",
    created_date: cutoff,
    posted_by: "Migration",
    posted_date: cutoff,
    lines,
  };
}

// The books as they stand after a go-live at `cutoff`.
export function simulateGoLive({ entries, invoices, bills, paymentHistory, fiscalYearStart = 1, cutoff = DEMO_GO_LIVE.cutoff }) {
  // A document on the books at the cut-off is migrated only while open; one
  // that reached the books later is new business and stays as it is.
  const atCutoff = (lines) => ({ on: new Set(lines.map((l) => l.id)), open: new Set(lines.filter((l) => l.remaining > 0.5).map((l) => l.id)) });
  const ar = atCutoff(buildArAgingLines(cutoff, invoices));
  const ap = atCutoff(buildAgingLines(cutoff, bills, { paymentHistory }));
  const keep = (s) => (d) => !s.on.has(d.id) || s.open.has(d.id);
  return {
    entries: [openingJournal(entries, cutoff, fiscalYearStart), ...entries.filter((e) => e.je_date > cutoff)],
    // (AR aging leaves out invoices already paid by the date, so dates decide.)
    invoices: invoices.filter((i) => (i.date || "") > cutoff || ar.open.has(i.id)),
    bills: bills.filter(keep(ap)),
  };
}
