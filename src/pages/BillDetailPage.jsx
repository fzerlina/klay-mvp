import { Fragment, useMemo, useState, useRef } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { VENDORS } from "../data/seed/vendors";
import { useBills } from "../state/BillsContext";
import { useVendors } from "../state/VendorsContext";
import { useAssets } from "../state/AssetsContext";
import { ASSET_CATEGORIES } from "../data/seed/fixedAssets";
import { usePayments, PAYMENT_STATUS_META } from "../state/PaymentsContext";
import { useJournalEntries } from "../state/JournalEntriesContext";
import { formatRupiah, formatRupiahExact, formatDateEn, initials } from "../lib/format";
import {
  workflowStatus,
  statusCause,
  STATUS_LABEL,
  overrideOf,
  isApPeriodLocked,
  billPeriod,
} from "../lib/billStatus";
import { useClosePeriod } from "../state/ClosePeriodContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { LEVELS } from "../data/seed/roles";
import {
  computeFieldConfidence,
  computeReviewBrief,
  anomalyIndexesForField,
  FIELD_LABELS,
} from "../lib/billConfidence";
import { previewJournalLines, buildJournalEntry } from "../lib/billJournalPreview";
import { billFlags, canPost, SEVERITY } from "../lib/reviewWorkflow";
import RecordPaymentModal from "../components/RecordPaymentModal";
import { buildAgingLines } from "../lib/apAging";
import { makeFlagger, releaseState, FLAG_TIERS } from "../lib/paymentFlags";
import { REQ_META, gatesRelease, payModeFor, paymentActionFor, paymentStatusOf } from "../lib/paymentStage";
import { PAYMENT_METHOD_BY_KEY, auditTextFor, breakdownTotal, describeBreakdown, remainingWithholding, withheldTax, withholdingAccount } from "../lib/paymentBreakdown";
import { bankAccountById } from "../data/seed/bankAccounts";
import { paymentJournalLines } from "../lib/paymentJournal";
import { reconOf, billReconOf } from "../lib/bankRecon";
import { useBankRecon } from "../state/BankReconContext";
import { TODAY } from "../lib/clock";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { poCheckForBill } from "../lib/purchaseOrders";
import PurchaseOrderDocument from "../components/PurchaseOrderDocument";
import PoMatchRow from "../components/PoMatchRow";
import { matchBill } from "../lib/poMatching";
import "./modules.css";
import "./invoice-create.css";
import "./bill-detail.css";
import "./bill-detail-prod.css";

// ─── Labels ─────────────────────────────────────────────────────────────────

