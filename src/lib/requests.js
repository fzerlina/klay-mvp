// Purchase & Expense Requests — the record, its approval, and where it goes.
//
// Draft (12 Dec 2026), from docs/research/purchase-expense-request §7. Nothing
// here is confirmed by Michael or the SME yet; the open questions are §8.
//
//   • One front door, two record types. "New request" asks Purchase or
//     Expense; behind it a Purchase Request (PR/YYYY/MM/NNNN) and an Expense
//     Request (EXP/YYYY/MM/NNNN) are separate records with their own fields
//     and statuses (no product in the benchmark uses one object for both).
//   • Anyone can raise one. Approval is read from Settings → Approval Workflow
//     → Purchase Requests / Expense Requests (named approvers per amount band).
//     The requester never approves their own request.
//   • Approvers can Approve, Send back (comment; the requester edits and
//     resubmits; approval starts again) or Reject (reason; final).
//   • Purchase: approved → purchasing raises POs from it (lines prefilled; one
//     request can become several POs). The request tracks what's been ordered.
//     A PO raised from it is approved on submit while it stays within the
//     request (same vendor as suggested, total ≤ what's left of the request).
//   • Expense: approved → Klay writes the journal (Dr category account, Cr
//     2-4600 Employee Reimbursements Payable with the employee as payee, or Cr
//     Petty Cash when paid from petty cash). Finance is the last approval
//     stage (13 Dec 2026): the request stays "Waiting approval" until someone
//     in Finance (gl.post, never the requester) approves it, which posts the
//     journal. Once posted, it shows on Payment (lib/journalPayables.js).

import { evaluate, isSetUp } from "./approvalWorkflow";
import { COA_BY_CODE } from "../data/seed/coa";

export const REQUEST_TYPE_LABEL = { purchase: "Purchase", expense: "Expense" };
export const REQUEST_PREFIX = { purchase: "PR", expense: "EXP" };
export const WORKFLOW_KEY = { purchase: "purchase_request", expense: "expense_request" };

// ── Record status ───────────────────────────────────────────────────────────
// draft → pending → approved → (purchase) closed | (expense) posted
// Sent back = draft with sentBack set. Rejected and cancelled are final.
export const REQUEST_STATUS_LABEL = {
  draft: "Draft",
  pending: "Waiting approval",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  closed: "Closed",
};

// ── Progress — the one status a request shows ───────────────────────────────
// Purchase: Draft · Sent back · Waiting approval · To order · Partially
// ordered · Ordered · Closed · Rejected · Cancelled.
// Expense:  Draft · Sent back · Waiting approval · Posted · Paid · Rejected ·
// Cancelled. "toPost" is still Waiting approval — Finance's stage, after the
// approval bands; its journal is written but not posted.
export const PROGRESS_LABEL = {
  draft: "Draft",
  sentBack: "Sent back",
  pending: "Waiting approval",
  toOrder: "To order",
  partial: "Partially ordered",
  ordered: "Ordered",
  closed: "Closed",
  toPost: "Waiting approval",
  posted: "Posted, to pay",
  paid: "Paid",
  rejected: "Rejected",
  cancelled: "Cancelled",
};
export const PROGRESS_PILL = {
  draft: "draft", sentBack: "hold", pending: "review", toOrder: "approved", partial: "approved", ordered: "posted",
  closed: "draft", toPost: "review", posted: "approved", paid: "posted", rejected: "hold", cancelled: "draft",
};

// ── Request status — what the list's Status column and tabs show (13 Dec
// 2026). Each progress above falls in one; the progress itself is the detail
// under the status (Ordered, Closed, Posted…). Cancelled sits in the Rejected
// tab but reads Cancelled — nobody rejected it, the requester withdrew it.
// Approved = every approval is in and something is still to happen: a
// purchase still to order, an expense posted but not paid yet. Completed = a
// purchase ordered or closed, an expense paid.
export const REQUEST_STATUS = {
  draft: "draft", sentBack: "draft",
  pending: "pending", toPost: "pending",
  toOrder: "approved", partial: "approved", posted: "approved",
  ordered: "completed", closed: "completed", paid: "completed",
  rejected: "rejected", cancelled: "cancelled",
};
export const STATUS_LABEL = {
  draft: "Draft", pending: "Waiting Approval", approved: "Approved", completed: "Completed", rejected: "Rejected", cancelled: "Cancelled",
};
export const STATUS_PILL = {
  draft: "draft", pending: "review", approved: "approved", completed: "posted", rejected: "hold", cancelled: "draft",
};

