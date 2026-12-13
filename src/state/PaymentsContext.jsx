// Payment state — TWO independent axes on a posted bill.
//
//   Payment status   how much of the bill is paid off: unpaid → partial → paid.
//                    DERIVED from the bill's ledger balance, not stored here —
//                    see paymentStatusOf() in lib/paymentStage.js.
//
//   Request          the open payment request, if any — an AMOUNT of the
//                    outstanding balance, approved by the people the Approval
//                    Workflow names for that amount (lib/paymentRequests.js).
//
// Production model (Figma "Payment - Bank Recon", 13 Dec 2026): a requester
// asks for the full outstanding amount or a custom part of it; the approvers
// approve in order or in any order; once all have approved, the amount is ready
// to record; the recorder records the payment (bank transfer, cash or giro,
// with deductions) and that consumes it. One request at a time per bill.
//
// Prototype: local state, no backend.

import { createContext, useContext, useMemo, useState, useCallback } from "react";
import { BILLS } from "../data/seed/bills";
import { PARTIAL_SEED } from "../data/seed/partialPayments";
import { PAYMENT_HISTORY_SEED } from "../data/seed/paymentHistory";
import { TODAY } from "../lib/clock";
import { breakdownTotal, defaultBreakdown, sumBreakdowns } from "../lib/paymentBreakdown";
import { paymentJournalLines } from "../lib/paymentJournal";
import { seedWorkflows } from "../lib/approvalWorkflow";
import { approversFor, legacyRequestOf, waitingOn } from "../lib/paymentRequests";
import { useBills } from "./BillsContext";
import { useJournalEntries } from "./JournalEntriesContext";
import { useApprovalWorkflows } from "./ApprovalWorkflowsContext";

const PaymentsContext = createContext(null);

// Local date parts, not toISOString(): that converts to UTC and, east of
// Greenwich, dates the demo day as the day before.
const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const TODAY_ISO = isoLocal(TODAY);
const isoDaysAgo = (n) => isoLocal(new Date(TODAY.getTime() - n * 86400000));

const REQUESTER = { name: "Budi Santoso", role: "AP Staff" };
let reqSeq = 0;
const newRequestId = () => `PR-${Date.now().toString(36)}-${(reqSeq++).toString(36)}`;

// An open request for `amount`, approvers from the payment workflow. `approvedN`
// approvals are already in (seed only); `approved` = every approver approved.
function openRequest(policy, amount, { by = REQUESTER.name, role = REQUESTER.role, at = TODAY_ISO, approvedN = 0, approved = false, approvedAt } = {}) {
  const { order, approvers } = approversFor(policy, amount, by);
  const list = approvers.map((p, i) => (approved || i < approvedN
    ? { ...p, status: "approved", at: approvedAt || at }
    : p));
  const allIn = list.length === 0 || list.every((p) => p.status === "approved");
  return {
    id: newRequestId(), amount, recorded: 0, requestedBy: by, requestedRole: role, requestedAt: at, order,
    approvers: list, status: allIn ? "approved" : "pending",
  };
}