const GRN_LABEL      = { matched: "Matched", pending: "Pending", mismatch: "Mismatch" };
// Production amounts: IDR with two decimals ("91.963.500,00").
const fmt2 = (n) => Number(n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Payment / request tones → production pill tones.
const PAY_PILL = { muted: "draft", unpaid: "draft", partial: "review", warn: "review", success: "posted", paid: "posted", info: "approved", approved: "approved", action: "approved" };
const PAY_LABEL      = { paid: "Paid", unpaid: "Unpaid", overdue: "Overdue" };

// Payment request status — the workflow axis (posted bills only). Distinct from
// Payment status: Unpaid / Partial / Paid.
// ─── Payment tab — recorded payments ────────────────────────────────────────
// Money that actually moved, and nothing else. Requests, approvals and returns
// used to share this table, which made a bill look like it had been paid four
// times when it had been paid once: three of those rows were somebody pressing
// a button, and they each carried the full outstanding balance as their
// "amount", so the column did not add up to anything. Those events are workflow
// state — the request axis shows where a bill sits, and the audit trail records
// who moved it — so this tab answers only "what has been paid off, and what is
// left".
//
// Each row carries the five things asked of a payment after the fact: when it
// was recorded, how it was paid, how much, who recorded it, and whether the
// bank has confirmed it. That last one is a THIRD axis (lib/bankRecon.js) and
// is kept visibly apart from the other two — "Paid" is a statement about our
// payable, "Reconciled" is a statement about the bank, and neither implies the
// other. It is also why neither axis is allowed to say "settled".
function PaymentTab({ bill, detail }) {
  const navigate = useNavigate();
  const { resolutions } = useBankRecon();
  const { reviewUnapproved } = usePayments();
  const { user, hasCapability } = useCurrentUser();
  const canReview = hasCapability("ap.payment.authorize");
  const isPosted = !!bill.je_number || workflowStatus(bill) === "POSTED" || workflowStatus(bill) === "PAID";
  const total = bill.total || 0;
  const remaining = bill.sisa != null ? bill.sisa : total;
  const paid = Math.max(0, total - remaining);

  // Recorded payments, newest work last so the running balance reads downward.
  // `detail.history` is the structured record and is preferred wherever it
  // exists; the audit trail is the fallback for bills that arrived already paid
  // in the seed. Never both — recording a payment writes to each, so merging
  // them would count every in-session payment twice.
  const payments = useMemo(() => {
    const history = detail?.history || [];
    if (history.length > 0) {
      return history.map((h, i) => ({
        key: `h${i}`,
        at: h.at,
        amount: h.cleared,
        by: h.by,
        detail: describeBreakdown(h.breakdown, { omit: [withholdingAccount()] }),
        method: PAYMENT_METHOD_BY_KEY[h.breakdown?.method]?.label || null,
        source: bankAccountById(h.breakdown?.sourceAccountId)?.name || null,
        ref: h.breakdown?.giroNumber || null,
        withheld: withheldTax(h.breakdown),
        jeNumber: h.je_number || null,
        // Recorded from the bank statement (bank reconciliation's Quick draft)
        // without an approval — until a payment approver has looked at it.
        unapproved: h.unapproved ? { index: i, reviewed: h.reviewed || null } : null,
        recon: reconOf({ ...h, billId: bill.id, index: i }, resolutions),
        journal: paymentJournalLines(h.breakdown, { vendorName: bill.vendorName }),
      }));
    }
    // Seeded payments carry prose, not a breakdown, so there is nothing to
    // derive an entry from — those rows do not expand rather than showing a
    // journal that was reverse-engineered from a sentence. They cannot be
    // reconciled either, for the same reason: there is no account to check a
    // statement against.
    return (bill.audit || [])
      .filter((a) => a.type === "paid")
      .map((a, i) => ({
        key: `a${i}`, at: a.date, time: a.time, amount: null, by: a.by, withheld: 0,
        detail: a.action, method: null, jeNumber: null, recon: reconOf({ at: a.date }), journal: null,
      }));
  }, [detail, bill.audit, bill.vendorName, bill.id, resolutions]);

  const [openRow, setOpenRow] = useState(null);

  // The ledger balance is the authority on how much is paid off, not this
  // table. A bill can arrive part-paid with no rows behind it — the seed does
  // exactly that — so rather than let the rows quietly disagree with the
  // balance, the unexplained difference gets a line of its own.
  const rowsTotal = payments.reduce((s, p) => s + (p.amount || 0), 0);
  const opening = payments.every((p) => p.amount != null) ? Math.max(0, paid - rowsTotal) : 0;

  // Balance after each payment, worked backwards from the live remaining so the
  // last row always lands on the number in the header.
  const after = [];
  let running = remaining;
  for (let i = payments.length - 1; i >= 0; i -= 1) {
    after[i] = running;
    running += payments[i].amount || 0;
  }

  return (
    <div className="drawer-section">
      <div className="drawer-section-title">Payments</div>

      <div className="bd-pay-summary">
        <div className="bd-pay-stat">
          <span className="bd-pay-stat-lbl">Bill total</span>
          <strong className="bd-pay-stat-val">{formatRupiah(total)}</strong>
        </div>
        <div className="bd-pay-stat">
          <span className="bd-pay-stat-lbl">Paid</span>
          <strong className="bd-pay-stat-val paid">{formatRupiahExact(paid)}</strong>
        </div>
        <div className="bd-pay-stat">
          <span className="bd-pay-stat-lbl">Remaining</span>
          <strong className={`bd-pay-stat-val${remaining > 0 ? " open" : ""}`}>{formatRupiahExact(remaining)}</strong>
        </div>
      </div>

      <table className="bd-pay-table">
        <thead>
          <tr>
            <th>Recorded</th>
            <th>Method</th>
            <th className="r">Amount</th>
            <th>By</th>
            <th>Bank recon</th>
          </tr>
        </thead>
        <tbody>
          {opening > 0 && (
            <tr className="bd-pay-opening">
              <td className="bd-pay-date">—</td>
              <td>
                <div className="bd-pay-what">Opening position</div>
                <div className="bd-pay-sub">Already part-paid when this bill entered Klay — no payment record behind it.</div>
              </td>
              <td className="r bd-pay-amt">
                {formatRupiah(opening)}
                <div className="bd-pay-left">{formatRupiah(total - opening)} left</div>
              </td>
              <td className="bd-pay-by">—</td>
              <td className="bd-pay-recon">—</td>
            </tr>
          )}
          {payments.length === 0 && opening === 0 ? (
            <tr>
              <td colSpan={5} className="bd-pay-empty">
                No payments recorded yet.{!isPosted && " Payment starts once the bill is posted to the GL."}
              </td>
            </tr>
          ) : (
            payments.map((p, i) => {
              const expandable = !!p.journal?.lines.length;
              const open = openRow === p.key;
              return (
                <Fragment key={p.key}>
                  <tr
                    className={`${expandable ? "bd-pay-rowx" : ""}${open ? " open" : ""}`}
                    onClick={expandable ? () => setOpenRow(open ? null : p.key) : undefined}
                  >
                    <td className="bd-pay-date">{formatDateEn(p.at)}{p.time ? ` · ${p.time}` : ""}</td>
                    <td>
                      <div className="bd-pay-what">
                        {expandable && <span className={`bd-pay-caret${open ? " open" : ""}`} aria-hidden>▸</span>}
                        {p.method || "Payment recorded"}
                      </div>
                      {/* The account it came out of belongs with the method rather
                          than in a column of its own: it is read when you are
                          already asking how this one was paid. */}
                      {(p.source || p.ref) && (
                        <div className="bd-pay-sub">{[p.source, p.ref].filter(Boolean).join(" · ")}</div>
                      )}
                      {p.detail && <div className="bd-pay-sub">{p.detail}</div>}
                      {p.unapproved && (
                        <div className="bd-pay-unapproved">
                          {p.unapproved.reviewed
                            ? <>Paid without approval · reviewed by {p.unapproved.reviewed.by}</>
                            : <>Paid without approval — recorded from the bank statement.</>}
                          {!p.unapproved.reviewed && canReview && (
                            <button type="button" className="bd-pay-review" onClick={(e) => { e.stopPropagation(); reviewUnapproved(bill.id, p.unapproved.index, user.name); }}>
                              Mark reviewed
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="r bd-pay-amt">
                      {p.amount != null ? formatRupiah(p.amount) : "—"}
                      {/* The amount is what this payment CLEARED, which is not
                          what left the bank: withholding relieves the payable
                          without reaching the vendor, and creates a bukti potong
                          to issue. Named here rather than left to the grey
                          deduction line, and worded as the Payment list words
                          it. */}
                      {p.withheld > 0 && (
                        <div className="bd-pay-split">{formatRupiahExact(p.withheld)} withheld</div>
                      )}
                      {/* What this payment left behind, under the amount rather
                          than in a column of its own: six columns do not fit the
                          drawer, and the balance is only ever read against the
                          payment that moved it. */}
                      {p.amount != null && <div className="bd-pay-left">{formatRupiahExact(after[i])} left</div>}
                    </td>
                    <td className="bd-pay-by">{p.by || "—"}</td>
                    <td className="bd-pay-recon">
                      {/* Why, not just what: a "not yet" that names the cut-off it
                          fell outside can be checked; a bare pill has to be trusted. */}
                      <span className={`bd-recon-pill ${p.recon.tone}`} title={p.recon.why}>{p.recon.label}</span>
                    </td>
                  </tr>
                  {open && (
                    <tr className="bd-pay-je-row">
                      <td colSpan={5}>
                        <PaymentJournal
                          journal={p.journal}
                          jeNumber={p.jeNumber}
                          recon={p.recon}
                          onOpenLine={(idx) => navigate(`/journal-entry?je=${encodeURIComponent(p.jeNumber)}${idx == null ? "" : `&line=${idx}`}`)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

// The GL entry behind one payment. Debits and credits in one column each, the
// way a journal is read, with the account code carried so it can be checked
// against the chart rather than taken on trust. A line the derivation is not
// sure about says why on the line itself — a warning in a summary somewhere
// else is a warning nobody connects to the number it is about.
//
// Every line is a shortcut into the Journal Entry page at that exact line.
// Recording a payment writes a real entry to the ledger rather than computing
// one for this table, so there is a numbered line to arrive at.
function PaymentJournal({ journal, jeNumber, recon, onOpenLine }) {
  const { lines, totalDr, totalCr, balanced } = journal;
  return (
    <div className="bd-je">
      <div className="bd-je-head">
        <span className="bd-je-title">Journal entry</span>
        {jeNumber && (
          <button type="button" className="bd-je-link" onClick={() => onOpenLine(null)}>
            {jeNumber} <span aria-hidden>→</span>
          </button>
        )}
        {recon?.why && <span className="bd-je-recon">{recon.why}</span>}
      </div>
      <table className="bd-je-table">
        <thead>
          <tr>
            <th>Account</th>
            <th>Description</th>
            <th className="r">Debit</th>
            <th className="r">Credit</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} className={l.flag ? "flagged" : ""}>
              <td>
                {jeNumber ? (
                  <button
                    type="button"
                    className="bd-je-code as-link"
                    title={`Open this line in ${jeNumber}`}
                    onClick={() => onOpenLine(i)}
                  >{l.account_code} <span aria-hidden>→</span></button>
                ) : (
                  <span className="bd-je-code">{l.account_code}</span>
                )}
                <span className="bd-je-name">{l.account_name}</span>
              </td>
              <td>
                <div className="bd-je-desc">{l.description}</div>
                {l.flag && <div className="bd-je-flag">{l.flag}</div>}
              </td>
              <td className="r bd-je-amt">{l.side === "DR" ? formatRupiahExact(l.amount) : ""}</td>
              <td className="r bd-je-amt">{l.side === "CR" ? formatRupiahExact(l.amount) : ""}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className={balanced ? "" : "unbalanced"}>
            <td colSpan={2}>{balanced ? "Balanced" : "Does not balance — this entry would be rejected"}</td>
            <td className="r bd-je-amt">{formatRupiahExact(totalDr)}</td>
            <td className="r bd-je-amt">{formatRupiahExact(totalCr)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ─── Per-action permission tiers ─────────────────────────────────────────────
// AP gating is two-tier (matches the permission matrix): "transact" covers data
// prep the AP clerk owns (submit/edit/delete/cancel a bill), while "approve+post"
// covers the decision & money moves only the Finance Manager makes (approve,
// record payment, holds, reverts). Actions not listed are view-only (View GL,
// receipts, comments) and need just the module's view level. Used by ActionBar.
const AP_ACTION_LEVEL = {
  "Approve":           "approve+post",
  "Post":              "post",
  "Put on hold":       "approve+post",
  "Return to AP":      "approve+post",
  "Release hold":      "approve+post",
  "Revert to review":  "approve+post",
  "Revert to unpaid":  "approve+post",
  "Submit for review": "transact",
  "Edit":              "transact",
  "Delete":            "transact",
  "Cancel bill":       "transact",
};

// Payment actions follow the payment stage a persona works (lib/paymentStage.js),
// not the AP read/transact/approve ladder. paymentActionFor() has already
// checked it, so these must not be re-checked against an AP level.
const PAYMENT_ACTION_LABELS = new Set(["Request payment", "Approve payment", "Record payment", "Return"]);

// ─── Review Brief ───────────────────────────────────────────────────────────
// PRD: a plain-language summary of what requires attention appears at the top
// of the page, above the status bar. Format: "[N] field(s) need your
// attention: [field name] ([reason]), …" Computed from the set of YELLOW/RED
// fields at page load; will update in real time as the FM resolves them
// (Phase J wires field editing).

function ReviewBrief({ brief }) {
  if (!brief) return null;
  if (brief.tone === "ok") {
    return (
      <div className="bd-brief bd-brief-ok">
        <div className="bd-brief-icon" aria-hidden>
          <svg viewBox="0 0 12 12"><polyline points="2.5 6 5 8.5 9.5 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </div>
        <div className="bd-brief-msg">{brief.message}</div>
      </div>
    );
  }
  return (
    <div className={`bd-brief bd-brief-${brief.tone}`}>
      <div className="bd-brief-icon" aria-hidden>!</div>
      <div className="bd-brief-body">
        <div className="bd-brief-msg">{brief.message}</div>
        <ul className="bd-brief-list">
          {brief.fields.slice(0, 4).map((f, i) => (
            <li key={i} className={`bd-brief-item bd-brief-item-${f.visual_state.toLowerCase()}`}>
              <span className="bd-brief-item-lbl">{f.label}</span>
              <span className="bd-brief-item-sep">—</span>
              <span className="bd-brief-item-reason">{f.reason}</span>
            </li>
          ))}
          {brief.fields.length > 4 && (
            <li className="bd-brief-more">+ {brief.fields.length - 4} more</li>
          )}
        </ul>
      </div>
    </div>
  );
}

// ─── Field Row ──────────────────────────────────────────────────────────────
// A drawer-row for a bill field. When the field carries a YELLOW/RED confidence
// state the row gets a faint background tint and delegates the inline reason +
// "Review" edit affordance to <FlaggedNote>. GREEN/BLUE/manual fields render as
// a plain row. Editing is gated by canEdit (AP "transact"): non-editors still
// see the reason, just no Review button. MVP dropped the per-field confidence
// dot + hover tooltip — the tint + inline reason carry the signal.

// Row-class helper: tints a row YELLOW/RED when its field carries a flagged
// confidence state. GREEN/BLUE/manual add no class.
function confidenceRowClass(confidence) {
  const vs = confidence?.visual_state;
  return (vs === "YELLOW" || vs === "RED") ? ` bd-field-${vs.toLowerCase()}` : "";
}

// Visible exception note for a flagged (YELLOW/RED) field: states what's wrong
// AND — when an onSave is supplied — offers the "Review" CTA that opens an
// inline editor. Saving corrects the value and clears the field's anomalies,
// flipping it back to GREEN. This is the single inline-edit affordance shared
// by FieldRow and every other row (Total / RefRow / RateRow). Non-flagged
// fields render nothing.
function FlaggedNote({ confidence, rawValue, inputType, parser, onSave }) {
  const vs = confidence?.visual_state;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  if (vs !== "YELLOW" && vs !== "RED") return null;
  const startReview = () => { setDraft(rawValue == null ? "" : String(rawValue)); setEditing(true); };
  const commit = () => {
    if (!onSave) { setEditing(false); return; }
    const parsed = parser ? parser(draft) : draft;
    if (parsed === "" || parsed == null) { setEditing(false); return; }
    onSave(parsed);
    setEditing(false);
  };
  return (
    <div className="bd-field-flag">
      <div className="bd-rule-note">{confidence.explanation}</div>
      {onSave && (editing ? (
        <div className="bd-field-edit">
          <input
            type={inputType || "text"}
            className="bd-field-input"
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEditing(false); }}
          />
          <button type="button" className="bd-field-edit-btn save" onClick={commit}>Save</button>
          <button type="button" className="bd-field-edit-btn cancel" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      ) : (
        <div className="bd-field-actions">
          <button type="button" className="bd-field-action edit" onClick={startReview}>
            <svg viewBox="0 0 12 12" aria-hidden><path d="M2 10h2l5.5-5.5-2-2L2 8v2zM8.5 2L10 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
            Edit
          </button>
        </div>
      ))}
    </div>
  );
}

// ─── GL Journal Entry Preview ───────────────────────────────────────────────
// PRD: a collapsible section below the tax summary shows the full DR/CR
// entries the bill will write to the GL on posting. Read-only — the FM edits
// the bill fields above and the preview updates. Phase E surfaces the
// derivation rule per line ("Mapped from CoA: 6-3100 (rule: bill item
// category)" / "PPh 23 at 2% withheld: service invoice" / etc) so the FM can see
// not just what will post but why.

function JournalEntryPreview({ bill, vendor, onViewPostedJe }) {
  const { lines, totalDr, totalCr, balanced, anyFlag } = previewJournalLines(bill, vendor);
  const isPosted = !!bill.je_number;
  const amt = (n) => (n ? fmt2(n) : "-");
  return (
    <section className="bdx-card">
      <div className="bdx-card-head">
        <div>
          <h2 className="bdx-card-title">{isPosted ? "Posted to General Ledger" : "Journal Entry Preview"}</h2>
          {isPosted && (
            <div className="bdx-card-sub">
              <span className="bd-mono">{bill.je_number}</span>
              {bill.je_posted_date && <> · posted {formatDateEn(bill.je_posted_date)}</>}
            </div>
          )}
        </div>
        <div className="bdx-card-head-acts">
          {anyFlag && !isPosted && <span className="bdx-pill review" title="One or more lines were generated with low confidence">Check lines</span>}
          {!isPosted && <span className={`bdx-pill ${balanced ? "posted" : "hold"} lg`}>{balanced ? "Balanced" : "Out of balance"}</span>}
          {isPosted && onViewPostedJe && <button type="button" className="bdx-btn outline sm" onClick={onViewPostedJe}>View in GL</button>}
        </div>
      </div>
      <div className="bdx-table-box">
        <table className="bdx-table">
          <thead>
            <tr>
              <th>Account</th>
              <th className="r">Debit (IDR)</th>
              <th className="r">Credit (IDR)</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, i) => (
              <tr key={i} className={line.flag ? `bdx-je-flag-${line.flag.toLowerCase()}` : ""} title={line.rule || undefined}>
                <td>
                  <span className="mono">{line.account_code}</span>
                  <span className="bdx-je-dot" aria-hidden>•</span>
                  {line.account_name}
                  {line.flag && <div className="bd-rule-note">{line.rule}</div>}
                </td>
                <td className="r mono">{line.side === "DR" ? amt(line.amount) : "-"}</td>
                <td className="r mono">{line.side === "CR" ? amt(line.amount) : "-"}</td>
              </tr>
            ))}
            <tr className="bdx-table-total">
              <td>TOTAL</td>
              <td className="r mono">{fmt2(totalDr)}</td>
              <td className="r mono">{fmt2(totalCr)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ─── Status Stepper ─────────────────────────────────────────────────────────
// PRD: a stepped indicator showing where the bill is in the review/approval
// pipeline. Pre-posting (Draft → Pending Review → Approved → Posted) flips to
// the payment lifecycle after posting (Unpaid → Requested → Approved → Partial
// → Paid). ON_HOLD is a paused status "off the happy path" — the stepper
// highlights its underlying approval stage and the hold reason lives in the
// "What needs your attention" list. Returned (REVIEW) and Period-locked
// (BLOCKING) are exceptions in that list, not lifecycle steps.

function StatusStepper({ bill, paymentStage = "unpaid", requestStage = "notyet", reviewOnly = false }) {
  const ws = workflowStatus(bill);

  // ON_HOLD is the one non-lifecycle status the stepper handles: it maps to the
  // bill's underlying approval stage so the stepper still reads correctly.
  const isBranchState = ws === "ON_HOLD";

  // Two lifecycles. The pre-posting stepper (Draft → Pending Review → Approved
  // → Posted) stays in view through APPROVED ("ready to post") and only flips
  // to the payment stepper once the bill is actually posted to the GL.
  const isPostApproval = !reviewOnly && (ws === "POSTED" || ws === "PAID");
  const allDone = reviewOnly && (ws === "POSTED" || ws === "PAID");

  let steps;
  let activeKey;

  if (isPostApproval) {
    // The REQUEST cycle, not a single march to Paid. Recording a payment ends
    // a cycle and returns the bill to "No request", so the first three nodes
    // repeat for as long as a balance is open — a partly paid bill sits back at
    // the start with a Partial badge beside the stepper. Paid is the only
    // terminal node, and it belongs to the other axis.
    //
    // The three request labels come from REQ_META rather than being spelled out
    // again here: this stepper and the Payment list name the same three stages,
    // and when each held its own copy they drifted.
    steps = [
      ...Object.entries(REQ_META).map(([key, m]) => ({ key, label: m.label })),
      { key: "paid", label: "Paid" },
    ];
    activeKey = paymentStage === "paid" ? "paid" : (requestStage || "notyet");
  } else {
    // Review lifecycle — the happy path only. Returned / Period-locked are
    // exceptions surfaced in the attention list, not steps here.
    steps = [
      { key: "DRAFT",          label: "Draft" },
      { key: "PENDING_REVIEW", label: "Pending Review" },
      { key: "APPROVED",       label: "Approved" },
      { key: "POSTED",         label: "Posted" },
    ];
    // ON_HOLD isn't a lifecycle step — highlight the underlying approval stage
    // instead so the stepper still reads correctly.
    const approvalToStep = { draft: "DRAFT", review: "PENDING_REVIEW", approved: bill.je_number ? "POSTED" : "APPROVED" };
    activeKey = isBranchState ? (approvalToStep[bill.approval] || "DRAFT") : ws;
  }

  const activeIdx = allDone ? steps.length : steps.findIndex((s) => s.key === activeKey);

  return (
    <div className="bd-stepper-wrap">
      <ol className="bd-stepper">
        {steps.map((s, i) => {
          const state =
            i < activeIdx ? "done" :
            i === activeIdx ? "active" :
            "pending";
          return (
            <li key={s.key} className={`bd-step bd-step-${state}`}>
              <div className="bd-step-dot">
                {state === "done" ? (
                  <svg viewBox="0 0 12 12" aria-hidden><polyline points="2 6 5 9 10 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                ) : (
                  <span className="bd-step-num">{i + 1}</span>
                )}
              </div>
              <div className="bd-step-lbl">{s.label}</div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ─── Source Documents (left panel) ──────────────────────────────────────────
// The left panel shows the vendor invoice by default but is switchable: the
// reference rows on the right (PO / GRN / Contract) and a
// segmented control in the toolbar swap in the matching source document.
// Each is an HTML mock rendered from bill + vendor data — faithful enough that
// the FM can compare the form on the right against the "scanned" source.

const KLAY_NPWP = "01.234.567.8-901.000";
const KLAY_ADDRESS = "Jl. Sudirman Kav. 52, Jakarta 12190";

// MVP source documents: Invoice, PO. GRN and Contract mocks are deferred —
// their reference numbers still show as read-only rows, but the rendered
// document views aren't part of the MVP cut.
const DOC_DEFS = [
  { key: "invoice",  label: "Vendor Invoice", file: "invoice.pdf" },
  { key: "po",       label: "Purchase Order", file: "purchase-order.pdf" },
];

// Which source documents exist for this bill — drives both the switcher and
// whether a given reference row is clickable.
function availableDocs(bill) {
  const has = {
    invoice:  true,
    po:       bill.poNo && bill.poNo !== "—",
  };
  return DOC_DEFS.filter((d) => has[d.key]);
}

// Production Document Preview: title, a ⋮ menu (Download), close, and one tab
// per file (invoice.pdf / purchase-order.pdf).
function SourcePanel({ bill, vendor, docView, setDocView, onDownload, onClose }) {
  const docs = availableDocs(bill);
  const active = docs.some((d) => d.key === docView) ? docView : "invoice";
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="bdx-preview-inner">
      <div className="bdx-preview-head">
        <h2 className="bdx-preview-title">Document Preview</h2>
        <div className="bdx-preview-tools">
          <div className="bdx-preview-menu-wrap">
            <button type="button" className="bdx-icon-btn" aria-label="Document actions" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
              <svg viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="3.5" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="8" cy="12.5" r="1.2"/></svg>
            </button>
            {menuOpen && (
              <div className="bdx-preview-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onDownload(); }}>Download PDF</button>
              </div>
            )}
          </div>
          {onClose && (
            <button type="button" className="bdx-icon-btn" aria-label="Close document preview" onClick={onClose}>
              <svg viewBox="0 0 16 16" aria-hidden><path d="M4 4l8 8M12 4l-8 8"/></svg>
            </button>
          )}
        </div>
      </div>
      <div className="bdx-preview-tabs" role="tablist">
        {docs.map((d) => (
          <button
            key={d.key}
            type="button"
            role="tab"
            aria-selected={active === d.key}
            className={`bdx-preview-tab${active === d.key ? " active" : ""}`}
            onClick={() => setDocView(d.key)}
          >
            {d.file}
          </button>
        ))}
      </div>
      <div className="ap-doc-host bdx-preview-doc">
        {active === "invoice" && <SourceInvoice bill={bill} vendor={vendor} />}
        {active === "po"      && <SourcePO      bill={bill} vendor={vendor} />}
      </div>
    </div>
  );
}

function SourceInvoice({ bill, vendor }) {
  return (
    <div className="a4-doc">
      <div className="a4-head2">
        <div className="a4-brand">
          <div className="a4-brand-name">{vendor?.name || bill.vendorName}</div>
          <div className="a4-brand-tag">Invoice from vendor</div>
        </div>
        <div className="a4-head-meta">
          <div className="a4-head-row"><span className="a4-head-lbl">Invoice</span><span className="a4-head-val">{bill.invNo && bill.invNo !== "—" ? bill.invNo : "—"}</span></div>
          <div className="a4-head-row"><span className="a4-head-lbl">Date</span><span className="a4-head-val">{formatDateEn(bill.date)}</span></div>
          <div className="a4-head-row"><span className="a4-head-lbl">Due</span><span className="a4-head-val">{formatDateEn(bill.due)}</span></div>
          {bill.poNo && bill.poNo !== "—" && <div className="a4-head-row"><span className="a4-head-lbl">PO</span><span className="a4-head-val">{bill.poNo}</span></div>}
        </div>
      </div>

      <div className="a4-addr-grid">
        <div className="a4-addr">
          <div className="a4-addr-lbl">FROM VENDOR</div>
          <div className="a4-addr-name">{vendor?.name || bill.vendorName}</div>
          {vendor?.address && <div className="a4-addr-line">{vendor.address}</div>}
          {vendor?.tax_id && <div className="a4-addr-line">NPWP {vendor.tax_id}</div>}
        </div>
        <div className="a4-addr">
          <div className="a4-addr-lbl">BILL TO</div>
          <div className="a4-addr-name">PT Klay Indonesia</div>
          <div className="a4-addr-line">{KLAY_ADDRESS}</div>
          <div className="a4-addr-line">NPWP {KLAY_NPWP}</div>
        </div>
        <div className="a4-addr">
          <div className="a4-addr-lbl">TERMS</div>
          <div className="a4-addr-name">{vendor?.payment_terms || "—"}</div>
          <div className="a4-addr-line a4-addr-muted">Payment via bank transfer</div>
          {vendor?.banks?.[0] && (
            <>
              <div className="a4-addr-line" style={{ marginTop: 6 }}>{vendor.banks[0].name} {vendor.banks[0].acc}</div>
              <div className="a4-addr-line">a/n {vendor.banks[0].holder}</div>
            </>
          )}
        </div>
      </div>

      <div className="a4-items2">
        <table>
          <thead>
            <tr>
              <th className="a4-item-num">ITEM</th>
              <th>DESCRIPTION</th>
              <th className="r">QTY</th>
              <th className="r">PRICE</th>
              <th className="r">SUBTOTAL</th>
            </tr>
          </thead>
          <tbody>
            {bill.items.map((item, i) => (
              <tr key={i}>
                <td className="a4-item-num">{String(i + 1).padStart(2, "0")}</td>
                <td><div className="a4-item-name">{item.desc}</div></td>
                <td className="r mono">{item.qty.toLocaleString("id-ID")}</td>
                <td className="r mono">{item.price.toLocaleString("id-ID")}</td>
                <td className="r mono">{item.subtotal.toLocaleString("id-ID")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="a4-total">
        <div className="a4-tb">
          <div className="a4-tr"><span className="lbl">DPP</span><span className="val">{bill.dpp.toLocaleString("id-ID")}</span></div>
          {bill.ppn > 0 && <div className="a4-tr"><span className="lbl">PPN {Math.round((bill.ppnRate || 0) * 100)}%</span><span className="val">{bill.ppn.toLocaleString("id-ID")}</span></div>}
          <div className="a4-tr grand"><span className="lbl">Total</span><span className="val">Rp {bill.total.toLocaleString("id-ID")}</span></div>
          {bill.pph23 > 0 && (
            <>
              <div className="a4-tr"><span className="lbl">PPh 23 (potongan)</span><span className="val">− {bill.pph23.toLocaleString("id-ID")}</span></div>
              <div className="a4-tr grand"><span className="lbl">Net payable</span><span className="val">Rp {(bill.total - bill.pph23).toLocaleString("id-ID")}</span></div>
            </>
          )}
        </div>
      </div>

      <div className="a4-notes">
        <div className="a4-notes-lbl">NOTES</div>
        <div className="a4-notes-body">
          {bill.keterangan
            ? bill.keterangan
            : <span className="a4-notes-empty">Please pay before the due date. Include the invoice number in the bank transfer description.</span>}
        </div>
      </div>

      <div className="a4-footer">
        {vendor?.email || "—"}{vendor?.phone ? " · " + vendor.phone : ""}
      </div>
    </div>
  );
}

// ── Purchase Order ────────────────────────────────────────────────────────
function SourcePO({ bill, vendor }) {
  // A PO raised in Klay prints as itself (8 Dec 2026); older bills that only
  // carry a PO number keep the reconstructed mock below.
  const { poByNo } = usePurchaseOrders();
  const po = poByNo(bill.poNo);
  if (po) return <PurchaseOrderDocument po={po} vendor={vendor} status={po.status} lang="en" />;
  return (
    <div className="a4-doc">
      <div className="a4-head2">
        <div className="a4-brand">
          <div className="a4-brand-name">PT Klay Indonesia</div>
          <div className="a4-brand-tag">Purchase Order</div>
        </div>
        <div className="a4-head-meta">
          <div className="a4-head-row"><span className="a4-head-lbl">PO No.</span><span className="a4-head-val">{bill.poNo}</span></div>
          <div className="a4-head-row"><span className="a4-head-lbl">Date</span><span className="a4-head-val">{formatDateEn(bill.date)}</span></div>
          <div className="a4-head-row"><span className="a4-head-lbl">Status</span><span className="a4-head-val">Approved</span></div>
        </div>
      </div>

      <div className="a4-addr-grid">
        <div className="a4-addr">
          <div className="a4-addr-lbl">SUPPLIER</div>
          <div className="a4-addr-name">{vendor?.name || bill.vendorName}</div>
          {vendor?.address && <div className="a4-addr-line">{vendor.address}</div>}
          {vendor?.tax_id && <div className="a4-addr-line">NPWP {vendor.tax_id}</div>}
        </div>
        <div className="a4-addr">
          <div className="a4-addr-lbl">SHIP TO</div>
          <div className="a4-addr-name">PT Klay Indonesia</div>
          <div className="a4-addr-line">{KLAY_ADDRESS}</div>
          <div className="a4-addr-line">NPWP {KLAY_NPWP}</div>
        </div>
        <div className="a4-addr">
          <div className="a4-addr-lbl">TERMS</div>
          <div className="a4-addr-name">{vendor?.payment_terms || "—"}</div>
          <div className="a4-addr-line a4-addr-muted">Issued by Procurement</div>
        </div>
      </div>

      <div className="a4-items2">
        <table>
          <thead>
            <tr>
              <th className="a4-item-num">ITEM</th>
              <th>DESCRIPTION</th>
              <th className="r">QTY</th>
              <th className="r">UNIT PRICE</th>
              <th className="r">AMOUNT</th>
            </tr>
          </thead>
          <tbody>
            {bill.items.map((item, i) => (
              <tr key={i}>
                <td className="a4-item-num">{String(i + 1).padStart(2, "0")}</td>
                <td><div className="a4-item-name">{item.desc}</div></td>
                <td className="r mono">{item.qty.toLocaleString("id-ID")}</td>
                <td className="r mono">{item.price.toLocaleString("id-ID")}</td>
                <td className="r mono">{item.subtotal.toLocaleString("id-ID")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="a4-total">
        <div className="a4-tb">
          <div className="a4-tr"><span className="lbl">Subtotal (DPP)</span><span className="val">{bill.dpp.toLocaleString("id-ID")}</span></div>
          <div className="a4-tr grand"><span className="lbl">PO Total</span><span className="val">Rp {bill.dpp.toLocaleString("id-ID")}</span></div>
        </div>
      </div>

      <div className="a4-notes">
        <div className="a4-notes-lbl">AUTHORIZED BY</div>
        <div className="a4-notes-body">Procurement · PT Klay Indonesia</div>
      </div>

      <div className="a4-footer">This purchase order is issued subject to Klay standard procurement terms.</div>
    </div>
  );
}


// ─── Action bar ─────────────────────────────────────────────────────────────
// Same status-aware shape as the drawer footer it replaces. The action set
// adapts to workflow_status so the FM / AP Staff always see the relevant next
// step. Phase C will gate Post on flagged-field resolution; Phase G will gate
// it on period-lock status. SoD enforcement is deferred — see the
// "demo: SoD not enforced" note on the left of the bar.

function ActionBar({ bill, onAction, onSecondary, gateReason, periodLocked, lockedPeriodLabel, onReassign, perm, note, createdBy, paymentAction, paymentBlocked }) {
  if (!bill) return null;
  const ws = workflowStatus(bill);
  // Gate the workflow-progressing primary action (Submit / Approve / Post)
  // while open Blocking items remain. Per PRD: "Post is active when all RED
  // filled and all YELLOW confirmed/corrected." Other primaries aren't gated.
  const gateableStates = ws === "DRAFT" || ws === "PENDING_REVIEW" || ws === "RETURNED" || ws === "APPROVED";
  const gated = !!gateReason && gateableStates;
  // Period-lock gate: a closed accounting period blocks posting for everyone;
  // the banner offers Reassign. The banner shows in any state so the reason
  // is always visible; the disable applies where posting is the next step.
  const periodActionGated = !!periodLocked && gateableStates;
  const periodGateReason = periodActionGated
    ? `${lockedPeriodLabel || "Period"} is closed — reassign to current open period to post`
    : null;

  let primary = null;
  let secondaries = [];
  switch (ws) {
    case "DRAFT":          primary = "Submit for review"; secondaries = ["Delete", "Edit"]; break;
    case "PENDING_REVIEW": primary = "Approve";            secondaries = ["Put on hold", "Return to AP", "Edit"]; break;
    case "ON_HOLD":        primary = "Release hold";       secondaries = ["Cancel bill", "Edit"]; break;
    case "APPROVED":       primary = "Post";               secondaries = ["Revert to review", "Edit"]; break;
    // Posted bills hand over to the payment pipeline: the same primary and
    // secondary the Payment list offers this persona at this stage.
    case "POSTED":         primary = paymentAction?.label || null;
                           secondaries = ["View GL entry", paymentAction?.secondary].filter(Boolean); break;
    case "PAID":           primary = null;                 secondaries = ["Revert to unpaid", "View receipt"]; break;
    default:               primary = "Edit";               secondaries = [];
  }

  // Permission-blocked actions are HIDDEN (a role that can never do this
  // shouldn't see a dead button). State blocks — open Blocking items or a
  // closed period — stay visible-but-disabled with the reason on the left.
  const permCheck = (label) => (perm ? perm(label) : { allowed: true });
  const visibleSecondaries = secondaries.filter((label) => permCheck(label).allowed);
  const showPrimary = !!primary && permCheck(primary).allowed;
  const anyDisabled = gated || periodActionGated || !!paymentBlocked;
  const blockMsg = !showPrimary ? null
    : paymentBlocked ? "A release check is blocking this payment — see Payment checks"
    : periodActionGated ? periodGateReason
    : gated ? `Resolve blocking exceptions to ${ws === "DRAFT" ? "submit for review" : ws === "APPROVED" ? "post" : "approve"}`
    : null;

  return (
    <>
      {periodLocked && (
        <div className="bd-period-locked-banner">
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="2.5" y="5.5" width="7" height="5" rx="0.8"/><path d="M4.2 5.5V3.8a1.8 1.8 0 0 1 3.6 0v1.7"/>
          </svg>
          <span>
            <strong>{lockedPeriodLabel} is closed.</strong> This bill's accounting period was locked by the AP close declaration. Reassign to the current open period to continue, or reopen the period from Settings → Period Locking.
          </span>
          {onReassign && (
            <button type="button" className="bd-period-locked-cta" onClick={onReassign}>
              Reassign to current period
            </button>
          )}
        </div>
      )}
      <div className="bdx-bar">
        <div className="bdx-bar-left">
          <span title={note}>Created by {createdBy || "—"}</span>
          {blockMsg && (
            <span className="bdx-bar-block">
              <svg viewBox="0 0 16 16" aria-hidden><path d="M8 2.5l6 10.5H2z"/><path d="M8 6.8v2.8M8 11.4v.1"/></svg>
              {blockMsg}
            </span>
          )}
        </div>
        <div className="bdx-bar-right">
          {visibleSecondaries.map((label) => (
            <button
              key={label}
              type="button"
              className={`bdx-btn outline${label === "Delete" || label === "Cancel bill" ? " danger" : ""}`}
              onClick={() => onSecondary(label)}
            >
              {ACTION_ICON[label]}
              {ACTION_TEXT[label] || label}
            </button>
          ))}
          {showPrimary && (
            <button
              type="button"
              className="bdx-btn primary"
              disabled={anyDisabled}
              title={blockMsg || undefined}
              onClick={() => !anyDisabled && onAction(primary)}
            >
              {ACTION_ICON[primary] || ACTION_ICON._primary}
              {ACTION_TEXT[primary] || primary}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

// Production button wording; the handlers still key on the original labels.
const ACTION_TEXT = {
  "Submit for review": "Submit for Review",
  "Put on hold":       "Put on Hold",
  "Return to AP":      "Return",
  "Release hold":      "Release Hold",
  "Revert to review":  "Revert to Review",
  "Revert to unpaid":  "Revert to Unpaid",
  "Cancel bill":       "Cancel Bill",
  "View GL entry":     "View on General Ledger",
  "View receipt":      "View Receipt",
  "Request payment":   "Request Payment",
  "Approve payment":   "Approve Payment",
  "Record payment":    "Record Payment",
};
const ico = (d) => <svg viewBox="0 0 16 16" aria-hidden>{d}</svg>;
const ACTION_ICON = {
  "Delete":            ico(<><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/><path d="M7 7v4M9 7v4"/></>),
  "Cancel bill":       ico(<><circle cx="8" cy="8" r="5.5"/><path d="M4.2 11.8l7.6-7.6"/></>),
  "Edit":              ico(<><path d="M3 13h2.5L12.5 6 10 3.5 3 10.5z"/><path d="M8.8 4.7l2.5 2.5"/></>),
  "Put on hold":       ico(<><rect x="3.5" y="3" width="3" height="10" rx="1"/><rect x="9.5" y="3" width="3" height="10" rx="1"/></>),
  "Return to AP":      ico(<path d="M6 4L3 7l3 3M3 7h6.5a3.5 3.5 0 010 7H8"/>),
  "Revert to review":  ico(<path d="M6 4L3 7l3 3M3 7h6.5a3.5 3.5 0 010 7H8"/>),
  "Revert to unpaid":  ico(<path d="M6 4L3 7l3 3M3 7h6.5a3.5 3.5 0 010 7H8"/>),
  "View GL entry":     ico(<><path d="M2.5 3.5h4a1.5 1.5 0 011.5 1.5v8a1.5 1.5 0 00-1.5-1.5h-4z"/><path d="M13.5 3.5h-4A1.5 1.5 0 008 5v8a1.5 1.5 0 011.5-1.5h4z"/></>),
  "Submit for review": ico(<path d="M14 2L7 9M14 2l-4.5 12-2.5-5-5-2.5z"/>),
  "Request payment":   ico(<><circle cx="8" cy="8" r="5.5"/><path d="M8 5v6M6 9.5c.3.7 1 1 2 1s1.8-.5 1.8-1.3S9 8 8 8s-1.8-.4-1.8-1.2S7 5.5 8 5.5s1.6.3 1.9 1"/></>),
  _primary:            ico(<path d="M3.5 8.5l3 3 6-7"/>),
};

// ─── Vendor card ─────────────────────────────────────────────────────────────
// Deterministic vendor data the reviewer would otherwise open Vendor Master
// for — PKP status, NPWP, terms, PPh default, bank. Read-only; missing NPWP on
// a PKP vendor and missing terms are flagged in place.
function pphLabel(pph) {
  if (pph === "pph23_2")    return "PPh 23 · 2% (service / sewa)";
  if (pph === "pph23_15")   return "PPh 23 · 15% (dividen / bunga)";
  if (pph === "pph4_final") return "PPh 4(2) Final · 2% (konstruksi)";
  return "None";
}

function VendorCard({ vendor, versionCount, onOpenVendor }) {
  if (!vendor) return null;
  const bank = vendor.banks && vendor.banks[0];
  const lastFour = bank ? bank.acc.replace(/\D/g, "").slice(-4) : null;
  const npwpMissing = vendor.pkp === "PKP" && !vendor.tax_id;
  const termsMissing = !vendor.payment_terms;
  return (
    <section className="bdx-card" data-fx="vendor">
      <h2 className="bdx-card-title">Vendor</h2>
      <div className="bdx-kv-grid">
        <div>
          <KvRow label="Legal Name" value={vendor.legal_name || vendor.name} />
          <KvRow
            label="Vendor Version"
            value={<button type="button" className="bd-ref-link" onClick={onOpenVendor}>v{versionCount || 1}</button>}
            mono
          />
          <KvRow label="PKP Status" value={<span className="bdx-pill draft">{vendor.pkp === "PKP" ? "PKP" : "Non-PKP"}</span>} />
          <KvRow
            label="NPWP/NIK"
            value={vendor.tax_id || "-"}
            mono
            className={npwpMissing ? "bd-field-red" : ""}
            flag={npwpMissing ? <div className="bd-field-flag"><div className="bd-rule-note">Required for a PKP vendor — set it in Vendor Master before posting</div></div> : null}
          />
          <KvRow
            label="Payment Terms"
            value={vendor.payment_terms || "-"}
            className={termsMissing ? "bd-field-yellow" : ""}
            flag={termsMissing ? <div className="bd-field-flag"><div className="bd-rule-note">No payment terms — set them in Vendor Master to track discounts</div></div> : null}
          />
          <KvRow label="PPh Default" value={pphLabel(vendor.pph)} />
        </div>
        <div>
          <KvRow label="Bank" value={bank ? bank.name : "-"} />
          <KvRow label="Account Number" value={lastFour ? `····${lastFour}` : "-"} mono />
          <KvRow label="Account Holder" value={bank ? bank.holder : "-"} />
        </div>
      </div>
    </section>
  );
}

// ─── Review checklist ────────────────────────────────────────────────────────
// The rules-engine flags for this bill (reviewWorkflow.js) with their exit-
// condition actions: "Yes, I have reviewed" acknowledges a REVIEW flag; the
// FM-only "Override" clears an overridable BLOCKING flag (e.g. Tax Omitted with
// an SKB on file). ADVISORY flags are context-only. A bill can't post until its
// blocking flags are fixed (data corrected) or overridden.
// The attention panel — same tiered, foldable fx-panel used on Create Bill, so
// the two surfaces read identically. Items are the merged rules-engine flags +
// field-confidence gaps + the ON_HOLD status item; each maps to a tier by
// severity. CTAs preserve Bill Detail's semantics: Override (FM, overridable
// blocking) / This is correct (acknowledge or confirm) / Fix (jump to the
// Detail tab) / Acknowledge (advisory).
// ─── Needs Your Attention ────────────────────────────────────────────────────
// Production attention list: one card per exception, Blocking → Need Review →
// Advisory, each with its severity pill, what's wrong, and the way out:
//   Resolve   — "this is correct" for a Need Review / Advisory item
//   Override  — FM-only, for an overridable Blocking rule (e.g. Tax Omitted)
//   Locate    — scrolls to the field or card the item is about
// Items are the merged rules-engine flags + field-confidence gaps + the
// ON_HOLD status item; the post gate still counts open Blocking items.
const FX_TIERS = [
  { key: SEVERITY.BLOCKING, cls: "blocking", label: "Blocking" },
  { key: SEVERITY.REVIEW,   cls: "review",   label: "Need Review" },
  { key: SEVERITY.ADVISORY, cls: "advisory", label: "Advisory" },
];
const TIER_OF = Object.fromEntries(FX_TIERS.map((t) => [t.key, t]));
// Where a rule flag points on the page, by its category.
const FX_TARGET = { Vendor: "vendor", Tax: "items", "Transaction risk": "items", Workflow: "info", Documents: "attachments", "Purchase order": "poNo" };

function ReviewChecklist({ items, okMessage, canReview, canOverride, onReviewed, onOverride, onConfirmField, onLocate, canAcceptMatch, onAcceptMatch, onOpenPo }) {
  const [collapsed, setCollapsed] = useState(false);
  const all = [...(items || [])].sort((a, b) => FX_TIERS.findIndex((t) => t.key === a.severity) - FX_TIERS.findIndex((t) => t.key === b.severity));

  if (all.length === 0) {
    if (!okMessage) return null;
    return (
      <div className="bdx-attn-ok">
        <svg viewBox="0 0 12 12" aria-hidden><polyline points="2.5 6 5 8.5 9.5 4" /></svg>
        {okMessage}
      </div>
    );
  }

  const targetOf = (f) => (f.fields && f.fields[0]) || (f.source === "status" ? "info" : FX_TARGET[f.category]) || null;
  const resolveBtn = (onClick) => (
    <button type="button" className="bdx-btn outline sm" onClick={onClick}>
      <svg viewBox="0 0 16 16" aria-hidden><path d="M3.5 8.5l3 3 6-7"/></svg>Resolve
    </button>
  );
  const actions = (f) => {
    if (f.status && f.status !== "open") {
      return <span className="bdx-attn-done">{f.doneLabel || (f.status === "overridden" ? "Overridden" : "Resolved")}</span>;
    }
    if (f.source === "status") return null;
    // PO differences: accepted by a PO approver, or fixed on the PO.
    if (f.source === "match") {
      return (
        <>
          {onOpenPo && <button type="button" className="bdx-btn outline sm" onClick={() => onOpenPo(f.poId)}>Update PO</button>}
          {canAcceptMatch && <button type="button" className="bdx-btn outline sm" onClick={() => onAcceptMatch(f)}>{f.matchKind === "extra" ? "Approve without PO" : f.matchKind === "cost" ? "Accept cost" : "Accept difference"}</button>}
        </>
      );
    }
    if (f.severity === SEVERITY.BLOCKING) {
      if (f.overridable && canOverride && f.source !== "field") {
        return <button type="button" className="bdx-btn outline sm" onClick={() => onOverride(f)}>Override</button>;
      }
      return null;
    }
    if (!canReview) return null;
    if (f.source === "field") return resolveBtn(() => onConfirmField(f.fields));
    return resolveBtn(() => onReviewed(f));
  };

  const openCount = all.filter((f) => f.status === "open").length;
  return (
    <section className="bdx-attn" aria-label="Needs your attention">
      <button type="button" className="bdx-attn-head" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>
        <svg className="bdx-attn-ico" viewBox="0 0 20 20" aria-hidden><path d="M10 3l7.5 13h-15z"/><path d="M10 8.5v3.5M10 14.3v.2"/></svg>
        <span className="bdx-attn-title">Needs Your Attention</span>
        <span className="bdx-attn-count">{openCount} open</span>
        <svg className={`bdx-attn-chev${collapsed ? " folded" : ""}`} viewBox="0 0 16 16" aria-hidden><path d="M4 10l4-4 4 4"/></svg>
      </button>
      {!collapsed && (
        <div className="bdx-attn-list">
          {all.map((f) => {
            const tier = TIER_OF[f.severity] || FX_TIERS[1];
            const resolved = f.status && f.status !== "open";
            const target = targetOf(f);
            return (
              <div key={f.id} className={`bdx-attn-item ${tier.cls}${resolved ? " resolved" : ""}`}>
                <div className="bdx-attn-body">
                  <div className="bdx-attn-line">
                    <span className={`bdx-sev ${tier.cls}`}>{tier.label}</span>
                    <span className="bdx-attn-label">{f.label}</span>
                  </div>
                  <div className="bdx-attn-msg">{f.message}</div>
                </div>
                <div className="bdx-attn-acts">
                  {actions(f)}
                  {target && !resolved && (
                    <button type="button" className="bdx-locate" onClick={() => onLocate(target)} aria-label={`Show ${f.label} on the page`} title="Show on the page">
                      <svg viewBox="0 0 16 16" aria-hidden><circle cx="7" cy="7" r="4.25"/><path d="M10.2 10.2L13 13"/></svg>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ─── Detail-tab row helpers ─────────────────────────────────────────────────
// Production key/value row: label left, value right, and — when the field is
// flagged — a tinted row with the reason underneath and an "Edit" link
// (FlaggedNote). `field` tags the row so the attention list can locate it.

function KvRow({ label, value, mono, confidence, field, flag, className = "" }) {
  return (
    <div className={`bdx-kv${confidenceRowClass(confidence)}${className ? " " + className : ""}`} data-fx={field}>
      <div className="bdx-kv-lbl">{label}</div>
      <div className={`bdx-kv-val${mono ? " mono" : ""}`}>{value}</div>
      {flag}
    </div>
  );
}

function FieldRow({ label, value, confidence, mono, rawValue, inputType, parser, onSave, canEdit = true, field }) {
  return (
    <KvRow
      label={label} value={value} mono={mono} confidence={confidence} field={field}
      flag={<FlaggedNote confidence={confidence} rawValue={rawValue} inputType={inputType} parser={parser} onSave={canEdit ? onSave : undefined} />}
    />
  );
}

// A plain read-only label/value row.
function PlainRow({ label, value, mono, confidence, rawValue, inputType, parser, onSave, field }) {
  return (
    <KvRow
      label={label} value={value} mono={mono} confidence={confidence} field={field}
      flag={<FlaggedNote confidence={confidence} rawValue={rawValue} inputType={inputType} parser={parser} onSave={onSave} />}
    />
  );
}

// A reference row whose value, when present, is a link that switches the
// source document shown in the preview.
function RefRow({ label, value, onClick, confidence, rawValue, inputType, parser, onSave, field, extra }) {
  const has = value && value !== "—";
  return (
    <KvRow
      label={label}
      mono
      confidence={confidence}
      field={field}
      value={
        <>
          {has ? (onClick ? <button type="button" className="bd-ref-link" onClick={onClick}>{value}</button> : <span>{value}</span>) : <span className="bd-ref-empty">-</span>}
          {extra}
        </>
      }
      flag={<FlaggedNote confidence={confidence} rawValue={rawValue} inputType={inputType} parser={parser} onSave={onSave} />}
    />
  );
}

// A tax row in the Item Details totals: "PPN (11%)" with the rate as an
// editable chip; saving recomputes the downstream totals. PPN adds to the
// Total (+), PPh is withheld from Net Payable (− (x)).
function RateRow({ label, rate, amount, onSaveRate, canEdit = true, confidence, sign, field }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const pct = +((rate || 0) * 100).toFixed(2);
  function start() { setDraft(String(pct)); setEditing(true); }
  function commit() {
    const n = parseFloat(draft);
    if (!Number.isFinite(n) || n < 0) { setEditing(false); return; }
    onSaveRate(n / 100);
    setEditing(false);
  }
  return (
    <div className={`bdx-tot${confidenceRowClass(confidence)}${sign === "-" ? " wht-row" : ""}`} data-fx={field}>
      <div className="bdx-tot-lbl">
        {label}{" "}
        {editing ? (
          <span className="bd-rate-edit">
            <input
              type="number"
              step="0.01"
              className="bd-rate-input"
              aria-label={`${label} rate`}
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEditing(false); }}
            />
            <span className="bd-rate-pct">%</span>
            <button type="button" className="bd-field-edit-btn save" onClick={commit}>Save</button>
            <button type="button" className="bd-field-edit-btn cancel" onClick={() => setEditing(false)}>Cancel</button>
          </span>
        ) : canEdit ? (
          <button type="button" className="bdx-rate-chip" onClick={start} title="Edit rate">({pct}%)</button>
        ) : (
          <span>({pct}%)</span>
        )}
      </div>
      <div className={`bdx-tot-val ${amount > 0 ? (sign === "-" ? "minus" : "plus") : ""}`}>
        {amount > 0 ? (sign === "-" ? `− (${fmt2(amount)})` : `+ ${fmt2(amount)}`) : "-"}
      </div>
      <FlaggedNote confidence={confidence} />
    </div>
  );
}

// The taxes on one invoice line, each as amount + chip. PPN and a PPh can
// both apply (a service from a PKP vendor); a goods line carries no PPh.
const WHT_LABEL = { pph23: "PPh 23", pph05: "PPh 0.5% Final", pph42: "PPh 4(2)", pph21: "PPh 21" };
function ItemTax({ item }) {
  const rows = [];
  if (item.ppn > 0) rows.push({ k: "ppn", lbl: `PPN ${pctOf(item.ppnRate, 0.11)}`, amt: item.ppn });
  if (item.pph > 0) {
    const key = (item.taxes || []).find((t) => WHT_LABEL[t]) || "pph23";
    const base = item.subtotal || 0;
    const rate = item.pphRate != null ? item.pphRate : (base > 0 ? item.pph / base : 0.02);
    rows.push({ k: "pph", lbl: key === "pph05" ? WHT_LABEL[key] : `${WHT_LABEL[key]} ${pctOf(rate, 0.02)}`, amt: item.pph });
  }
  if (rows.length === 0) return <span className="bd-item-notax">-</span>;
  return (
    <span className="bdx-taxes">
      {rows.map((r) => (
        <span className="bdx-tax" key={r.k}>
          <span className="mono">{fmt2(r.amt)}</span>
          <span className={`bdx-tax-chip ${r.k}`}>{r.lbl}</span>
        </span>
      ))}
    </span>
  );
}
const pctOf = (rate, fallback) => `(${+(((rate != null ? rate : fallback)) * 100).toFixed(2)}%)`;

// ─── Page ───────────────────────────────────────────────────────────────────

// Demo user identities — there's no current-user concept yet, so the audit
// trail uses fixed names that match the existing seed (Sarah Wijaya =
// AP staff, Budi Santoso = Finance Manager).
const AP_USER = "Sarah Wijaya";
const FM_USER = "Budi Santoso";

function nowAuditStamp() {
  const d = new Date();
  return { date: d.toISOString().slice(0, 10), time: d.toTimeString().slice(0, 5) };
}

const MONTH_LABEL = ["January","February","March","April","May","June","July","August","September","October","November","December"];
function formatDateLong(input) {
  if (!input) return "-";
  const d = new Date(input);
  if (isNaN(d.getTime())) return "-";
  return `${String(d.getDate()).padStart(2, "0")} ${MONTH_LABEL[d.getMonth()]} ${d.getFullYear()}`;
}
function periodLabel(yyyymm) {
  if (!yyyymm) return "";
  const [y, m] = yyyymm.split("-").map((n) => parseInt(n, 10));
  return `${MONTH_LABEL[m - 1] || ""} ${y}`;
}

// Asset Register link (12 Dec 2026): the assets capitalised from this bill,
// and lines booked to an asset account that aren't registered yet. Assets keep
// the bill in `bills[]` (bill_id + line_no), so this reads that, not a copy.
const ASSET_ACCOUNTS = new Set(Object.values(ASSET_CATEGORIES).map((c) => c.accounts?.asset).filter(Boolean));
function BillAssetsCard({ bill, assets, canRegister, onOpen }) {
  const lineAssetIds = new Set((bill.items || []).map((l) => l.assetId).filter(Boolean));
  const linked = assets.filter((a) => a.source_bill_id === bill.id || lineAssetIds.has(a.id) || (a.bills || []).some((b) => b.bill_id === bill.id));
  const takenLines = new Set(linked.flatMap((a) => (a.bills || []).filter((b) => b.bill_id === bill.id).map((b) => b.line_no)));
  // Lines picked as "New asset" on create (assetCategory), or booked to an
  // asset account, that no asset holds yet.
  const open = (bill.items || []).map((it, i) => ({ it, lineNo: i + 1 }))
    .filter(({ it, lineNo }) => !it.assetId && (it.assetCategory || ASSET_ACCOUNTS.has(it.acct)) && !takenLines.has(lineNo));
  if (!linked.length && !open.length) return null;
  return (
    <section className="bdx-card">
      <h2 className="bdx-card-title">Asset Register</h2>
      <div className="bdx-kv-grid" style={{ gridTemplateColumns: "1fr" }}>
        {linked.map((a) => (
          <div key={a.id} className="bdx-kv">
            <span className="bdx-kv-label"><button type="button" className="md-link mono" onClick={() => onOpen(`/assets/${a.id}`)}>{a.asset_tag || a.id}</button></span>
            <span>{a.name}</span>
            <span className={`bdx-pill ${a.lifecycle === "draft" ? "draft" : "approved"}`}>{a.lifecycle === "draft" ? "Draft asset" : "Registered"}</span>
          </div>
        ))}
        {open.map(({ it, lineNo }) => (
          <div key={lineNo} className="bdx-kv">
            <span className="bdx-kv-label">Line {lineNo}</span>
            <span>{it.desc}{it.assetCategory && <span className="bdx-card-sub" style={{ display: "inline", marginLeft: 6 }}>New asset · {ASSET_CATEGORIES[it.assetCategory]?.label}</span>}</span>
            {canRegister
              ? <button type="button" className="bdx-btn outline sm" onClick={() => onOpen(`/assets/new?bill=${bill.id}&line=${lineNo}${it.assetCategory ? `&category=${it.assetCategory}` : ""}`)}>Register as asset</button>
              : <span className="bdx-pill draft" title="Register it once the bill is approved">Not registered</span>}
          </div>
        ))}
      </div>
    </section>
  );
}

export default function BillDetailPage() {
  const navigate = useNavigate();
  const { id } = useParams();
  const { bills, updateBill } = useBills();
  const { requestStatusOf, returnedOf, detailOf: paymentDetailOf, acksOf: paymentAcksOf, requestPayment, approvePayment, recordPayment, acknowledgeFlag, returnRequest } = usePayments();
  const { resolutions: reconResolutions } = useBankRecon();
  const { addJournalEntry, peekNextJeNumber } = useJournalEntries();
  const { closedThrough, autoAssignLateBills, nextOpenPeriod } = useClosePeriod();
  const { hasLevel, hasCapability, level, user } = useCurrentUser();
  const { vendorById, versionsOf } = useVendors();
  const { assets: registerAssets } = useAssets();
  const { requirement: poRule, poByNo: findPo, matchTolerance } = usePurchaseOrders();
  // ?tab=payment opens straight on a tab (the task hub links there).
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(() => {
    const t = searchParams.get("tab");
    return ["detail", "posting", "payment", "audit"].includes(t) ? t : "detail";
  });
  const [docView, setDocView] = useState("invoice");
  const [previewOpen, setPreviewOpen] = useState(true);
  const [toast, setToast] = useState("");
  const [paying, setPaying] = useState(false);
  const toastTmr = useRef(null);

  function showToast(msg) {
    setToast(msg);
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(""), 2400);
  }

  // Back = return to wherever the user came from (Bills, Payment, AP aging,
  // Command Center, …). React Router stamps a history index; when there's an
  // in-app entry behind us we pop it, otherwise fall back to the Bills list
  // (e.g. the detail page was opened via a direct link).
  const goBack = () => {
    if (typeof window !== "undefined" && window.history.state && window.history.state.idx > 0) navigate(-1);
    else navigate("/bills");
  };

  const bill = bills.find((b) => b.id === id);

  if (!bill) {
    return (
      <div className="bd-page">
        <div className="bd-notfound">
          <div className="bd-notfound-title">Bill not found</div>
          <div className="bd-notfound-sub">
            No bill with ID <span className="bd-mono">{id}</span> exists in the current dataset.
          </div>
          <button className="bd-back" onClick={goBack}>← Back</button>
        </div>
      </div>
    );
  }

  // Prefer the context-derived vendor (carries the live lifecycle/approval axes
  // and normalized attributes); fall back to the raw seed if not yet loaded.
  const vendor = vendorById(bill.vendor) || VENDORS.find((v) => v.id === bill.vendor);
  const fields = computeFieldConfidence(bill, vendor);
  const brief = computeReviewBrief(bill, fields);

  // Role-based action gating (AP module). canEditAp covers inline field/rate
  // edits (transact). apActionPerm(label) resolves a workflow button against
  // its required tier and returns a tooltip reason when the persona is short.
  const canEditAp = hasLevel("ap", "transact");
  const apLevelLabel = LEVELS[level("ap")]?.label || "None";
  const apActionPerm = (label) => {
    if (PAYMENT_ACTION_LABELS.has(label)) return { allowed: true };
    const req = AP_ACTION_LEVEL[label] || "view";
    const allowed = hasLevel("ap", req);
    return {
      allowed,
      reason: allowed
        ? undefined
        : `Requires ${LEVELS[req].label} access on Accounts Payable — you have ${apLevelLabel}.`,
    };
  };

  const canReviewFlags = hasLevel("ap", "transact"); // AP Staff owns the fix/ack
  const canOverrideFlags = hasCapability("ap.approve"); // FM override authority

  // ── Payment CTA (posted bills) ──────────────────────────────────────────
  // Same action set as the Payment list (paymentStage.js) so a bill offers the
  // same CTA wherever it is opened — an approved bill says "Record payment" in
  // both places, and means the same thing. The "full" variant is used because a
  // bare "Approve" on a bill page would read as approving the bill itself.
  const payMode = payModeFor(hasCapability);
  const paymentStage = paymentStatusOf(bill);
  const requestStage = requestStatusOf(bill.id);
  const paymentAction = workflowStatus(bill) === "POSTED"
    ? paymentActionFor(payMode, requestStage, "full")
    : null;

  // The release checks that gate the Payment list gate this page too — a
  // control the Bill Detail page could walk around would not be a control.
  const paymentFlags = useMemo(() => {
    if (!paymentAction) return [];
    const lines = buildAgingLines(TODAY, bills).filter((l) => !l.is_accrual && l.raw.je_number);
    const line = lines.find((l) => l.id === bill.id);
    return line ? makeFlagger({ lines, versionsOf, returnedOf })(line) : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bill.id, bills, paymentAction?.label, versionsOf]);
  const paymentRelease = releaseState(paymentFlags, paymentAcksOf(bill.id));
  const paymentBlocked = !!paymentAction && gatesRelease(payMode) && paymentRelease.blocked;
  const paymentOpenBalance = bill.sisa != null ? bill.sisa : bill.total;

  // Same write the Payment list performs, so a payment recorded from either
  // surface lands in the ledger and the trail identically.
  function confirmPayment(id, breakdown, payDate) {
    const by = user?.name || "CFO";
    const total = breakdownTotal(breakdown);
    const full = total >= paymentOpenBalance;
    recordPayment([{ id, breakdown, paysInFull: full, date: payDate }], by);
    updateBill(
      id,
      full ? { pay: "paid", sisa: 0 } : { sisa: paymentOpenBalance - total },
      {
        type: "paid",
        by,
        action: auditTextFor(breakdown, full, { sourceName: bankAccountById(breakdown.sourceAccountId)?.name }),
        date: payDate || `${TODAY.getFullYear()}-${String(TODAY.getMonth() + 1).padStart(2, "0")}-${String(TODAY.getDate()).padStart(2, "0")}`,
        time: "",
      },
    );
    setPaying(false);
    showToast(full ? `${bill.id} paid in full` : `Partial payment recorded for ${bill.id}`);
  }

  // ── Unified "what needs your attention" list ────────────────────────────
  // ONE to-do list, merging the review rules engine (reviewWorkflow.js) with the
  // field-confidence gaps. Rule flags are authoritative for anything they cover
  // (severity per the review flowchart); field-confidence items only fill fields
  // no rule flag already speaks to, so nothing is listed twice.
  const flags = billFlags(bill, vendor, { autoAssignLateBills });
  const FLAG_FIELD_COVER = {
    price_anomaly: ["total", "poNo"],
    tax_omitted: ["pph23"],
    tax_mismatch_obligation: ["pph23"],
    vendor_data: ["vendor"],
  };
  const coveredFields = new Set(flags.flatMap((f) => FLAG_FIELD_COVER[f.key] || []));
  // Multiple fields flagged by the SAME underlying signal (e.g. one "OCR
  // readings unreliable" anomaly hits PO No. + DPP + Total) collapse into a
  // single item — "Check PO No., DPP & Total — <reason>" — instead of one row
  // per field. Group by the shared reason text.
  const joinLabels = (a) => (a.length <= 1 ? (a[0] || "") : `${a.slice(0, -1).join(", ")} & ${a[a.length - 1]}`);
  const fieldGroups = new Map();
  for (const f of ((brief && brief.fields) ? brief.fields : [])) {
    if (coveredFields.has(f.field)) continue;
    const key = f.reason || f.label;
    if (!fieldGroups.has(key)) fieldGroups.set(key, []);
    fieldGroups.get(key).push(f);
  }
  const fieldItems = [...fieldGroups.entries()].map(([reason, group]) => {
    const names = group.map((g) => g.field);
    const labels = group.map((g) => g.label);
    const anyRed = group.some((g) => g.visual_state === "RED");
    return {
      id: `fields:${names.join("+")}`,
      source: "field",
      fields: names,
      label: group.length > 1 ? `Check ${joinLabels(labels)}` : labels[0],
      message: reason,
      severity: anyRed ? SEVERITY.BLOCKING : SEVERITY.REVIEW,
      status: "open",
    };
  });
  // ON_HOLD is a real (paused) status, so its hold reason becomes a review-list
  // item here. Returned and Period-locked are NOT statuses — they're exceptions
  // emitted by the rules engine (REVIEW / BLOCKING), so they arrive via `flags`
  // and don't need a hand-rolled entry. "Exception" is no longer a status
  // either — those bills' problems surface as ordinary review flags.
  const wsState = workflowStatus(bill);
  const ovState = overrideOf(bill) || {};
  const statusItems = [];
  if (wsState === "ON_HOLD") {
    statusItems.push({ id: "status:hold", source: "status", severity: SEVERITY.REVIEW, label: "On hold", message: ovState.onHold?.reason ? `On hold — ${ovState.onHold.reason}` : statusCause(bill), status: "open" });
  }
  // Bills without a PO (Settings → General Settings → Purchase orders, 8 Dec 2026).
  // Warn → a review item someone confirms; Required → blocking, so the bill
  // can't be submitted or posted until a PO is linked or someone overrides it
  // with a reason. Only while the bill is still in review.
  const poItems = [];
  const poCheck = poCheckForBill(bill, poRule);
  if (poCheck.applies && bill.approval !== "approved" && !bill.je_number) {
    const id = "po:missing";
    const overridden = (bill.review_overrides || []).find((o) => o.id === id);
    const reviewed = (bill.review_ack || []).includes(id);
    poItems.push({
      id, key: "po_missing", source: "rule", category: "Purchase order",
      label: "No PO",
      message: poCheck.blocks
        ? `Company policy requires a PO for bills from Rp ${poRule.threshold.toLocaleString("id-ID")}. Link one in References, or override with a reason.`
        : `Company policy expects a PO for bills from Rp ${poRule.threshold.toLocaleString("id-ID")}. Confirm this bill is fine without one.`,
      severity: poCheck.blocks ? SEVERITY.BLOCKING : SEVERITY.REVIEW,
      overridable: true,
      status: overridden ? "overridden" : reviewed ? "reviewed" : "open",
    });
  }
  // PO–Invoice Matching (9 Dec 2026, docs/research/po-invoice-matching §6).
  // Each difference above the company tolerance is an item here. On a draft
  // it's Need Review (Submit goes ahead); once the bill is in review it's
  // Blocking — the bill can't be approved until someone who can approve POs,
  // and didn't create the bill, accepts it with a reason, or the PO is
  // updated so the difference goes away. Accepted items stay listed.
  const matchPo = bill.poNo && bill.poNo !== "—" ? findPo(bill.poNo) : null;
  const match = matchPo ? matchBill({ billId: bill.id, billLines: bill.items || [], po: matchPo, bills, tolerance: matchTolerance }) : null;
  const matchAccepted = Object.fromEntries((bill.matchAccepted || []).map((a) => [a.key, a]));
  const billCreator = (bill.audit || []).find((a) => a.type === "created")?.by;
  const canAcceptMatch = hasCapability("purchasing.approve") && billCreator !== user?.name;
  const matchItems = (match && bill.approval !== "approved" && !bill.je_number ? match.issues : []).map((x) => {
    const acc = matchAccepted[x.key];
    const who = `Someone who can approve POs${billCreator ? ` (not ${billCreator}, who created the bill)` : ""}`;
    return {
      id: `match:${x.key}`, matchKey: x.key, matchKind: x.kind, source: "match", category: "Purchase order", fields: ["items"],
      label: x.label,
      message: acc
        ? `${x.message} ${x.kind === "extra" ? "Approved without a PO" : "Accepted"} by ${acc.by}: “${acc.reason}”.`
        : bill.approval === "draft"
          ? `${x.message} Submit as is and someone who can approve POs ${x.kind === "extra" ? "approves the line" : "accepts it"}, or fix the line.`
          : x.kind === "extra"
            ? `${x.message} ${who} approves the line with a reason — or add it to ${matchPo.poNo}.`
            : `${x.message} ${who} accepts it with a reason — or update ${matchPo.poNo}.`,
      severity: bill.approval === "draft" ? SEVERITY.REVIEW : SEVERITY.BLOCKING,
      status: acc ? "overridden" : "open",
      doneLabel: x.kind === "extra" ? "Approved without PO" : "Accepted",
      poId: matchPo.id,
    };
  });
  const attentionItems = [...statusItems, ...poItems, ...matchItems, ...flags.map((f) => ({ ...f, source: "rule" })), ...fieldItems];

  // Post gate: any OPEN blocking item (rule or field). Overridden rule flags drop
  // out; RED field items clear when their value is fixed in the Detail form.
  const openBlocking = attentionItems.filter((i) => i.severity === SEVERITY.BLOCKING && i.status !== "overridden");
  const gateReason = openBlocking.length > 0
    ? `${openBlocking.length} blocking item${openBlocking.length === 1 ? "" : "s"} to clear before posting`
    : null;
  const attentionOk = attentionItems.length === 0 && bill.approval !== "approved" && !bill.je_number
    ? "Everything looks good — nothing to review."
    : null;

  function onAcceptMatch(f) {
    const noPo = f.matchKind === "extra";
    const reason = window.prompt(noPo
      ? `Approve this line without a PO? Say why — logged on the bill.`
      : `Accept “${f.label}” on this bill? Say why — logged on the bill.`);
    if (!reason || !reason.trim()) return;
    const by = user?.name || "Finance Manager";
    const at = nowAuditStamp().date;
    updateBill(bill.id, { matchAccepted: [...(bill.matchAccepted || []).filter((a) => a.key !== f.matchKey), { key: f.matchKey, by, at, reason: reason.trim() }] }, {
      type:   "override",
      action: noPo ? `Approved line without a PO — ${f.label}: ${reason.trim()}` : `Accepted PO difference — ${f.label}: ${reason.trim()}`,
      by,
      ...nowAuditStamp(),
    });
    showToast(noPo ? "Line approved without a PO" : `Accepted “${f.label}”`);
  }
  function onMarkReviewed(f) {
    const ack = [...(bill.review_ack || [])];
    if (!ack.includes(f.id)) ack.push(f.id);
    updateBill(bill.id, { review_ack: ack }, {
      type:   "reviewed",
      action: `Reviewed: ${f.label}`,
      by:     user?.name || "Reviewer",
      ...nowAuditStamp(),
    });
    showToast(`Marked "${f.label}" as reviewed`);
  }
  function onOverrideFlag(f) {
    // A missing PO is overridden with a reason, logged on the bill.
    let poReason = null;
    if (f.id === "po:missing") {
      poReason = window.prompt("Why is this bill fine without a PO? (logged on the bill)");
      if (!poReason || !poReason.trim()) return;
    }
    const overrides = [...(bill.review_overrides || [])];
    if (!overrides.some((o) => o.id === f.id)) {
      overrides.push({ id: f.id, reason: poReason ? poReason.trim() : f.label === "Tax Omitted" ? "SKB on file — FM override" : "FM override", by: user?.name || "Finance Manager", at: nowAuditStamp().date });
    }
    updateBill(bill.id, { review_overrides: overrides }, {
      type:   "override",
      action: poReason ? `Overrode "No PO": ${poReason.trim()}` : `Overrode blocking flag: ${f.label}`,
      by:     user?.name || "Finance Manager",
      ...nowAuditStamp(),
    });
    showToast(`Overrode "${f.label}"`);
  }
  // Confirm a grouped field item — resolve every anomaly hitting any of its
  // fields in ONE update (so a batched "Confirm" doesn't clobber itself).
  function confirmFields(fieldNames) {
    const resolved = new Set(bill.anomalies_resolved || []);
    for (const fn of fieldNames) for (const idx of anomalyIndexesForField(bill, fn)) resolved.add(idx);
    updateBill(bill.id, { anomalies_resolved: [...resolved] }, {
      type:   "reviewed",
      action: `Confirmed: ${fieldNames.map((fn) => FIELD_LABELS[fn] || fn).join(", ")}`,
      by:     user?.name || "Reviewer",
      ...nowAuditStamp(),
    });
    showToast(`Confirmed ${fieldNames.length} field${fieldNames.length === 1 ? "" : "s"}`);
  }

  // Period-lock gate — read the dynamic closedThrough from ClosePeriodContext.
  // When the bill's accounting period is locked, the Post action is disabled
  // and a Reassign affordance lets the FM move the bill to the current open
  // period (the path of least resistance per the AP Close PRD).
  // With auto-assign ON (default), late bills roll to the open period on their
  // own — no manual reassign, so the lock never gates the FM here.
  const billPeriodLocked = !autoAssignLateBills && isApPeriodLocked(billPeriod(bill), closedThrough);
  const lockedPeriodLabel = billPeriodLocked ? periodLabel(billPeriod(bill)) : null;
  function onReassignToCurrentPeriod() {
    // Reassign moves only the accounting `period` to the first day of the next
    // open period (closedThrough + 1 month). The vendor's invoice_date (b.date)
    // is left untouched — it's a historical fact about the document, and
    // rewriting it to dodge a closed period is exactly what auditors object to.
    const [y, m] = closedThrough.split("-").map((n) => parseInt(n, 10));
    const nextY = m === 12 ? y + 1 : y;
    const nextM = m === 12 ? 1 : m + 1;
    const newPeriod = `${nextY}-${String(nextM).padStart(2, "0")}-01`;
    updateBill(bill.id, { period: newPeriod }, {
      type:   "reassigned",
      action: `Accounting period reassigned to ${periodLabel(`${nextY}-${String(nextM).padStart(2, "0")}`)} (was ${lockedPeriodLabel}) — invoice date unchanged`,
      by:     FM_USER,
      ...nowAuditStamp(),
    });
    showToast(`Reassigned to ${periodLabel(`${nextY}-${String(nextM).padStart(2, "0")}`)} — period unlocked for this bill`);
  }

  // ── Action handlers — actually mutate the bill (and post a JE on Approve)
  function onPrimary(label) {
    const stamp = nowAuditStamp();
    switch (label) {
      case "Submit for review":
        updateBill(bill.id, { approval: "review" }, {
          type:   "submitted",
          action: "Submitted for FM review",
          by:     AP_USER,
          ...stamp,
        });
        showToast(`${bill.id} submitted for review`);
        break;
      case "Approve":
        // FM approval clears review — the bill is now "ready to post" but is
        // NOT yet in the GL. Posting is a separate, explicit FM action.
        updateBill(bill.id, { approval: "approved" }, {
          type:   "approved",
          action: "Approved — ready to post",
          by:     FM_USER,
          ...stamp,
        });
        showToast(`${bill.id} approved — ready to post`);
        break;
      case "Post": {
        // Posting is the moment the bill writes to the GL. Build a full journal
        // entry from the bill + vendor (same shape as seed JEs), push it onto
        // JournalEntriesContext, and stamp the bill with its je_number so it
        // advances to POSTED. Switch to the Posting tab to show the new JE.
        const jeNumber = peekNextJeNumber();
        const je = buildJournalEntry(bill, vendor, jeNumber, FM_USER);
        addJournalEntry(je);
        updateBill(bill.id, {
          je_number:      jeNumber,
          je_posted_date: stamp.date,
        }, {
          type:   "posted",
          action: `Posted to GL · ${jeNumber}`,
          by:     FM_USER,
          ...stamp,
        });
        showToast(`Posted to GL · ${jeNumber}`);
        // Posting is the FM's terminal action on this bill for the review
        // lifecycle — return to the queue to clear the next one rather than
        // lingering on a now-posted detail. Payment is recorded later from the
        // list / AP Aging, not here.
        navigate("/bills");
        break;
      }
      // Payment flow (mirrors AP Aging) — role + stage aware.
      case "Request payment":
        requestPayment([bill.id], user?.name || AP_USER);
        showToast(`Payment requested for ${bill.id}`);
        break;
      case "Approve payment":
        approvePayment([bill.id], user?.name || FM_USER);
        showToast(`Payment approved for ${bill.id}`);
        break;
      // Recording a payment opens the same typed-breakdown modal the Payment
      // list uses — the CTA and the act behind it match in both places.
      case "Record payment":
        setPaying(true);
        break;
      // A bill on hold goes back to Pending Review once someone approves it
      // after the check, or the vendor's revised invoice is in.
      case "Release hold": {
        const note = window.prompt("Release the hold? Say what was resolved — logged on the bill.", "Checked against the goods receipt — OK to approve");
        if (!note || !note.trim()) break;
        updateBill(bill.id, { onHold: false }, { type: "released", action: `Hold released: ${note.trim()}`, by: user?.name || FM_USER, ...stamp });
        showToast(`${bill.id} released — back in review`);
        break;
      }
      default:
        // Other DEMO_OVERRIDES-driven actions (Edit & resubmit, etc.)
        // can't fully mutate state without making the override map reactive
        // — that's Phase J territory. Acknowledge with a toast.
        showToast(`${label} — ${bill.id} (demo)`);
    }
  }

  function onSecondary(label) {
    const stamp = nowAuditStamp();
    switch (label) {
      // On hold (SME, 11 Dec 2026): e.g. the bill's qty differs from what was
      // received — don't pay until it's checked against the goods receipt,
      // then approve it or ask the vendor for a revised invoice.
      case "Put on hold": {
        const suggested = bill.grn === "mismatch" || (bill.poNo && bill.poNo !== "—")
          ? "Qty differs from goods received — check against the GRN before paying"
          : "";
        const reason = window.prompt("Put this bill on hold? Say why — it isn't approved or paid until the hold is released.", suggested);
        if (!reason || !reason.trim()) break;
        updateBill(bill.id, { onHold: { reason: reason.trim(), by: user?.name || FM_USER, since: stamp.date } }, { type: "hold", action: `Put on hold: ${reason.trim()}`, by: user?.name || FM_USER, ...stamp });
        showToast(`${bill.id} on hold`);
        break;
      }
      case "Return to AP":
        updateBill(bill.id, { approval: "draft" }, {
          type:   "returned",
          action: "Returned to AP for rework",
          by:     FM_USER,
          ...stamp,
        });
        showToast(`${bill.id} returned to AP`);
        break;
      // The approval stage's secondary on the Payment list — bounces the
      // payment request back to AP rather than silently clearing it.
      case "Return":
        returnRequest([bill.id], user?.name || FM_USER);
        showToast(`Payment request for ${bill.id} returned to AP`);
        break;
      default:
        showToast(`${label} — ${bill.id} (demo)`);
    }
  }

  // ── Field-level edit + confirm ────────────────────────────────────────
  // Phase J: FM corrects or confirms a flagged field. Edit overwrites the
  // value on the bill and marks every anomaly that hit the field as
  // resolved (so the indicator flips back to GREEN). Confirm leaves the
  // value alone and just marks the anomalies resolved — used when the FM
  // reviews a YELLOW warning and decides the value is fine as-is.
  function fieldAuditValue(fieldName, val) {
    if (val == null || val === "") return "—";
    if (fieldName === "dpp" || fieldName === "total")  return `Rp ${Number(val).toLocaleString("id-ID")}`;
    if (fieldName === "date" || fieldName === "due")   return formatDateEn(val);
    return String(val);
  }

  function editField(fieldName, newValue) {
    const before = bill[fieldName];
    const stamp = nowAuditStamp();
    const resolved = new Set(bill.anomalies_resolved || []);
    for (const idx of anomalyIndexesForField(bill, fieldName)) resolved.add(idx);
    const manual = new Set(bill.manual_fields || []);
    manual.add(fieldName);
    updateBill(bill.id, {
      [fieldName]:         newValue,
      anomalies_resolved:  [...resolved],
      manual_fields:       [...manual],
    }, {
      type:   "edited",
      action: `${FIELD_LABELS[fieldName] || fieldName} corrected: ${fieldAuditValue(fieldName, before)} → ${fieldAuditValue(fieldName, newValue)}`,
      by:     AP_USER,
      field:  fieldName,
      before,
      after:  newValue,
      ...stamp,
    });
    showToast(`Saved. This will be applied to future invoices from ${vendor?.name || bill.vendorName}.`);
  }

  // Parsers for inline edit inputs
  const parseInt0 = (v) => {
    const n = Number(String(v).replace(/[^\d-]/g, ""));
    return Number.isFinite(n) ? n : 0;
  };
  const parseText = (v) => String(v).trim();

  // ── Tax-rate edits (Item Details) — changing a rate recomputes the
  // downstream amounts. PPN is charged BY the vendor and lifts the Total; PPh
  // is withheld FROM the vendor and only lowers Net Payable. Two taxes, two
  // directions, which is why they sit on either side of the Total row.
  function setPpnRate(r) {
    const ppn = Math.round(bill.dpp * r);
    const total = bill.dpp + ppn;
    updateBill(bill.id, { ppnRate: r, ppn, total, sisa: bill.pay === "paid" ? bill.sisa : total }, {
      type:   "edited",
      action: `PPN rate set to ${(r * 100).toFixed(2)}% — recalculated to ${formatRupiah(ppn)}`,
      by:     AP_USER,
      ...nowAuditStamp(),
    });
    showToast(`PPN recalculated at ${(r * 100).toFixed(2)}%`);
  }

  // PPh is withheld on the SERVICE portion of a bill, not on goods, so it is
  // computed off `pphBase` — the part of the DPP that is a service. Bills that
  // predate the field fall back to the whole DPP, which is what they assumed.
  function setPphRate(r) {
    const base = bill.pphBase != null ? bill.pphBase : bill.dpp;
    const pph23 = Math.round(base * r);
    updateBill(bill.id, { pphRate: r, pph23 }, {
      type:   "edited",
      action: `PPh rate set to ${(r * 100).toFixed(2)}% — recalculated to ${formatRupiah(pph23)}`,
      by:     AP_USER,
      ...nowAuditStamp(),
    });
    showToast(`PPh recalculated at ${(r * 100).toFixed(2)}%`);
  }

  // Effective rates — prefer the stored rate, fall back to deriving from the
  // amount (covers bills created before the rate fields existed).
  const pphBase = bill.pphBase != null ? bill.pphBase : bill.dpp;
  const pphRate = bill.pphRate != null ? bill.pphRate : (pphBase > 0 && bill.pph23 ? bill.pph23 / pphBase : 0);
  const ppnRate = bill.ppnRate != null ? bill.ppnRate : (bill.dpp > 0 && bill.ppn ? bill.ppn / bill.dpp : 0);
  const netPayable = bill.total - (bill.pph23 || 0);

  // Payment axes: payment status (Unpaid / Partial / Paid) + remaining balance, and
  // the request status (posted-only). Both surface on the header, Bill
  // Information, and the Payment tab.
  const payDetail = paymentDetailOf(bill.id);
  const remaining = bill.pay === "paid" ? 0 : (bill.sisa != null ? bill.sisa : bill.total);
  const payKey = paymentStage;
  const reqKey = requestStage;
  const billPosted = !!bill.je_number || workflowStatus(bill) === "POSTED" || workflowStatus(bill) === "PAID";

  // The bank-confirmation answer is DERIVED from the matching run, not read
  // off the bill. `bill.bankReconStatus` used to be seeded on the record and
  // written by nothing, so it sat here contradicting the payment rows on the
  // tab next door. One axis, one source (lib/bankRecon.js).
  const billRecon = billReconOf(bill.id, payDetail?.history || [], reconResolutions);

  // ── Production layout helpers ──────────────────────────────────────────
  // Scroll the form to the field / card an attention item is about and flash it.
  function locate(target) {
    if (tab !== "detail") setTab("detail");
    setTimeout(() => {
      const el = document.querySelector(`.bdx-form [data-fx="${target}"]`);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("bdx-flash");
      void el.offsetWidth;
      el.classList.add("bdx-flash");
    }, 30);
  }
  const createdBy = (bill.audit || []).find((a) => a.type === "created")?.by || (bill.audit || [])[0]?.by;
  const periodClosed = isApPeriodLocked(billPeriod(bill), closedThrough);
  const postingDate = bill.je_posted_date || bill.postingDate;
  const discountTotal = (bill.items || []).reduce((s, it) => s + (it.discount || 0), 0);
  const lastPayment = [...(payDetail?.history || [])].reverse().find((p) => p.amount != null);
  const attachments = bill.attachments && bill.attachments.length
    ? bill.attachments
    : [
        { type: "invoice", name: "invoice.pdf" },
        ...(bill.poNo && bill.poNo !== "—" ? [{ type: "po", name: "purchase-order.pdf" }] : []),
      ];
  const ATTACH_GROUP = { invoice: "Invoice", faktur: "Faktur Pajak", po: "Purchase Order", grn: "Goods Receipt", contract: "Contract", others: "Others" };
  const attachGroups = Object.keys(ATTACH_GROUP).map((k) => ({ k, label: ATTACH_GROUP[k], files: attachments.filter((a) => (a.type || "others") === k) })).filter((g) => g.files.length);
  const openDoc = (type) => { if (type === "invoice" || type === "po") { setDocView(type); setPreviewOpen(true); } };
  const TABS = [
    ["detail",  "Details"],
    ["posting", "Journal Posting"],
    ...(billPosted ? [["payment", "Payments"]] : []),
    ["audit",   "Audit Trail"],
  ];
  const auditNewestFirst = [...(bill.audit || [])].reverse();

  return (
    <div className="bd-page bdx">
      {/* ── Header: back, bill ID, vendor · amount, tabs + stepper ─────── */}
      <div className="bdx-head">
        <button type="button" className="bdx-back" onClick={goBack}>
          <svg viewBox="0 0 16 16" aria-hidden><path d="M13 8H3M7 4L3 8l4 4"/></svg>
          Back to bills
        </button>
        <div className="bdx-id">{bill.id}</div>
        <div className="bdx-title-row">
          <h1 className="bdx-vendor">{bill.vendorName}</h1>
          <span className="bdx-sep" aria-hidden />
          <span className="bdx-amt">IDR {fmt2(netPayable)}</span>
          {billPosted && remaining > 0 && remaining < netPayable && (
            <span className="bdx-remaining">IDR {fmt2(remaining)} remaining</span>
          )}
        </div>
        <div className="bdx-nav">
          <div className="bdx-tabs" role="tablist">
            {TABS.map(([t, label]) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} className={`bdx-tab${tab === t ? " active" : ""}`} onClick={() => setTab(t)}>
                {label}
              </button>
            ))}
          </div>
          <StatusStepper bill={bill} reviewOnly />
        </div>
      </div>

      <div className={`bdx-main${previewOpen ? "" : " no-preview"}`}>
        <div className="bdx-form">
          {tab === "detail" && (
            <>
              <ReviewChecklist
                items={attentionItems}
                okMessage={attentionOk}
                canReview={canReviewFlags}
                canOverride={canOverrideFlags}
                onReviewed={onMarkReviewed}
                onOverride={onOverrideFlag}
                onConfirmField={confirmFields}
                onLocate={locate}
                canAcceptMatch={canAcceptMatch}
                onAcceptMatch={onAcceptMatch}
                onOpenPo={hasCapability("purchasing.transact") ? (poId) => navigate(`/purchase-orders/${poId}/edit`) : null}
              />

              <section className="bdx-card" data-fx="info">
                <h2 className="bdx-card-title">Bill Information</h2>
                <div className="bdx-kv-grid">
                  <div>
                    <PlainRow label="Bill ID" value={bill.id} mono />
                    <FieldRow
                      label="Invoice Date"
                      field="date"
                      value={formatDateLong(bill.date)}
                      confidence={fields.date}
                      rawValue={bill.date}
                      inputType="date"
                      parser={parseText}
                      onSave={(v) => editField("date", v)}
                      canEdit={canEditAp}
                    />
                    <FieldRow label="Payment Due Date" field="due" value={formatDateLong(bill.due)} confidence={fields.due} />
                    {bill.discountDueDate && <PlainRow label="Discount Due Date" value={formatDateLong(bill.discountDueDate)} />}
                    <PlainRow label="Posting Date" value={postingDate ? formatDateLong(postingDate) : "-"} />
                    <PlainRow label="Currency" value={bill.currency || "IDR"} />
                    {bill.currency && bill.currency !== "IDR" && bill.fxRate && (
                      <PlainRow label="Exchange Rate" value={`1 ${bill.currency} = IDR ${fmt2(bill.fxRate)}`} mono />
                    )}
                    <PlainRow
                      label="Accounting Period"
                      value={(() => {
                        const invMonth = (bill.date || "").slice(0, 7);
                        const stored = billPeriod(bill);
                        const pill = <span className={`bdx-pill ${periodClosed ? "hold" : "posted"}`}>{periodClosed ? "Closed" : "Open"}</span>;
                        if (stored !== invMonth) {
                          return <><span>{periodLabel(stored)}</span>{pill}<div className="bdx-kv-note">reassigned from {periodLabel(invMonth)}</div></>;
                        }
                        if (autoAssignLateBills && !bill.je_number && isApPeriodLocked(invMonth, closedThrough)) {
                          return <><span>{periodLabel(nextOpenPeriod)}</span><span className="bdx-pill posted">Open</span><div className="bdx-kv-note">auto-assigned from {periodLabel(invMonth)} (period closed)</div></>;
                        }
                        return <><span>{periodLabel(stored)}</span>{pill}</>;
                      })()}
                    />
                  </div>
                  <div>
                    <FieldRow
                      label="Vendor Invoice"
                      field="invNo"
                      mono
                      value={bill.invNo && bill.invNo !== "—"
                        ? <button type="button" className="bd-ref-link" onClick={() => openDoc("invoice")}>{bill.invNo}</button>
                        : "-"}
                      confidence={fields.invNo}
                      rawValue={bill.invNo === "—" ? "" : bill.invNo}
                      inputType="text"
                      parser={parseText}
                      onSave={(v) => editField("invNo", v)}
                      canEdit={canEditAp}
                    />
                    <RefRow label="Purchase Order" field="poNo" value={bill.poNo} onClick={() => openDoc("po")} confidence={fields.poNo} rawValue={bill.poNo === "—" ? "" : bill.poNo} parser={parseText} onSave={(v) => editField("poNo", v)} />
                    <RefRow
                      label="Goods Receipt"
                      value={bill.grnNo}
                      extra={bill.grn === "pending" || bill.grn === "mismatch" ? <span className={`bdx-pill ${bill.grn === "mismatch" ? "hold" : "review"}`}>{GRN_LABEL[bill.grn]}</span> : null}
                    />
                    <RefRow label="Contract" value={bill.contractNo} />
                    <RefRow label="Faktur Pajak" value={bill.fakturNo} />
                  </div>
                </div>
              </section>

              <section className="bdx-card" data-fx="items">
                <h2 className="bdx-card-title">Item Details</h2>
                {match && (
                  <div className="bdx-match-sum">
                    <span>Matched against <button type="button" className="bd-ref-link" onClick={() => navigate(`/purchase-orders/${matchPo.id}`)}>{matchPo.poNo}</button></span>
                    <span>·</span>
                    <span>{match.lines.filter((l) => l.status === "matched" || l.status === "within").length} of {match.lines.length} line{match.lines.length === 1 ? "" : "s"} match</span>
                    {match.within.count > 0 && <><span>·</span><span>{match.within.count} within tolerance (+IDR {fmt2(match.within.amount)})</span></>}
                    {match.issues.length > 0 && <><span>·</span><span>{match.issues.filter((x) => matchAccepted[x.key]).length} of {match.issues.length} difference{match.issues.length === 1 ? "" : "s"} accepted</span></>}
                  </div>
                )}
                <div className="bdx-table-box">
                  <div className="bdx-table-scroll">
                    <table className="bdx-table bdx-items">
                      <thead>
                        <tr>
                          <th>Description</th>
                          <th className="r">Qty</th>
                          <th className="r">Unit Price (IDR)</th>
                          <th className="r">Discount (IDR)</th>
                          <th className="r">DPP (IDR)</th>
                          <th className="r">Tax (IDR)</th>
                          <th className="r">Subtotal (IDR)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bill.items.map((item, i) => (
                          <Fragment key={i}>
                          <tr className={match?.lines[i] ? "bdx-has-po" : ""}>
                            <td className="bdx-item-desc">
                              <div className="bdx-item-name" title={item.desc}>{item.desc}</div>
                              <div className="bdx-item-sub">{item.acctName ? `${item.acct} · ${item.acctName}` : item.acct}</div>
                            </td>
                            <td className="r">{item.qty.toLocaleString("id-ID")}</td>
                            <td className="r mono">{fmt2(item.price)}</td>
                            <td className={`r mono${item.discount > 0 ? " bdx-minus" : ""}`}>{item.discount > 0 ? `-(${fmt2(item.discount)})` : "-"}</td>
                            <td className="r mono">{fmt2(item.subtotal)}</td>
                            <td className="r"><ItemTax item={item} /></td>
                            <td className="r mono">{fmt2(item.lineTotal != null ? item.lineTotal : item.subtotal)}</td>
                          </tr>
                          {match?.lines[i] && (
                            <tr className="bdx-po-row">
                              <td colSpan={7}>
                                <PoMatchRow ml={match.lines[i]} po={matchPo}
                                  accepted={match.issues.some((x) => x.lineIndex === i && matchAccepted[x.key])} />
                              </td>
                            </tr>
                          )}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="bdx-totals">
                    <div className={`bdx-tot${confidenceRowClass(fields.dpp)}`} data-fx="dpp">
                      <div className="bdx-tot-lbl">Subtotal (Tax Base / DPP)</div>
                      <div className="bdx-tot-val">{fmt2(bill.dpp)}</div>
                      <FlaggedNote confidence={fields.dpp} rawValue={String(bill.dpp)} inputType="number" parser={parseInt0} onSave={(v) => editField("dpp", v)} />
                    </div>
                    <div className="bdx-tot">
                      <div className="bdx-tot-lbl">Discount</div>
                      <div className={`bdx-tot-val${discountTotal > 0 ? " minus" : ""}`}>{discountTotal > 0 ? `− (${fmt2(discountTotal)})` : "-"}</div>
                    </div>
                    <RateRow label="PPN" field="ppn" rate={ppnRate} amount={bill.ppn || 0} onSaveRate={setPpnRate} canEdit={canEditAp} confidence={fields.ppn} sign="+" />
                    <div className={`bdx-tot strong${confidenceRowClass(fields.total)}`} data-fx="total">
                      <div className="bdx-tot-lbl">Total (Invoice)</div>
                      <div className="bdx-tot-val">{fmt2(bill.total)}</div>
                      <FlaggedNote confidence={fields.total} rawValue={String(bill.total)} inputType="number" parser={parseInt0} onSave={(v) => editField("total", v)} />
                    </div>
                    <div className="bdx-tot-group">
                      <RateRow label="PPh 23" field="pph23" rate={pphRate} amount={bill.pph23 || 0} onSaveRate={setPphRate} canEdit={canEditAp} confidence={fields.pph23} sign="-" />
                    </div>
                    <div className="bdx-tot strong net">
                      <div className="bdx-tot-lbl">Net Payable (IDR)</div>
                      <div className="bdx-tot-val">{fmt2(netPayable)}</div>
                    </div>
                  </div>
                </div>
              </section>

              <VendorCard vendor={vendor} versionCount={(versionsOf(bill.vendor) || []).length} onOpenVendor={() => navigate(`/vendors/${bill.vendor}`)} />

              <section className="bdx-card">
                <h2 className="bdx-card-title">Tax &amp; Payment</h2>
                <div className="bdx-kv-grid">
                  <div>
                    <PlainRow label="Tax Reporting Period" value={periodLabel(billPeriod(bill))} />
                    <PlainRow label="Tax Reporting Status" value={<span className={`bdx-pill ${bill.taxReported ? "posted" : "review"}`}>{bill.taxReported ? "Reported" : "Pending"}</span>} />
                  </div>
                  <div>
                    <PlainRow label="Payment Status" value={<span className={`bdx-pill ${PAY_PILL[payKey] || "draft"}`}>{payKey === "partial" ? "Partial Paid" : PAYMENT_STATUS_META[payKey].label}</span>} />
                    {billPosted && (
                      <PlainRow label="Payment Request" value={<span className={`bdx-pill ${PAY_PILL[REQ_META[reqKey]?.tone] || "draft"}`}>{REQ_META[reqKey]?.label || "-"}</span>} />
                    )}
                    <PlainRow label="Bank Reconciliation Status" value={billPosted ? <span title={billRecon.why}>{billRecon.label}</span> : "-"} />
                    <PlainRow label="Payment Date & Time" value={lastPayment ? `${formatDateLong(lastPayment.at)}${lastPayment.time ? ` (${lastPayment.time})` : ""}` : "-"} />
                  </div>
                </div>
              </section>

              <BillAssetsCard bill={bill} assets={registerAssets} canRegister={bill.approval !== "draft" && bill.approval !== "rejected"} onOpen={(to) => navigate(to)} />

              <section className="bdx-card" data-fx="attachments">
                <h2 className="bdx-card-title">Attachment</h2>
                {attachGroups.map((g) => (
                  <div key={g.k} className="bdx-attach-group">
                    <div className="bdx-attach-lbl">{g.label}</div>
                    {g.files.map((a, i) => (
                      <button type="button" key={i} className="bdx-attach" onClick={() => openDoc(g.k)}>
                        <svg viewBox="0 0 16 16" aria-hidden><path d="M9.5 2H4.5A1.5 1.5 0 003 3.5v9A1.5 1.5 0 004.5 14h7a1.5 1.5 0 001.5-1.5V5.5z"/><path d="M9.5 2v3.5H13M6 8.5h4M6 11h4"/></svg>
                        <span className="bdx-attach-name">{a.name}</span>
                        {a.size ? <span className="bdx-attach-size">• {a.size >= 1e6 ? `${Math.round(a.size / 1e6)} MB` : `${Math.max(1, Math.round(a.size / 1e3))} KB`}</span> : null}
                      </button>
                    ))}
                  </div>
                ))}
              </section>

              <section className="bdx-card">
                <h2 className="bdx-card-title">Note</h2>
                <div className="bdx-note">{bill.keterangan || "-"}</div>
              </section>
            </>
          )}

          {tab === "posting" && (
            <JournalEntryPreview bill={bill} vendor={vendor} onViewPostedJe={() => navigate("/journal-entry")} />
          )}

          {tab === "payment" && (
            <section className="bdx-card">
              <h2 className="bdx-card-title">Payments</h2>
              <PaymentTab bill={bill} detail={payDetail} />
            </section>
          )}

          {tab === "audit" && (
            <section className="bdx-card">
              <h2 className="bdx-card-title">Audit Trail</h2>
              <ol className="bdx-audit">
                {auditNewestFirst.map((a, i) => (
                  <li key={i} className="bdx-audit-item">
                    <div className="bdx-audit-action">{a.field && a.before !== undefined && a.after !== undefined ? "Edited bill detail" : a.action}</div>
                    {a.note && <div className="bdx-audit-note"><span>Note:</span> {a.note}</div>}
                    {a.before !== undefined && a.after !== undefined && a.field && (
                      <div className="bdx-audit-diff">
                        <s>{FIELD_LABELS[a.field] || a.field}: {fieldAuditValue(a.field, a.before)}</s>
                        <svg viewBox="0 0 16 16" aria-hidden><path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5"/></svg>
                        <span>{FIELD_LABELS[a.field] || a.field}: {fieldAuditValue(a.field, a.after)}</span>
                      </div>
                    )}
                    <div className="bdx-audit-meta">by {a.by || "—"}<span aria-hidden> • </span>{formatDateLong(a.date)}{a.time ? ` (${a.time})` : ""}</div>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>

        {previewOpen ? (
          <aside className="bdx-preview">
            <SourcePanel bill={bill} vendor={vendor} docView={docView} setDocView={setDocView} onDownload={() => showToast("Preparing PDF…")} onClose={() => setPreviewOpen(false)} />
          </aside>
        ) : (
          <button type="button" className="bdx-preview-open" onClick={() => setPreviewOpen(true)}>
            <svg viewBox="0 0 16 16" aria-hidden><path d="M9.5 2H4.5A1.5 1.5 0 003 3.5v9A1.5 1.5 0 004.5 14h7a1.5 1.5 0 001.5-1.5V5.5z"/><path d="M9.5 2v3.5H13"/></svg>
            Show document
          </button>
        )}
      </div>

      {/* ── Payment release checks ─────────────────────────────────── */}
      {/* The same checks the Payment list runs. Without them on this page the
          disabled CTA would have no explanation next to it. */}
      {paymentAction && paymentFlags.length > 0 && (
        <div className="bd-payment-checks">
          <div className="bd-payment-checks-head">
            Payment checks
            {paymentRelease.blocked && <span className="bd-payment-checks-warn">release blocked</span>}
          </div>
          {paymentFlags.map((f) => {
            const acked = f.tier === "review" && !paymentRelease.unacked.some((r) => r.key === f.key);
            return (
              <div key={f.key} className={`pm-flag-item tier-${f.tier}`}>
                <span className={`pm-flag-tier tone-${FLAG_TIERS[f.tier].tone}`}>{FLAG_TIERS[f.tier].label}</span>
                <div className="pm-flag-body">
                  <div className="pm-flag-label">{f.label}</div>
                  <div className="pm-flag-detail">{f.detail}</div>
                </div>
                <div className="pm-flag-act">
                  {f.tier === "review" && (acked
                    ? <span className="pm-flag-acked">Acknowledged</span>
                    : payMode === "approve"
                      ? <button type="button" className="apa-row-action ghost" onClick={() => acknowledgeFlag(bill.id, f.key, user?.name || FM_USER)}>Acknowledge</button>
                      : null)}
                  {f.tier === "blocking" && <span className="pm-flag-fix">Fix the record before releasing</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Action bar ─────────────────────────────────────────────── */}
      <ActionBar
        bill={bill}
        gateReason={gateReason}
        periodLocked={billPeriodLocked}
        lockedPeriodLabel={lockedPeriodLabel}
        onReassign={onReassignToCurrentPeriod}
        onAction={onPrimary}
        onSecondary={onSecondary}
        perm={apActionPerm}
        paymentAction={paymentAction}
        paymentBlocked={paymentBlocked}
        note={`Viewing as ${user.name} · ${apLevelLabel} on AP`}
        createdBy={createdBy}
      />

      {paying && (
        <RecordPaymentModal
          bill={{
            id: bill.id,
            vendorId: bill.vendor,
            vendorName: bill.vendorName,
            invNo: bill.invNo,
            remaining: paymentOpenBalance,
            // Only the PPh still to withhold: earlier part-payments may have taken it.
            pph23: remainingWithholding(bill.pph23, paymentDetailOf(bill.id)?.history),
            items: bill.items, dpp: bill.dpp, ppn: bill.ppn, ppnRate: bill.ppnRate, total: bill.total,
          }}
          onConfirm={confirmPayment}
          onClose={() => setPaying(false)}
        />
      )}

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