// ── Expense categories (Settings → Expense Categories) ──────────────────────
// Requesters pick a category, never an account. Finance maps each one to an
// account and a tax treatment. `pph21` flags what DJP may treat as employee
// income (fuel, allowances) so payroll can pick it up. receiptAbove: a receipt
// is required from this amount (0 = always).
export const DEFAULT_EXPENSE_CATEGORIES = [
  { key: "transport", name: "Transport (taxi, ojek, parking, toll)", account: "6-1300", pph21: false, receiptAbove: 0, active: true },
  { key: "fuel", name: "Fuel", account: "6-1800", pph21: true, receiptAbove: 0, active: true },
  { key: "meals", name: "Meals & entertainment", account: "6-1300", pph21: false, receiptAbove: 0, active: true },
  { key: "travel", name: "Travel & lodging", account: "6-1300", pph21: false, receiptAbove: 0, active: true },
  { key: "office", name: "Office supplies", account: "6-2500", pph21: false, receiptAbove: 0, active: true },
  { key: "comms", name: "Phone & internet", account: "6-2900", pph21: false, receiptAbove: 0, active: true },
  { key: "courier", name: "Postage & courier", account: "6-3100", pph21: false, receiptAbove: 0, active: true },
  { key: "training", name: "Training & courses", account: "6-3300", pph21: false, receiptAbove: 0, active: true },
  { key: "other", name: "Other", account: "6-2500", pph21: false, receiptAbove: 0, active: true },
];

export const PAYABLE_ACCOUNT = "2-4600";   // Employee Reimbursements Payable
export const PETTY_CASH_ACCOUNT = "1-1200"; // Petty Cash
export const PAID_BY_LABEL = { me: "Me — reimburse me", petty: "Petty cash" };

// ── Amounts ─────────────────────────────────────────────────────────────────
export const purchaseLineTotal = (l) => (Number(l.qty) || 0) * (Number(l.price) || 0);
export const expenseLineTotal = (l) => Number(l.amount) || 0;
export function requestTotal(req) {
  const f = req.type === "expense" ? expenseLineTotal : purchaseLineTotal;
  return (req.lines || []).reduce((s, l) => s + f(l), 0);
}

// ── Numbering ───────────────────────────────────────────────────────────────
export function nextRequestNo(list, type, date) {
  const prefix = REQUEST_PREFIX[type];
  const max = (list || []).filter((r) => r.type === type).reduce((m, r) => {
    const n = parseInt(String(r.no || "").split("/").pop(), 10);
    return isNaN(n) ? m : Math.max(m, n);
  }, 0);
  const [y, mo] = String(date).split("-");
  return `${prefix}/${y}/${mo}/${String(max + 1).padStart(4, "0")}`;
}

