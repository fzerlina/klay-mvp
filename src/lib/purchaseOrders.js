// Purchase orders — the record, its approval and how it meets the bills.
//
// Decisions (8 Dec 2026, docs/research/purchase-order §6):
//   • A PO is raised directly from the PO list. "From request" is a stub until
//     Purchase & Expense Request ships.
//   • A PO has its OWN approval: Settings → Approval Workflow → Purchase
//     Orders (lib/approvalWorkflow.js) — named approvers per amount
//     threshold, in order or in any order (9 Dec 2026, replacing the bands).
//   • Two status dimensions, never merged: the RECORD status (who has acted)
//     and BILLING (how much has been invoiced against it). Only an approved
//     bill counts as billed — a draft bill does not (Xero's top complaint).
//   • Editing an approved PO goes back to approval only when the edit can
//     commit more money: a higher total, a different vendor, or new lines.

import { evaluate, isSetUp } from "./approvalWorkflow";
import { computeTax } from "./invoiceTax";

// ── Record status ───────────────────────────────────────────────────────────
// draft → pending (waiting approval) → open (approved) → closed | cancelled.
// A rejection sends it back to draft with the approver's comment.
export const PO_STATUS_LABEL = {
  draft: "Draft",
  pending: "Waiting approval",
  open: "Open",
  closed: "Closed",
  cancelled: "Cancelled",
};
export const PO_STATUS_BADGE = {
  draft: "draft",
  pending: "review",
  open: "approved",
  closed: "scheduled",
  cancelled: "rejected",
};

export const BILLING_LABEL = { none: "Not billed", partial: "Partially billed", full: "Fully billed", over: "Over-billed" };

// ── Progress status (SME, 11 Dec 2026) ──────────────────────────────────────
// The one status a PO shows, like paid / partially paid on bills: once it's
// approved it reads Not billed → Partially billed → Fully billed, or Closed
// when purchasing stops it short (reason required; ordered qty stays as is).
// The record status (draft → pending → open → closed | cancelled) still
// drives what can be done; this is only what's shown. MVP tracks billing —
// goods receipt (GRN) comes later as a second "received" track.
export const PO_PROGRESS_LABEL = {
  draft: "Draft",
  pending: "Waiting approval",
  none: "Not billed",
  partial: "Partially billed",
  full: "Fully billed",
  short: "Closed",
  cancelled: "Cancelled",
};
export function poProgress(po, billing) {
  if (po.status === "draft" || po.status === "pending" || po.status === "cancelled") return po.status;
  if (effectiveStatus(po, billing) === "closed") {
    const fullyBilled = billing && (billing.state === "full" || billing.state === "over");
    return fullyBilled || !(billing?.closed > 0 || po.status === "closed") ? "full" : "short";
  }
  if (!billing || billing.state === "none") return "none";
  return billing.state === "partial" ? "partial" : "full";
}

// ── Line type (12 Dec 2026) ─────────────────────────────────────────────────
// Every PO line is Goods (billed — and later received — by qty) or a Service
// (billed by amount; later accepted, not received). A catalogue item takes
// its type from the item (item_type "service" → Service); an account line
// says which it is. Lines saved before this default to the old rule:
// catalogue item → Goods, account → Service.
export const LINE_TYPE_LABEL = { goods: "Goods", service: "Service" };
export const lineTypeOf = (l) => l?.lineType || (l?.itemId ? "goods" : "service");

// ── Close per line (12 Dec 2026) ────────────────────────────────────────────
// Purchasing closes what won't come on a line, with a reason. What was closed
// is saved on the line — { qty, amount, reason, by, at } — so it doesn't
// shift if a bill is rejected later, and so a goods receipt (GRN) can later
// close what wasn't received rather than what wasn't billed. Ordered qty is
// never changed. A PO whose every line is billed or closed reads Closed.
export function closedByLine(lineBilling) {
  return (lineBilling?.rows || []).filter((r) => r.line?.closed);
}

// The PO's closed total, from what was saved on its lines.
export const poClosedTotal = (po) => (po.lines || []).reduce((s, l) => s + (Number(l.closed?.amount) || 0), 0);

// ── Line tax ────────────────────────────────────────────────────────────────
// The PO keeps tax simple: PPN on the line or none. PPh 23 is withheld at the
// bill / payment, so the PO only notes it.
export const PO_TAX_CHOICES = [
  { key: "ppn12dnl", label: "PPN 12% × DPP nilai lain 11/12", short: "PPN 12% × 11/12", tax: { mode: "formula", rate: 12, base: "11/12" } },
  { key: "ppn11", label: "PPN 11%", short: "PPN 11%", tax: { mode: "formula", rate: 11, base: "1" } },
  { key: "none", label: "No PPN", short: "—", tax: null },
];
export const PO_TAX_BY_KEY = Object.fromEntries(PO_TAX_CHOICES.map((t) => [t.key, t]));