// Seed a spread across the request cycle so every persona has something to act
// on: not requested, waiting on the first or a later approver, a part request,
// approved and ready to record, part-paid with the rest approved.
function seedPayments(bills, policy) {
  const outstandingOf = (id) => {
    const b = bills.find((x) => x.id === id);
    return b ? Math.max(0, b.sisa != null ? b.sisa : b.total) : 0;
  };
  const payable = BILLS.filter((b) => b.je_number && b.pay !== "paid").map((b) => b.id).sort();
  const m = {};

  // Part-paid bills carry the payment that produced their balance.
  for (const [id, seed] of Object.entries(PARTIAL_SEED)) {
    const history = PAYMENT_HISTORY_SEED[id] || [];
    const amt = outstandingOf(id);
    m[id] = {
      ...(history.length ? { history, paidSoFar: history.reduce((s, h) => s + h.cleared, 0) } : {}),
      active: seed.request === "notyet" ? null
        : openRequest(policy, amt, { at: isoDaysAgo(4), approved: seed.request === "approved", approvedAt: isoDaysAgo(2), approvedN: 1 }),
    };
  }

  // The worked tax examples (BILL204–208) are ready to record, so what PPh does
  // to the transfer is one click away. BILL207 waits on approval.
  for (const id of ["BILL204", "BILL205", "BILL206", "BILL208"]) {
    m[id] = { active: openRequest(policy, outstandingOf(id), { at: isoDaysAgo(3), approved: true, approvedAt: isoDaysAgo(1) }) };
  }
  m.BILL207 = { active: openRequest(policy, outstandingOf("BILL207"), { at: isoDaysAgo(1) }) };

  payable.forEach((id, i) => {
    if (m[id]) return;
    const amt = outstandingOf(id);
    if (!amt) return;
    if (i < 5) {
      // Approved, ready to record.
      m[id] = { active: openRequest(policy, amt, { at: isoDaysAgo(4 + (i % 3)), approved: true, approvedAt: isoDaysAgo(1 + (i % 3)) }) };
    } else if (i === 5) {
      // A part request, approved, with the last approver's suggestion for the
      // next round — and the rest of the bill not requested yet.
      const part = Math.round(amt * 0.4 / 1000) * 1000;
      m[id] = {
        active: openRequest(policy, part, { at: isoDaysAgo(3), approved: true, approvedAt: isoDaysAgo(1) }),
        suggestion: { amount: Math.round((amt - part) / 2 / 1000) * 1000, date: isoLocal(new Date(TODAY.getTime() + 8 * 86400000)), by: "Lutfi Hakim" },
      };
    } else if (i === 6) {
      // A part request half-way through its approvers.
      const part = Math.round(amt * 0.4 / 1000) * 1000;
      m[id] = { active: openRequest(policy, part, { at: isoDaysAgo(2), approvedN: 1 }) };
    } else if (i < 13) {
      // Waiting on approval — some with the first approval already in.
      m[id] = { active: openRequest(policy, amt, { at: isoDaysAgo(((i - 6) % 5) + 1), approvedN: i % 2 }) };
    }
    // rest: not requested
  });

  // One rejected round on record, so the request history has more than one kind of row.
  const rejectedId = payable.find((id) => !m[id] && outstandingOf(id) > 0);
  if (rejectedId) {
    const r = openRequest(policy, outstandingOf(rejectedId), { at: isoDaysAgo(6) });
    r.approvers = r.approvers.map((p, i) => (i === 0 ? { ...p, status: "rejected", at: isoDaysAgo(5), note: "Vendor asked to hold until the corrected invoice arrives" } : p));
    m[rejectedId] = {
      active: null,
      requests: [{ ...r, status: "rejected", closedAt: isoDaysAgo(5), reason: "Vendor asked to hold until the corrected invoice arrives" }],
    };
  }

  // Legacy axis kept in step for the pages that read `request` directly.
  for (const id of Object.keys(m)) m[id].request = legacyRequestOf(m[id]);
  return m;
}

const withLegacy = (d) => ({ ...d, request: legacyRequestOf(d) });