// ── Approval ────────────────────────────────────────────────────────────────
// Who approves comes from the module's workflow. With none set up, a request
// is approved when it's submitted. The requester is always skipped.
export function requiredRequestApprovals(req, workflows) {
  const wf = workflows?.[WORKFLOW_KEY[req.type]];
  const total = requestTotal(req);
  const r = wf && isSetUp(wf) ? evaluate(wf, total) : null;
  if (!r) {
    return { count: 0, approvers: [], order: "in", reasons: [{ key: "none", text: `No approval workflow set up for ${req.type} requests — approved when submitted` }] };
  }
  const all = r.approvers.map((p) => p.name);
  let names = all.filter((n) => n !== req.requester?.name);
  let order = r.order;
  const where = r.range === "Any amount" ? "Any amount" : `Total falls in ${r.range}`;
  const reasons = [{ key: "range", text: `${where} — ${all.join(r.order === "in" ? " → " : ", ")}${all.length > 1 ? (r.order === "in" ? " (in order)" : " (any order)") : ""}` }];
  if (names.length < all.length) reasons.push({ key: "self", text: `${req.requester.name} raised it, so they don't approve it` });
  // Only the requester on the band: never self-approved — it goes to the
  // other approvers of the next band up (draft rule; with a reporting line it
  // would go to their manager, research §8 Q3).
  if (!names.length) {
    const higher = [...(wf.thresholds || [])].sort((a, b) => a.from - b.from).filter((t) => t.from > total);
    for (const t of higher) {
      const up = evaluate(wf, t.from);
      const others = (up?.approvers || []).map((p) => p.name).filter((n) => n !== req.requester?.name);
      if (others.length) {
        names = others; order = up.order;
        reasons.push({ key: "escalated", text: `Goes to the next band up instead — ${others.join(up.order === "in" ? " → " : ", ")}` });
        break;
      }
    }
  }
  return { count: names.length, approvers: names, order, reasons, selfOnly: names.length === 0 };
}

export function approversLeft(req) {
  const signed = (req.approvals || []).filter((a) => a.round === req.round).map((a) => a.by);
  return (req.approverNames || []).filter((n) => !signed.includes(n));
}

// Whether this person can approve the request now: not theirs, not already
// signed this round, and their turn (in order) or on the list (any order).
export function canSignRequest(req, user) {
  if (req.status !== "pending") return false;
  if (req.requester?.id === user.id) return false;
  const left = approversLeft(req);
  if (!(req.approverNames || []).includes(user.name)) return false;
  return req.approvalOrder === "any" ? left.includes(user.name) : left[0] === user.name;
}

// ── Purchase → PO ───────────────────────────────────────────────────────────
// POs raised from a request carry requestId, and each PO line the request
// line it came from (requestLineId). Cancelled POs don't count.
const lineNetOf = (l) => Math.round((Number(l.qty) || 0) * (Number(l.price) || 0) * (1 - (Number(l.discount) || 0) / 100));

export function posForRequest(req, pos) {
  return (pos || []).filter((p) => p.requestId === req.id);
}

// Per request line: requested qty / amount, what's on live POs, what's left.
export function orderedByLine(req, pos) {
  const live = posForRequest(req, pos).filter((p) => p.status !== "cancelled");
  return (req.lines || []).map((l) => {
    let qty = 0, amount = 0;
    for (const p of live) for (const pl of p.lines || []) {
      if (pl.requestLineId !== l.id) continue;
      qty += Number(pl.qty) || 0;
      amount += lineNetOf(pl);
    }
    const reqQty = Number(l.qty) || 0;
    const leftQty = Math.max(0, reqQty - qty);
    return { line: l, reqQty, reqAmount: purchaseLineTotal(l), qty, amount, leftQty, done: qty >= reqQty };
  });
}

export function orderingState(req, pos) {
  const rows = orderedByLine(req, pos);
  const any = rows.some((r) => r.qty > 0);
  const all = rows.length > 0 && rows.every((r) => r.done);
  return { rows, state: all ? "ordered" : any ? "partial" : "none", pos: posForRequest(req, pos) };
}

// What a PO raised from this request may commit without its own approval:
// the approved total less what other live POs from it already commit.
export function requestHeadroom(req, pos, exceptPoId) {
  const others = posForRequest(req, pos).filter((p) => p.status !== "cancelled" && p.id !== exceptPoId);
  const used = others.reduce((s, p) => s + (p.lines || []).reduce((t, l) => t + lineNetOf(l), 0), 0);
  return Math.max(0, requestTotal(req) - used);
}

