// Payment requests — the production model (Figma "Payment - Bank Recon",
// Ready to Build, 13 Dec 2026).
//
// A request asks for an AMOUNT of a bill's outstanding balance to be paid. It
// goes to the approvers the Approval Workflow names for that amount (Settings →
// Approval Workflow → Payments), in order or in any order. Once every approver
// has approved it, the amount is "ready to record"; recording the payment
// consumes it. Only one request is open on a bill at a time ("one round at a
// time"): a new one can be raised once the last one has been recorded,
// released, rejected or canceled.
//
// Every bill's outstanding balance therefore splits three ways:
//   pending approval   the open request, still being approved
//   ready to record    the open request, approved, not yet recorded
//   not requested yet  the rest
//
// Shapes (per bill, in PaymentsContext):
//   active: {
//     id, amount, recorded, requestedBy, requestedRole, requestedAt,
//     order: "in" | "any",
//     approvers: [{ id, name, role, status: "waiting" | "approved" | "rejected", at, note }],
//     status: "pending" | "approved",
//   } | null
//   requests: [ closed requests, newest last — same shape plus
//               status "approved" | "rejected" | "canceled", closedAt, reason ]
//   suggestion: { amount, date, by } | null — the last approver's suggestion
//               for the next request, shown on the bill

import { evaluate } from "./approvalWorkflow";

export const REQUEST_STATUS_META = {
  notyet:   { label: "Not Requested",    tone: "draft" },
  pending:  { label: "Pending Approval", tone: "review" },
  approved: { label: "Approved",         tone: "posted" },
  rejected: { label: "Rejected",         tone: "hold" },
  canceled: { label: "Canceled",         tone: "draft" },
  recorded: { label: "Recorded",         tone: "posted" },
};

// Who approves a request for this amount, in what order. The requester never
// approves their own request, so they are taken off the list.
export function approversFor(policy, amount, requestedBy) {
  const ev = evaluate(policy, amount);
  if (!ev || !ev.setUp) return { order: "in", approvers: [], setUp: false };
  const approvers = ev.approvers
    .filter((p) => p.name !== requestedBy)
    .map((p) => ({ id: p.id, name: p.name, role: p.role, status: "waiting", at: null }));
  return { order: ev.order, approvers, setUp: approvers.length > 0 };
}

// The bill's balance, split by where it sits in the request cycle.
export function amountsOf(bill, detail) {
  const total = bill?.total || 0;
  const outstanding = bill ? Math.max(0, bill.sisa != null ? bill.sisa : total) : 0;
  const a = detail?.active || null;
  const pending = a && a.status === "pending" ? a.amount : 0;
  const ready = a && a.status === "approved" ? Math.max(0, a.amount - (a.recorded || 0)) : 0;
  const notRequested = Math.max(0, outstanding - pending - ready);
  const history = detail?.history || [];
  return { total, paid: Math.max(0, total - outstanding), outstanding, pending, ready, notRequested, payments: history.length };
}

export const approvedCount = (a) => (a?.approvers || []).filter((x) => x.status === "approved").length;

// The approver whose turn it is (in order), or every waiting approver (any order).
export function waitingOn(a) {
  if (!a || a.status !== "pending") return [];
  const waiting = a.approvers.filter((x) => x.status === "waiting");
  return a.order === "in" ? waiting.slice(0, 1) : waiting;
}

export const canApprove = (a, userName) => waitingOn(a).some((x) => x.name === userName);

// The last approval completes the request — that approver may leave a
// suggestion for the next request when the request was for part of the bill.
export const isLastApproval = (a) => !!a && a.approvers.filter((x) => x.status === "waiting").length === 1;

// The request status a row shows: the open request, else Not Requested.
export function requestKeyOf(detail) {
  const a = detail?.active;
  if (!a) return "notyet";
  return a.status === "approved" ? "approved" : "pending";
}

// The legacy three-value axis other pages still read (Command Center, Vendor
// detail, bank recon): notyet / requested / approved.
export function legacyRequestOf(detail) {
  const k = requestKeyOf(detail);
  return k === "pending" ? "requested" : k;
}