export const lineGross = (l) => (Number(l.qty) || 0) * (Number(l.price) || 0);
export const lineNet = (l) => Math.round(lineGross(l) * (1 - (Number(l.discount) || 0) / 100));

// DPP (after discounts), PPN, total — plus the DPP nilai lain base when any
// line uses the 11/12 formula, which the document shows but does not add.
export function poTotals(po) {
  let dpp = 0, ppn = 0, otherBase = 0, hasOtherBase = false;
  for (const l of po.lines || []) {
    const net = lineNet(l);
    dpp += net;
    const t = PO_TAX_BY_KEY[l.taxKey || "none"]?.tax;
    if (t) {
      const r = computeTax(net, t);
      ppn += r.amount;
      if (r.hasBase) { hasOtherBase = true; otherBase += r.taxBase; }
    }
  }
  return { dpp, ppn, total: dpp + ppn, otherBase, hasOtherBase };
}

// ── Billing ─────────────────────────────────────────────────────────────────
// Bills meet a PO through the PO number on the bill. Approved bills are
// billed; bills submitted for approval are shown as "awaiting"; drafts are
// listed but count for nothing. Compared on DPP — bills carry DPP.
export function linkedBills(po, bills) {
  return (bills || []).filter((b) => b.poNo && b.poNo === po.poNo);
}
export function poBilling(po, bills) {
  const linked = linkedBills(po, bills);
  const { dpp } = poTotals(po);
  const billed = linked.filter((b) => b.approval === "approved").reduce((s, b) => s + (b.dpp || 0), 0);
  const awaiting = linked.filter((b) => b.approval === "review").reduce((s, b) => s + (b.dpp || 0), 0);
  // Closed lines (12 Dec 2026) leave nothing to bill on what was closed.
  const closed = poClosedTotal(po);
  const remaining = Math.max(0, dpp - billed - closed);
  const state = billed <= 0 ? "none" : billed > dpp ? "over" : billed >= dpp ? "full" : "partial";
  const settled = dpp > 0 && billed + closed >= dpp - 1;
  return { linked, billed, awaiting, closed, remaining, settled, ordered: dpp, state, pct: dpp ? Math.min(100, Math.round((billed / dpp) * 100)) : 0 };
}

// The status a PO shows. An open PO whose lines are all billed — or billed
// up to what was closed on them — closes itself (Brex / QBO / SAP B1 do the
// same for fully billed): there is nothing left to bill.
export function effectiveStatus(po, billing) {
  if (po.status === "open" && billing && (billing.state === "full" || billing.state === "over" || billing.settled)) return "closed";
  return po.status;
}
export function closedReason(po, billing) {
  if (po.status === "closed") return po.closeReason || "Closed";
  if (effectiveStatus(po, billing) !== "closed") return null;
  return billing?.closed > 0 && billing.state !== "full" && billing.state !== "over" ? "Closed short" : "Fully billed";
}

// ── Approval (POs) ──────────────────────────────────────────────────────────
// Who approves a PO comes from Settings → Approval Workflow → Purchase Orders:
// the threshold its total (PPN included) falls in names the approvers and
// whether they sign in order or in any order. With no workflow set up, a PO
// is approved when it's submitted.
//   ctx is kept for the callers' shape; the workflow has no extra rules.
export function requiredPoApprovals(amount, ctx = {}, workflow = null) {
  // From an approved purchase request (12 Dec 2026 draft): the request was
  // the approval while the PO stays within it (lib/requests fromRequestCheck).
  if (ctx?.fromRequest?.within) {
    return { count: 0, uncapped: 0, capped: false, approvers: [], order: "in", fromRequest: true, reasons: [{ key: "request", text: ctx.fromRequest.text }] };
  }
  const r = workflow && isSetUp(workflow) ? evaluate(workflow, amount) : null;
  if (!r) {
    return {
      count: 0, uncapped: 0, capped: false, approvers: [], order: "in",
      reasons: [{ key: "none", text: "No approval workflow set up for purchase orders — approved when submitted" }],
    };
  }
  const names = r.approvers.map((p) => p.name);
  const many = names.length > 1;
  const where = r.range === "Any amount" ? "Any amount" : `Total falls in ${r.range}`;
  return {
    count: names.length, uncapped: names.length, capped: false,
    approvers: r.approvers, order: r.order, range: r.range,
    reasons: [{
      key: "range",
      text: `${where} — ${names.join(r.order === "in" ? " → " : ", ")}${many ? (r.order === "in" ? " (in order)" : " (any order)") : ""}`,
    }],
  };
}

