// Record Payment — full page (Figma "Payment - Bank Recon", Record Payment
// frames). Reached from the Payment list footer or a bill's Payment tab with
// ?bills=ID[,ID…]. One transfer (date, method, paid-from account) is shared by
// every bill on the page; each bill carries its own amount, deductions and
// transfer receipt. The right column sums everything into one Payment Summary
// and one Journal Entry that balances by construction.
//
// Amounts:
//   Amount to Record     what this payment settles from the approved amount
//   Deductions           part of that amount not paid from the bank (PPh, fees)
//   Book to an account   the approved remainder settled as a discount/rounding
//   Reduces the bill     Amount to Record + booked remainder
//   Paid from bank       Amount to Record − deductions
//
// When less than the approved amount is recorded, the remainder is either kept
// for the next payment (Record later), settled to another account (Book to an
// account), or released back to Not requested (Release).

import { useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useBills } from "../state/BillsContext";
import { usePayments } from "../state/PaymentsContext";
import { useJournalEntries } from "../state/JournalEntriesContext";
import { useAccountingSettings } from "../state/AccountingSettingsContext";
import { useVendors } from "../state/VendorsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { journalPayableLines } from "../lib/journalPayables";
import { amountsOf } from "../lib/paymentRequests";
import { PAYMENT_METHODS, DEDUCTION_ACCOUNTS, accountLabel, auditTextFor, newDeduction } from "../lib/paymentBreakdown";
import { paymentJournalLines } from "../lib/paymentJournal";
import { accountsForMethod, bankAccountById } from "../data/seed/bankAccounts";
import { TODAY } from "../lib/clock";
import { fmt0, fmt2, parseAmt } from "../components/PaymentRequestModals";
import "./record-payment.css";

const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const sum = (rows) => rows.reduce((s, r) => s + parseAmt(r.amount), 0);

const LEFTOVER = [
  { key: "later", label: "Record later", hint: "Keeps it approved for the next payment." },
  { key: "book", label: "Book to an account", hint: "Settles it as a discount or rounding." },
  { key: "release", label: "Release", hint: "Returns it to Not requested." },
];

const blankForm = () => ({ mode: "ready", custom: "", leftover: "later", book: [], deductions: [], receipt: null });