// Ramp / Zip / Spendesk: the approved request is the PO approval. Ours, while
// it stays within the request: same vendor as suggested (or none suggested),
// and the PO's DPP within what's left of the request's approved total.
export function fromRequestCheck(req, po, pos, dpp) {
  if (!req || req.status !== "approved") return null;
  const headroom = requestHeadroom(req, pos, po?.id);
  const vendorOk = !req.vendor || req.vendor === po?.vendor;
  const amountOk = dpp <= headroom + 0.5;
  const within = vendorOk && amountOk;
  const why = [];
  if (!vendorOk) why.push("the vendor isn't the one on the request");
  if (!amountOk) why.push(`it's IDR ${Math.round(dpp - headroom).toLocaleString("id-ID")} above what's left of the request`);
  return {
    no: req.no, within, headroom,
    text: within
      ? `From approved ${req.no} and within it — approved on submit`
      : `From ${req.no}, but ${why.join(" and ")} — needs PO approval`,
  };
}

// ── Expense → journal ───────────────────────────────────────────────────────
// One line per expense line on its category's account, tagged with the
// request's department; one credit line to the payable (with the employee
// as payee) or to petty cash.
export function expenseJournal(req, { jeNumber, date, categories, payee, by }) {
  const cat = (k) => (categories || []).find((c) => c.key === k) || {};
  const dims = req.dept ? { dept: req.dept } : {};
  const debits = (req.lines || []).map((l) => {
    const code = l.account || cat(l.category).account || "6-2500";
    return {
      account_code: code, account_name: COA_BY_CODE[code]?.name || code,
      debit: expenseLineTotal(l), credit: 0,
      description: [l.merchant, l.desc].filter(Boolean).join(" — ") || cat(l.category).name,
      dimensions: dims,
    };
  });
  const total = requestTotal(req);
  const petty = req.paidBy === "petty";
  const credit = petty
    ? { account_code: PETTY_CASH_ACCOUNT, account_name: COA_BY_CODE[PETTY_CASH_ACCOUNT]?.name || "Petty Cash", debit: 0, credit: total, description: `Paid from petty cash — ${req.no}` }
    : { account_code: PAYABLE_ACCOUNT, account_name: COA_BY_CODE[PAYABLE_ACCOUNT]?.name || "Employee Reimbursements Payable", debit: 0, credit: total, description: `Reimbursement — ${req.no}`, payee, due_date: date };
  return {
    je_number: jeNumber, je_date: date, status: "pending",
    memo: `Expense request ${req.no} — ${req.purpose}`,
    reference: req.no, reference_type: "expense_request", reference_id: req.id,
    created_by: "Klay", created_date: date, posted_by: null, posted_date: null,
    attachments: (req.lines || []).filter((l) => l.receipt).map((l) => ({ name: l.receipt.name, size: l.receipt.size || 0, kind: "receipt" })),
    lines: [...debits, credit],
    history: [{ at: date, action: "created from an approved expense request", by: "Klay", note: `${req.no}, raised by ${req.requester?.name}` }],
  };
}

// Duplicate warning (Expensify / Mekari): the same amount on the same date
// at the same merchant on another live expense request.
export function duplicateLines(req, all) {
  const out = [];
  for (const l of req.lines || []) {
    if (!l.amount || !l.date) continue;
    const hit = (all || []).find((o) => o.id !== req.id && o.type === "expense" && !["rejected", "cancelled"].includes(o.status)
      && (o.lines || []).some((x) => Number(x.amount) === Number(l.amount) && x.date === l.date && String(x.merchant || "").trim().toLowerCase() === String(l.merchant || "").trim().toLowerCase()));
    if (hit) out.push({ lineId: l.id, other: hit.no });
  }
  return out;
}

// The progress a request shows. `ctx` gives what's outside the request: POs,
// the journal entry, and how much of it has been paid.
export function requestProgress(req, { pos, je, paidSoFar = 0 } = {}) {
  if (req.status === "draft") return req.sentBack ? "sentBack" : "draft";
  if (["pending", "rejected", "cancelled"].includes(req.status)) return req.status;
  if (req.type === "purchase") {
    if (req.status === "closed") return "closed";
    const st = orderingState(req, pos).state;
    return st === "ordered" ? "ordered" : st === "partial" ? "partial" : "toOrder";
  }
  if (!je || je.status === "pending" || je.status === "draft") return "toPost";
  if (req.paidBy === "petty") return "paid";
  const total = requestTotal(req);
  return paidSoFar >= total - 0.5 ? "paid" : "posted";
}