export function PaymentsProvider({ children }) {
  const { bills } = useBills();
  const { addJournalEntry, peekNextJeNumber } = useJournalEntries();
  const { workflows } = useApprovalWorkflows();
  const policy = workflows?.payment || seedWorkflows().payment;
  const [payments, setPayments] = useState(() => seedPayments(bills, policy));

  const outstandingOf = useCallback((id) => {
    const b = bills.find((x) => x.id === id);
    return b ? Math.max(0, b.sisa != null ? b.sisa : b.total) : 0;
  }, [bills]);

  const patchEach = useCallback((ids, fn) => {
    setPayments((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        const cur = next[id] || {};
        const upd = fn(cur, id);
        if (upd) next[id] = withLegacy({ ...cur, ...upd });
      }
      return next;
    });
  }, []);

  // Raise a request. `amounts` names a custom amount per bill; otherwise the
  // whole amount not requested yet. A bill with an open request is skipped —
  // one round at a time.
  const requestPayment = useCallback((ids, by, { amounts = {}, role = "", note = "" } = {}) => {
    patchEach(ids, (cur, id) => {
      if (cur.active) return null;
      const amount = amounts[id] != null ? amounts[id] : outstandingOf(id);
      if (!amount) return null;
      return { active: { ...openRequest(policy, amount, { by, role }), note }, returned: null, suggestion: null };
    });
  }, [patchEach, outstandingOf, policy]);

  // An approver approves. Only their own step, and in order only when it is
  // their turn. The last approval may leave a suggestion for the next request.
  const approvePayment = useCallback((ids, by, { suggestion = null } = {}) => {
    patchEach(ids, (cur) => {
      const a = cur.active;
      if (!a || a.status !== "pending") return null;
      const mine = waitingOn(a).find((x) => x.name === by);
      if (!mine) return null;
      const approvers = a.approvers.map((x) => (x === mine ? { ...x, status: "approved", at: TODAY_ISO } : x));
      const done = approvers.every((x) => x.status === "approved");
      return {
        active: { ...a, approvers, status: done ? "approved" : "pending" },
        ...(done && suggestion ? { suggestion: { ...suggestion, by } } : {}),
      };
    });
  }, [patchEach]);

  // An approver rejects. The request closes with the reason; the bill goes back
  // to Not Requested and carries the rejection as something to resolve.
  const rejectPayment = useCallback((ids, by, reason = "") => {
    patchEach(ids, (cur) => {
      const a = cur.active;
      if (!a || a.status !== "pending") return null;
      const approvers = a.approvers.map((x) => (x.name === by && x.status === "waiting" ? { ...x, status: "rejected", at: TODAY_ISO, note: reason } : x));
      return {
        active: null,
        requests: [...(cur.requests || []), { ...a, approvers, status: "rejected", closedAt: TODAY_ISO, reason, rejectedBy: by }],
        returned: { by, at: TODAY_ISO, reason: reason || "Rejected" },
      };
    });
  }, [patchEach]);

  // The requester takes back a request nobody has finished approving.
  const cancelRequest = useCallback((ids, by) => {
    patchEach(ids, (cur) => {
      const a = cur.active;
      if (!a || a.status !== "pending") return null;
      return { active: null, requests: [...(cur.requests || []), { ...a, status: "canceled", closedAt: TODAY_ISO, canceledBy: by }] };
    });
  }, [patchEach]);

  // Recording a payment. Every payment carries a typed breakdown (cash out of a
  // named account + deductions to named GL accounts) and writes one posted JE.
  //
  //   entries: [{ id, breakdown, date?, leftover?, receipt?, fromBank?, payableAccount?, payeeName?, ref? }]
  //   leftover — when the payment clears less than the approved amount:
  //     "later"   (default) the rest stays approved, ready for the next payment
  //     "release" the rest goes back to Not requested; the request closes
  //   (booking the rest to an account is a deduction in the breakdown, so it
  //   clears the bill like any other deduction.)
  //
  // `unapproved` is the one way past the approval check: a payment already
  // found on the bank statement (bank reconciliation's Quick draft).
  //
  // Returns { [id]: je_number } for the payments it recorded.
  const recordPayment = useCallback((entries, by, { unapproved = false } = {}) => {
    const eligible = unapproved ? entries : entries.filter((e) => payments[e.id]?.active?.status === "approved");
    if (eligible.length === 0) return {};

    // Numbers are taken as a block — peekNextJeNumber reads state that has not
    // updated yet, so asking once per bill would hand every bill one number.
    const base = peekNextJeNumber();
    const mm = /^JE-(\d{4})-(\d+)$/.exec(base);
    const jeNumberAt = (i) => (mm ? `JE-${mm[1]}-${String(parseInt(mm[2], 10) + i).padStart(4, "0")}` : `${base}-${i}`);

    const written = eligible.map((e, i) => {
      const bill = bills.find((b) => b.id === e.id);
      const payeeName = e.payeeName || bill?.vendorName;
      const ref = e.ref ?? bill?.invNo;
      const je_number = jeNumberAt(i);
      const { lines } = paymentJournalLines(e.breakdown, { vendorName: payeeName, payableAccount: e.payableAccount || null });
      return {
        id: e.id, je_number, payeeName,
        je: {
          je_number,
          je_date: e.date || TODAY_ISO,
          status: "posted",
          memo: `Payment — ${payeeName || e.id}${ref ? ` · ${ref}` : ""}`,
          reference_type: "payment",
          reference_id: e.id,
          created_by: by, created_date: TODAY_ISO, posted_by: by, posted_date: TODAY_ISO,
          lines: lines.map((l) => ({
            account_code: l.account_code,
            account_name: l.account_name,
            debit: l.side === "DR" ? l.amount : 0,
            credit: l.side === "CR" ? l.amount : 0,
            description: l.description,
          })),
        },
      };
    });
    written.forEach((w) => addJournalEntry(w.je));
    const jeById = Object.fromEntries(written.map((w) => [w.id, w.je_number]));
    const payeeById = Object.fromEntries(written.map((w) => [w.id, w.payeeName]));

    setPayments((prev) => {
      const next = { ...prev };
      for (const e of eligible) {
        const cur = next[e.id] || {};
        const cleared = breakdownTotal(e.breakdown);
        const history = [...(cur.history || []), {
          at: e.date || TODAY_ISO, by, breakdown: e.breakdown, cleared, je_number: jeById[e.id], vendorName: payeeById[e.id],
          ...(e.receipt ? { receipt: e.receipt } : {}),
          ...(unapproved ? { unapproved: true } : {}),
          ...(e.fromBank ? { fromBank: e.fromBank } : {}),
        }];
        let { active, requests = [] } = cur;
        if (active && !unapproved) {
          const recorded = (active.recorded || 0) + cleared;
          const closes = e.leftover === "release" || recorded >= active.amount;
          if (closes) {
            requests = [...requests, { ...active, recorded, status: "approved", closedAt: TODAY_ISO, released: e.leftover === "release" ? Math.max(0, active.amount - recorded) : 0 }];
            active = null;
          } else {
            active = { ...active, recorded };
          }
        }
        next[e.id] = withLegacy({
          ...cur, active, requests,
          paidBy: by, paidAt: TODAY_ISO,
          history,
          paidSoFar: history.reduce((s, h) => s + h.cleared, 0),
        });
      }
      return next;
    });
    return jeById;
  }, [payments, bills, addJournalEntry, peekNextJeNumber]);

  // "Pay the whole open balance" for callers that do not open the form — still
  // a typed breakdown, never an untyped amount.
  const markPaid = useCallback((ids, by, linesById = {}, defaults = {}) => {
    recordPayment(
      ids.map((id) => {
        const l = linesById[id] || {};
        return {
          id, breakdown: defaultBreakdown(l, defaults),
          ...(l.payableAccount ? { payableAccount: l.payableAccount, payeeName: l.payeeName, ref: l.ref } : {}),
        };
      }),
      by,
    );
  }, [recordPayment]);

  // Resolving a review / advisory exception on the bill. Blocking ones are
  // fixed on the record (e.g. the vendor's bank details), not acknowledged.
  const acknowledgeFlag = useCallback((id, flagKey, by) => {
    setPayments((prev) => ({
      ...prev,
      [id]: withLegacy({
        ...(prev[id] || {}),
        acks: { ...(prev[id]?.acks || {}), [flagKey]: { by, at: TODAY_ISO } },
      }),
    }));
  }, []);

  // A payment approver has looked at a payment made without approval.
  const reviewUnapproved = useCallback((id, index, by) => {
    setPayments((prev) => {
      const cur = prev[id];
      if (!cur?.history?.[index]) return prev;
      const history = cur.history.map((h, i) => (i === index ? { ...h, reviewed: { by, at: TODAY_ISO } } : h));
      return { ...prev, [id]: { ...cur, history } };
    });
  }, []);

  const value = useMemo(() => ({
    payments,
    policy,
    requestStatusOf: (id) => legacyRequestOf(payments[id]),
    detailOf: (id) => payments[id] || null,
    returnedOf: (id) => payments[id]?.returned || null,
    paidComponentsOf: (id) => sumBreakdowns((payments[id]?.history || []).map((h) => h.breakdown)),
    acksOf: (id) => payments[id]?.acks || {},
    requestPayment,
    approvePayment,
    rejectPayment,
    returnRequest: rejectPayment,
    cancelRequest,
    recordPayment,
    markPaid,
    acknowledgeFlag,
    reviewUnapproved,
  }), [payments, policy, requestPayment, approvePayment, rejectPayment, cancelRequest, recordPayment, markPaid, acknowledgeFlag, reviewUnapproved]);

  return <PaymentsContext.Provider value={value}>{children}</PaymentsContext.Provider>;
}

export function usePayments() {
  const ctx = useContext(PaymentsContext);
  if (!ctx) {
    // Tolerate consumers rendered outside the provider (HMR/tests).
    return {
      payments: {}, policy: null,
      requestStatusOf: () => "notyet",
      detailOf: () => null,
      returnedOf: () => null,
      paidComponentsOf: () => ({}),
      acksOf: () => ({}),
      requestPayment: () => {}, approvePayment: () => {}, rejectPayment: () => {}, returnRequest: () => {},
      cancelRequest: () => {}, recordPayment: () => ({}), markPaid: () => {}, acknowledgeFlag: () => {}, reviewUnapproved: () => {},
    };
  }
  return ctx;
}

// Display metadata for the PAYMENT axis. The axis itself is derived (see
// paymentStatusOf); this is only how each value is rendered.
export const PAYMENT_STATUS_META = {
  unpaid:  { label: "Unpaid",  tone: "muted" },
  partial: { label: "Partial", tone: "partial" },
  paid:    { label: "Paid",    tone: "success" },
};