export function approvalContext(po, pos, vendor) {
  // A PO coming back for re-approval was itself approved before, so it is
  // not the first to this vendor — unless the edit changed the vendor.
  const approvedBefore = !!po.approvedAt && (!po.previous || po.previous.vendor === po.vendor);
  const isFirstPo = !approvedBefore && !(pos || []).some((p) => p.id !== po.id && p.vendor === po.vendor && (p.approvedAt || ["open", "closed"].includes(p.status)));
  return {
    isFirstPo,
    vendorUnapproved: vendor ? vendor.approval === "pending_approval" : false,
    hasAttachment: (po.attachments || []).length > 0,
  };
}

// Whether this person can sign the PO now. They didn't raise it (or edit it
// after approval) and haven't signed this round. When the PO carries the
// workflow's approvers: in order, it must be their turn; in any order, they
// must be on the list. Older POs without a list fall back to Approve PO.
export function canSignPo(po, user, hasCapability) {
  if (po.status !== "pending") return false;
  if (po.createdBy === user.name) return false;
  if (po.previous && po.editedBy === user.name) return false;
  const signed = (po.approvals || []).filter((a) => a.round === po.round).map((a) => a.by);
  if (signed.includes(user.name)) return false;
  if ((po.approverNames || []).length) {
    const left = po.approverNames.filter((n) => !signed.includes(n));
    return po.approvalOrder === "any" ? left.includes(user.name) : left[0] === user.name;
  }
  return hasCapability("purchasing.approve");
}

// Who still has to sign this round (in order: the next one first).
export function poApproversLeft(po) {
  const signed = (po.approvals || []).filter((a) => a.round === po.round).map((a) => a.by);
  return (po.approverNames || []).filter((n) => !signed.includes(n));
}

// ── Edits after approval ────────────────────────────────────────────────────
// Returns the reasons an edit to an approved PO must go back to approval, or
// [] when it can apply directly (notes, dates, a lower total).
export function reapprovalReasons(before, after) {
  const reasons = [];
  const tb = poTotals(before).total, ta = poTotals(after).total;
  if (ta > tb) reasons.push(`Total goes up from Rp ${tb.toLocaleString("id-ID")} to Rp ${ta.toLocaleString("id-ID")}`);
  if (before.vendor !== after.vendor) reasons.push("Vendor changed");
  const beforeIds = new Set((before.lines || []).map((l) => l.id));
  const added = (after.lines || []).filter((l) => !beforeIds.has(l.id)).length;
  if (added) reasons.push(`${added} line${added === 1 ? "" : "s"} added`);
  return reasons;
}

// A date as YYYY-MM-DD in local time (toISOString would shift to UTC and
// land a day early in Jakarta).
export const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// ── Numbering ───────────────────────────────────────────────────────────────
// PO/YYYY/MM/NNNN — the running number continues across months.
export function nextPoNumber(pos, date, prefix = "PO") {
  const max = (pos || []).reduce((m, p) => {
    const n = parseInt(String(p.poNo || "").split("/").pop(), 10);
    return isNaN(n) ? m : Math.max(m, n);
  }, 0);
  const [y, mo] = String(date).split("-");
  return `${prefix}/${y}/${mo}/${String(max + 1).padStart(4, "0")}`;
}

// ── "PO required" policy ───────────────────────────────────────────────────
// off | warn | required. Applies to bills from `threshold` (DPP) up, except
// vendors on the exempt list (utilities, rent, government…).
export const DEFAULT_PO_REQUIREMENT = { mode: "warn", threshold: 5000000, exemptVendors: ["V010"] };

export const PO_MODE_LABEL = {
  off: "Off",
  warn: "Warn",
  required: "Required",
};

// Whether a bill falls under the policy, and what happens. A bill with a PO
// linked, an override on record, or an exempt vendor passes.
export function poCheckForBill(bill, rule = DEFAULT_PO_REQUIREMENT) {
  const hasPo = !!bill.poNo && bill.poNo !== "—";
  if (rule.mode === "off" || hasPo) return { applies: false };
  if ((rule.exemptVendors || []).includes(bill.vendor)) return { applies: false, exempt: true };
  if ((bill.dpp || 0) < (rule.threshold || 0)) return { applies: false, belowThreshold: true };
  if (bill.poOverride) return { applies: true, overridden: true, blocks: false, mode: rule.mode };
  return { applies: true, blocks: rule.mode === "required", mode: rule.mode };
}
