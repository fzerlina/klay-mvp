// Edit Journal — a drafted bank-charge or interest journal, before it is
// submitted for review (Figma: To Submit → Edit).
//
// Klay drafts the entry from the account mapping (lib/reconJournal.js). A
// person can change the other side — a different account, a split across two,
// the date, a note — but not the bank line: it is what the bank printed, and
// changing it would leave the statement line unreconciled.

import { useMemo, useState } from "react";
import { COA } from "../data/seed/coa";
import { draftProblem } from "../lib/reconJournal";
import { formatRupiahExact } from "../lib/format";

const LEAVES = COA.filter((a) => a.type !== "group" && a.is_active !== false);
const nameOf = (code) => LEAVES.find((a) => a.code === code)?.name || "";
const rp = (n) => formatRupiahExact(n || 0);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso) => (iso ? `${iso.slice(8, 10)} ${MONTHS[parseInt(iso.slice(5, 7), 10) - 1]} ${iso.slice(0, 4)}` : "");

export default function ReconJournalModal({ exception, draft, onSave, onPost, onClose, canPost = true }) {
  const [memo, setMemo] = useState(draft.memo || "");
  const [date, setDate] = useState(draft.je_date);
  const [lines, setLines] = useState(() => draft.lines.map((l) => ({ ...l })));

  // A line added here takes the note as its description.
  const next = { ...draft, memo, je_date: date, lines: lines.map((l, i) => (i > 0 && !l.description ? { ...l, description: memo } : l)) };
  const problem = draftProblem(next, exception);
  const totals = useMemo(
    () => lines.reduce((t, l) => ({ dr: t.dr + (l.debit || 0), cr: t.cr + (l.credit || 0) }), { dr: 0, cr: 0 }),
    [lines],
  );
  const balanced = !problem && totals.dr === totals.cr;

  const setLine = (i, patch) => setLines((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const amountIn = (v) => Math.max(0, parseInt(String(v).replace(/[^0-9]/g, ""), 10) || 0);

  return (
    <div className="br-modal-backdrop" onClick={onClose}>
      <div className="br-modal wide" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Edit journal">
        <div className="br-modal-hero">
          <h2>Edit Journal</h2>
          <p>The bank side is locked to the statement. Change the account on the other side, or split it.</p>
          <button type="button" className="br-modal-x" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24"><path d="M6 6l12 12" /><path d="M18 6L6 18" /></svg>
          </button>
        </div>

        <div className="br-modal-body">
          <div className="br-qd-line">
            <span>{day(exception.date)}</span>
            <span className="desc">{exception.description}</span>
            <b className={exception.amount < 0 ? "neg" : ""}>{exception.amount < 0 ? `− (${rp(Math.abs(exception.amount))})` : rp(exception.amount)}</b>
          </div>

          <label className="br-field">
            <span className="br-label">Date</span>
            <input className="md-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="br-field">
            <span className="br-label">Note</span>
            <textarea className="md-textarea" maxLength={3000} value={memo} onChange={(e) => setMemo(e.target.value)} />
            <span className="md-counter">{memo.length}/3000</span>
          </label>

          <div className="br-je-head">
            <span className="br-je-title">Journal Entry</span>
            <span className={`md-pill sm ${balanced ? "success" : "warning"}`}>{balanced ? "Balanced" : "Not balanced"}</span>
          </div>
          <p className="br-je-sub">The bank line is locked to the statement.</p>
          <div className="br-je">
            <div className="br-je-row edit th"><span>Account</span><span className="num">Debit</span><span className="num">Credit</span><span /></div>
            {lines.map((l, i) =>
              i === 0 ? (
                <div className="br-je-row edit" key={i}>
                  <span className="br-je-locked" title="The bank line is what the bank printed, so it can't be changed here.">
                    <span className="mono">{l.account_code}</span>{l.account_name}
                  </span>
                  <span className="num">{l.debit ? rp(l.debit) : "—"}</span>
                  <span className="num">{l.credit ? rp(l.credit) : "—"}</span>
                  <span />
                </div>
              ) : (
                <div className="br-je-row edit" key={i}>
                  <select className="md-select" value={l.account_code} aria-label="Account"
                    onChange={(e) => setLine(i, { account_code: e.target.value, account_name: nameOf(e.target.value) })}>
                    <option value="">Choose an account…</option>
                    {LEAVES.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
                  </select>
                  <input className="md-input num" inputMode="numeric" value={l.debit || ""} placeholder="0" aria-label="Debit"
                    onChange={(e) => setLine(i, { debit: amountIn(e.target.value), credit: 0 })} />
                  <input className="md-input num" inputMode="numeric" value={l.credit || ""} placeholder="0" aria-label="Credit"
                    onChange={(e) => setLine(i, { credit: amountIn(e.target.value), debit: 0 })} />
                  {lines.length > 2 ? (
                    <button type="button" className="md-x" aria-label="Remove line" onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))}>×</button>
                  ) : <span />}
                </div>
              ),
            )}
            <div className="br-je-row edit total">
              <button type="button" className="md-link"
                onClick={() => setLines((prev) => [...prev, { account_code: "", account_name: "", debit: 0, credit: 0, description: "" }])}>
                + Add line
              </button>
              <span className="num">{rp(totals.dr)}</span>
              <span className="num">{rp(totals.cr)}</span>
              <span />
            </div>
          </div>
        </div>

        <div className="br-modal-ft">
          <button type="button" className="md-btn outline neutral" disabled={!!problem} onClick={() => onSave(next)}>Save as draft</button>
          <span className={problem ? "br-problem" : "br-note-ok"}>{problem || ""}</span>
          <button type="button" className="md-btn outline neutral" onClick={onClose}>Cancel</button>
          <button type="button" className="md-btn primary" disabled={!!problem || !canPost} title={canPost ? undefined : "Needs the Reconcile bank permission"} onClick={() => onPost(next)}>
            Submit for Review
          </button>
        </div>
      </div>
    </div>
  );
}