function AccountSelect({ value, onChange, placeholder = "Select Account", invalid }) {
  return (
    <div className={`rcp-select${invalid ? " err" : ""}${value ? "" : " empty"}`}>
      <select value={value || ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {DEDUCTION_ACCOUNTS.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
      </select>
      <Chevron />
    </div>
  );
}

function Chevron() {
  return <svg className="rcp-chev" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function Help({ text }) {
  return <span className="rcp-help" title={text} aria-label={text}>?</span>;
}

function AmountInput({ value, onChange, readOnly, invalid, placeholder = "000" }) {
  return (
    <div className={`rcp-input rcp-amt${readOnly ? " readonly" : ""}${invalid ? " err" : ""}`}>
      <span className="rcp-cur">IDR</span>
      {readOnly
        ? <span className="mono">{fmt0(value)}</span>
        : <input inputMode="numeric" className="mono" placeholder={placeholder} value={value ? fmt0(parseAmt(value)) : ""} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}

// Account + amount rows — used for deductions and for the booked remainder.
function SplitRows({ rows, onChange, addLabel, removable = true, showErrors }) {
  const set = (id, patch) => onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <div className="rcp-rows">
      {rows.map((r) => (
        <div key={r.id} className="rcp-row">
          <AccountSelect value={r.account} onChange={(account) => set(r.id, { account })} invalid={showErrors && !r.account && parseAmt(r.amount) > 0} />
          <AmountInput value={r.amount} onChange={(amount) => set(r.id, { amount })} />
          {removable && (
            <button type="button" className="rcp-x" aria-label="Remove row" onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
            </button>
          )}
        </div>
      ))}
      <button type="button" className="rcp-add" onClick={() => onChange([...rows, newDeduction({ amount: "" })])}>
        <span aria-hidden>+</span>{addLabel}
      </button>
    </div>
  );
}

// Per-bill numbers from the form.
function compute(t, f) {
  const amount = f.mode === "ready" ? t.ready : parseAmt(f.custom);
  const short = Math.max(0, t.ready - amount);
  const booked = short > 0 && f.leftover === "book" ? sum(f.book) : 0;
  const deducted = sum(f.deductions);
  const reduces = amount + booked;
  const cash = amount - deducted;
  const errors = [];
  if (amount <= 0) errors.push("Enter the amount to record.");
  if (amount > t.ready) errors.push(`More than the IDR ${fmt2(t.ready)} ready to record.`);
  if (short > 0 && f.leftover === "book") {
    if (f.book.some((r) => parseAmt(r.amount) > 0 && !r.account)) errors.push("Choose the account to book the remainder to.");
    if (booked !== short) errors.push(`Book exactly IDR ${fmt2(short)} — the part not covered by this payment.`);
  }
  if (f.deductions.some((r) => parseAmt(r.amount) > 0 && !r.account)) errors.push("Choose an account for each deduction.");
  if (deducted > amount) errors.push("Deductions are more than the amount to record.");
  return { amount, short, booked, deducted, reduces, cash, errors };
}

function BillAmountSection({ t, f, c, setF, showErrors, multi }) {
  const fileRef = useRef(null);
  const after = Math.max(0, t.outstanding - c.reduces);
  const note = after <= 0
    ? { tone: "ok", text: "The bill will be fully paid" }
    : c.reduces >= t.ready
      ? { tone: "warn", text: "Covers the full approved amount. The bill stays partially paid." }
      : { tone: "warn", text: "Covers part of the approved amount. The bill stays partially paid." };

  const pickMode = (mode) => setF({ mode, custom: mode === "custom" ? String(f.custom || t.ready) : f.custom });
  const pickLeftover = (leftover) => setF({
    leftover,
    book: leftover === "book" && f.book.length === 0 ? [newDeduction({ amount: String(c.short) })] : f.book,
  });

  return (
    <>
      <section className={`rcp-card${multi ? " inner" : ""}`}>
        <h2>Payment Amount</h2>
        <div className="rcp-field">
          <label>Amount Source <Help text="Ready to Record takes the approved amount not recorded yet. Custom Amount records less — for a payment split across transfers." /></label>
          <div className="rcp-seg">
            <button type="button" className={f.mode === "ready" ? "on" : ""} onClick={() => pickMode("ready")}>Ready to Record</button>
            <button type="button" className={f.mode === "custom" ? "on" : ""} onClick={() => pickMode("custom")}>Custom Amount</button>
          </div>
        </div>
        <div className="rcp-field half">
          <label>Amount to Record</label>
          <AmountInput value={f.mode === "ready" ? t.ready : f.custom} readOnly={f.mode === "ready"} onChange={(custom) => setF({ custom })} invalid={showErrors && (c.amount <= 0 || c.amount > t.ready)} />
          {f.mode === "custom" && c.amount > t.ready && <div className="rcp-err">More than the IDR {fmt2(t.ready)} ready to record.</div>}
        </div>

        {c.short > 0 && c.amount > 0 && (
          <div className="rcp-short">
            <p><b className="mono">IDR {fmt0(c.short)}</b> of the approved amount is not covered by this payment.</p>
            <div className="rcp-radios">
              {LEFTOVER.map((o) => (
                <label key={o.key} className={`rcp-radio${f.leftover === o.key ? " on" : ""}`}>
                  <input type="radio" name={`left-${t.id}`} checked={f.leftover === o.key} onChange={() => pickLeftover(o.key)} />
                  <span className="rcp-dot" aria-hidden />
                  <span><b>{o.label}</b><small>{o.hint}</small></span>
                </label>
              ))}
            </div>
            {f.leftover === "book" && (
              <SplitRows rows={f.book} onChange={(book) => setF({ book })} addLabel="Split across another account" removable={f.book.length > 1} showErrors={showErrors} />
            )}
          </div>
        )}

        <div className="rcp-calc">
          <div><span>Outstanding before</span><span className="mono">{fmt2(t.outstanding)}</span></div>
          <div><span>Reduces the bill</span><span className="mono">{fmt2(c.reduces)}</span></div>
          <div><span>Outstanding after</span><span className="mono">{fmt2(after)}</span></div>
          <p className={`rcp-calc-note ${note.tone}`}>{note.text}</p>
        </div>
        {showErrors && c.errors.length > 0 && <ul className="rcp-errs">{c.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      </section>

      <section className={`rcp-card${multi ? " inner" : ""}`}>
        <h2>Deductions <Help text="Part of the amount not paid from the bank — withheld PPh, a bank fee the vendor absorbs, an advance applied." /></h2>
        <SplitRows rows={f.deductions} onChange={(deductions) => setF({ deductions })} addLabel="Add deduction" showErrors={showErrors} />
      </section>

      <section className={`rcp-card${multi ? " inner" : ""}`}>
        <h2>Transfer Receipt</h2>
        <input ref={fileRef} type="file" accept=".pdf,image/*" hidden onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) setF({ receipt: { name: file.name, size: file.size } });
          e.target.value = "";
        }} />
        {f.receipt ? (
          <div className="rcp-file">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M9 1.5H4.5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5L9 1.5Z" stroke="currentColor" strokeWidth="1.2" /><path d="M9 1.5V5h3.5" stroke="currentColor" strokeWidth="1.2" /></svg>
            <span className="rcp-file-name">{f.receipt.name}</span>
            <span className="rcp-file-size">• {Math.max(1, Math.round(f.receipt.size / 1048576))} MB</span>
            <button type="button" className="rcp-x" aria-label="Remove receipt" onClick={() => setF({ receipt: null })}>
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
            </button>
          </div>
        ) : (
          <button type="button" className="rcp-upload" onClick={() => fileRef.current?.click()}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden><path d="M7 9.5V2M4 5l3-3 3 3M2 9.5v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V9.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            Upload Transfer Receipt
          </button>
        )}
      </section>
    </>
  );
}

export default function RecordPaymentPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const ids = useMemo(() => (params.get("bills") || "").split(",").map(decodeURIComponent).filter(Boolean), [params]);
  const backTo = params.get("from") === "bill" && ids.length === 1 ? `/bills/${ids[0]}?tab=payment` : "/payments";

  const { bills, updateBill } = useBills();
  const { payments, recordPayment } = usePayments();
  const { entries: journalEntries } = useJournalEntries();
  const { reconcilableAccounts } = useAccountingSettings();
  const { vendorById } = useVendors();
  const { user, hasCapability } = useCurrentUser();

  // Freeze the targets on arrival so recording (which changes the amounts)
  // does not re-shape the page under the success redirect.
  const [targets] = useState(() => {
    const jpl = journalPayableLines(journalEntries, reconcilableAccounts, (id) => payments[id]?.paidSoFar || 0, { vendorById });
    return ids.map((id) => {
      const bill = bills.find((b) => b.id === id);
      const jp = bill ? null : jpl.find((l) => l.id === id);
      if (!bill && !jp) return null;
      const billLike = bill || { total: jp.total, sisa: jp.remaining };
      const a = amountsOf(billLike, payments[id]);
      const active = payments[id]?.active;
      return {
        id, isJournal: !bill,
        vendorName: bill ? bill.vendorName : jp.vendorName,
        ref: bill ? bill.invNo : jp.reference,
        payableAccount: jp?.payableAccount || null,
        approved: active?.status === "approved" ? active.amount : 0,
        outstanding: a.outstanding, ready: a.ready,
      };
    }).filter((t) => t && t.ready > 0);
  });

  const [date, setDate] = useState(isoOf(TODAY));
  const [method, setMethod] = useState("bank");
  const [sourceId, setSourceId] = useState("");
  const [giroNumber, setGiroNumber] = useState("");
  const [forms, setForms] = useState(() => Object.fromEntries(targets.map((t) => [t.id, blankForm()])));
  const [showErrors, setShowErrors] = useState(false);

  const sources = accountsForMethod(method);
  const multi = targets.length > 1;
  const calcs = Object.fromEntries(targets.map((t) => [t.id, compute(t, forms[t.id])]));

  const breakdownOf = (t) => {
    const f = forms[t.id];
    const c = calcs[t.id];
    const rows = [...f.deductions, ...(c.booked > 0 ? f.book : [])]
      .filter((r) => parseAmt(r.amount) > 0)
      .map((r) => ({ id: r.id, account: r.account, amount: parseAmt(r.amount) }));
    return { method, sourceAccountId: sourceId || null, giroNumber: method === "giro" ? giroNumber : "", rail: "", to_vendor: Math.max(0, c.cash), deductions: rows };
  };

  // One entry for the page: a debit per bill, one credit per account, so the
  // shared transfer shows as one bank line however many bills it pays.
  const journal = useMemo(() => {
    const dr = [];
    const cr = new Map();
    for (const t of targets) {
      const { lines } = paymentJournalLines(breakdownOf(t), { vendorName: t.vendorName, payableAccount: t.payableAccount });
      for (const l of lines) {
        if (l.side === "DR") { if (l.amount > 0) dr.push({ ...l, key: `${t.id}-dr`, bill: t.id }); continue; }
        const k = l.account_code || "—";
        const prev = cr.get(k);
        cr.set(k, prev ? { ...prev, amount: prev.amount + l.amount } : { ...l, key: `cr-${k}` });
      }
    }
    const credits = [...cr.values()].filter((l) => l.amount > 0);
    const totalDr = dr.reduce((s, l) => s + l.amount, 0);
    const totalCr = credits.reduce((s, l) => s + l.amount, 0);
    return { lines: [...dr, ...credits], totalDr, totalCr, balanced: totalDr === totalCr && totalDr > 0 };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets, forms, method, sourceId, giroNumber]);

  const totals = targets.reduce((s, t) => {
    const c = calcs[t.id];
    return { approved: s.approved + t.approved, ready: s.ready + t.ready, reduces: s.reduces + c.reduces, booked: s.booked + c.booked, deducted: s.deducted + c.deducted, cash: s.cash + Math.max(0, c.cash) };
  }, { approved: 0, ready: 0, reduces: 0, booked: 0, deducted: 0, cash: 0 });

  const vendors = [...new Set(targets.map((t) => t.vendorName))];
  const summarySub = vendors.length === 1
    ? `One transfer to ${vendors[0]} for ${multi ? `${targets.length} bills` : "this bill"}.`
    : `${targets.length} bills across ${vendors.length} vendors, paid from one account.`;

  const transferErrors = [];
  if (!date) transferErrors.push("Choose the payment date.");
  if (!sourceId) transferErrors.push("Choose the account the money is paid from.");
  if (method === "giro" && !giroNumber.trim()) transferErrors.push("Enter the giro number.");
  const valid = transferErrors.length === 0 && targets.every((t) => calcs[t.id].errors.length === 0) && journal.balanced;

  const setForm = (id) => (patch) => setForms((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  function submit() {
    if (!valid) { setShowErrors(true); return; }
    const by = user?.name || "CFO";
    const source = bankAccountById(sourceId);
    const entries = targets.map((t) => {
      const f = forms[t.id];
      return {
        id: t.id, breakdown: breakdownOf(t), date,
        leftover: calcs[t.id].short > 0 && f.leftover === "release" ? "release" : "later",
        receipt: f.receipt?.name || null,
        payableAccount: t.payableAccount, payeeName: t.vendorName, ref: t.ref,
      };
    });
    const jeById = recordPayment(entries, by) || {};
    for (const t of targets) {
      if (t.isJournal) continue;
      const c = calcs[t.id];
      const full = c.reduces >= t.outstanding;
      updateBill(t.id, full ? { pay: "paid", sisa: 0 } : { sisa: t.outstanding - c.reduces }, {
        type: "paid", by, date, time: "",
        action: auditTextFor(breakdownOf(t), full, { sourceName: source?.name }),
      });
    }
    const jes = Object.values(jeById);
    navigate(backTo, {
      replace: true,
      state: {
        toast: {
          key: Date.now(),
          title: multi ? `${targets.length} payments recorded` : "Payment recorded",
          body: `IDR ${fmt2(totals.cash)} paid from ${source?.name || "the bank"}.${jes.length ? ` Journal ${jes.join(", ")} posted to the General Ledger.` : ""}`,
        },
      },
    });
  }

  if (!hasCapability("ap.post") || targets.length === 0) {
    return (
      <div className="rcp-page">
        <div className="rcp-head">
          <button type="button" className="rcp-back" onClick={() => navigate(backTo)}>← Back</button>
          <h1>Record Payment</h1>
        </div>
        <div className="rcp-empty">
          {!hasCapability("ap.post")
            ? "Your role can't record payments."
            : "Nothing here is ready to record. A payment can be recorded once its request is approved."}
        </div>
      </div>
    );
  }

  return (
    <div className="rcp-page">
      <div className="rcp-head">
        <button type="button" className="rcp-back" onClick={() => navigate(backTo)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M13 8H3M7 4L3 8l4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          Back
        </button>
        <div className={`rcp-eyebrow${multi ? "" : " mono"}`}>{multi ? "Multiple bill" : targets[0].id}</div>
        <h1>Record Payment</h1>
      </div>

      <div className="rcp-body">
        <div className="rcp-main">
          <section className="rcp-card">
            <h2>Transfer</h2>
            <div className="rcp-grid2">
              <div className="rcp-field">
                <label>Date</label>
                <div className={`rcp-input${showErrors && !date ? " err" : ""}`}><input type="date" className="mono" value={date} onChange={(e) => setDate(e.target.value)} /></div>
              </div>
              <div className="rcp-field">
                <label>Method</label>
                <div className="rcp-select">
                  <select value={method} onChange={(e) => { setMethod(e.target.value); setSourceId(""); }}>
                    {PAYMENT_METHODS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
                  </select>
                  <Chevron />
                </div>
              </div>
              <div className="rcp-field">
                <label>Paid From</label>
                <div className={`rcp-select${sourceId ? "" : " empty"}${showErrors && !sourceId ? " err" : ""}`}>
                  <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                    <option value="">{method === "cash" ? "Select a petty cash account" : "Select a bank account"}</option>
                    {sources.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.number}</option>)}
                  </select>
                  <Chevron />
                </div>
              </div>
              {method === "giro" && (
                <div className="rcp-field">
                  <label>Giro Number</label>
                  <div className={`rcp-input${showErrors && !giroNumber.trim() ? " err" : ""}`}><input value={giroNumber} placeholder="e.g. GR-0012345" onChange={(e) => setGiroNumber(e.target.value)} /></div>
                </div>
              )}
            </div>
            {showErrors && transferErrors.length > 0 && <ul className="rcp-errs">{transferErrors.map((e) => <li key={e}>{e}</li>)}</ul>}
          </section>

          {targets.map((t) => (multi ? (
            <section key={t.id} className="rcp-bill">
              <div className="rcp-bill-id mono">{t.id}<span>{t.vendorName}</span></div>
              <BillAmountSection t={t} f={forms[t.id]} c={calcs[t.id]} setF={setForm(t.id)} showErrors={showErrors} multi />
            </section>
          ) : (
            <BillAmountSection key={t.id} t={t} f={forms[t.id]} c={calcs[t.id]} setF={setForm(t.id)} showErrors={showErrors} />
          )))}
        </div>

        <aside className="rcp-side">
          <section className="rcp-card">
            <h2>Payment Summary</h2>
            <p className="rcp-sub">{summarySub}</p>
            <div className="rcp-sum">
              <div><span>Approved request</span><span className="mono">{fmt2(totals.approved)}</span></div>
              <div><span>Ready to record</span><span className="mono">{fmt2(totals.ready)}</span></div>
              <hr />
              <div><span>Reduces the bill</span><span className="mono">{fmt2(totals.reduces)}</span></div>
              {totals.booked > 0 && <div><span>Booked to other accounts</span><span className="mono">{fmt2(totals.booked)}</span></div>}
              {totals.deducted > 0 && <div><span>Deductions</span><span className="mono">{fmt2(totals.deducted)}</span></div>}
              <div><span>Paid from bank account</span><span className="mono">{fmt2(totals.cash)}</span></div>
            </div>
          </section>

          <section className="rcp-card">
            <div className="rcp-je-head">
              <h2>Journal Entry</h2>
              <span className={`rcp-bal${journal.balanced ? "" : " off"}`}>{journal.balanced ? "Balanced" : "Not balanced"}</span>
            </div>
            <p className="rcp-sub">Sent to General Ledger for review when you record.</p>
            <table className="rcp-je">
              <thead><tr><th>Account</th><th className="r">Debit (IDR)</th><th className="r">Credit (IDR)</th></tr></thead>
              <tbody>
                {journal.lines.map((l) => {
                  const unset = l.side === "CR" && !l.account_code;
                  const isSource = l.side === "CR" && !sourceId && l.flag && /No source account/.test(l.flag);
                  return (
                    <tr key={l.key}>
                      <td>
                        <div className={`rcp-acct${unset || isSource ? " empty" : ""}`}>
                          {unset || isSource ? "Not selected" : <><span className="mono">{l.account_code}</span> · {l.account_name}</>}
                        </div>
                        {multi && l.side === "DR" && <span className="rcp-tag">{l.bill}</span>}
                      </td>
                      <td className="r mono">{l.side === "DR" ? fmt2(l.amount) : "-"}</td>
                      <td className="r mono">{l.side === "CR" ? fmt2(l.amount) : "-"}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr><td>TOTAL</td><td className="r mono">{fmt2(journal.totalDr)}</td><td className="r mono">{fmt2(journal.totalCr)}</td></tr></tfoot>
            </table>
            {targets.some((t) => forms[t.id].deductions.some((r) => r.account && parseAmt(r.amount) > 0)) && (
              <p className="rcp-sub rcp-je-note">
                {targets.flatMap((t) => forms[t.id].deductions.filter((r) => r.account && parseAmt(r.amount) > 0)).map((r) => accountLabel(r.account)).filter((v, i, a) => a.indexOf(v) === i).join(", ")} credited for deductions.
              </p>
            )}
          </section>
        </aside>
      </div>

      <div className="rcp-foot">
        <button type="button" className="rcp-btn ghost" onClick={() => navigate(backTo)}>
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
          Cancel
        </button>
        <button type="button" className="rcp-btn primary" onClick={submit}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden><path d="M2.5 7.5l3 3 6-7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          Record Payment
        </button>
      </div>
    </div>
  );
}

