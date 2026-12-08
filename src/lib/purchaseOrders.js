// Purchase orders — the record, its approval and how it meets the bills.
//
// Decisions (8 Dec 2026, docs/research/purchase-order §6):
//   • A PO is raised directly from the PO list. "From request" is a stub until
//     Purchase & Expense Request ships.
//   • A PO has its OWN approval, worked out by the same engine as payments
//     (lib/approvalPolicy.js): an amount band sets the base, add-only rules
//     can raise it, capped at MAX_APPROVALS. Its bands are its own table — a
//     PO commits spend, a payment releases cash.
//   • Two status dimensions, never merged: the RECORD status (who has acted)
//     and BILLING (how much has been invoiced against it). Only an approved
//     bill counts as billed — a draft bill does not (Xero's top complaint).
//   • Editing an approved PO goes back to approval only when the edit can
//     commit more money: a higher total, a different vendor, or new lines.

import { bandFor, MAX_APPROVALS } from "./approvalPolicy";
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

export const BILLING_LABEL = { none: "Not billed", partial: "Partly billed", full: "Fully billed", over: "Over-billed" };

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
  const remaining = Math.max(0, dpp - billed);
  const state = billed <= 0 ? "none" : billed > dpp ? "over" : billed >= dpp ? "full" : "partial";
  return { linked, billed, awaiting, remaining, ordered: dpp, state, pct: dpp ? Math.min(100, Math.round((billed / dpp) * 100)) : 0 };
}

// The status a PO shows. An open PO whose lines are fully billed closes
// itself (Brex / QBO / SAP B1 do the same) — there is nothing left to bill.
export function effectiveStatus(po, billing) {
  if (po.status === "open" && billing && (billing.state === "full" || billing.state === "over")) return "closed";
  return po.status;
}
export function closedReason(po, billing) {
  if (po.status === "closed") return po.closeReason || "Closed";
  if (effectiveStatus(po, billing) === "closed") return "Fully billed";
  return null;
}

// ── Approval policy (POs) ───────────────────────────────────────────────────
export const DEFAULT_PO_BANDS = [
  { id: "pb1", from: 0, approvals: 0 },
  { id: "pb2", from: 10000000, approvals: 1 },
  { id: "pb3", from: 500000000, approvals: 2 },
];

// Facts Klay already knows when a PO is submitted. Rules only ever ADD.
export const PO_ADD_RULES = [
  {
    key: "first_po",
    label: "First PO to this vendor",
    hint: "No earlier PO to this vendor has been approved.",
    why: "There is no history to compare the price against, so a second person reading the vendor and the quote is the only check available.",
    defaultOn: true,
  },
  {
    key: "vendor_unapproved",
    label: "Vendor not yet approved",
    hint: "The vendor record is still a draft.",
    why: "Committing spend to a vendor nobody has vetted is how fictitious suppliers get paid. One more pair of eyes until the vendor is approved.",
    defaultOn: true,
  },
  {
    key: "no_quote",
    label: "No vendor quote attached",
    hint: "Nothing attached to the PO.",
    why: "Without the vendor's quote the approver is approving a number with nothing behind it.",
    defaultOn: false,
  },
];

export function defaultPoPolicy() {
  return {
    bands: DEFAULT_PO_BANDS.map((b) => ({ ...b })),
    rules: Object.fromEntries(PO_ADD_RULES.map((r) => [r.key, r.defaultOn])),
  };
}

// What this PO needs, and why — the same shape as requiredApprovals().
//   ctx: { isFirstPo, vendorUnapproved, hasAttachment }
export function requiredPoApprovals(amount, ctx = {}, policy = defaultPoPolicy()) {
  const band = bandFor(policy.bands, amount);
  const base = band?.approvals ?? 0;
  const reasons = [{
    key: "band",
    delta: base,
    text: base === 0
      ? "No approval needed at this amount — approved when submitted"
      : `Base ${base} — the total falls in the ${base === 1 ? "single" : "dual"}-approval band`,
  }];
  const add = (key, text) => { if (policy.rules?.[key]) reasons.push({ key, delta: 1, text }); };
  if (ctx.isFirstPo) add("first_po", "+1 — first PO to this vendor");
  if (ctx.vendorUnapproved) add("vendor_unapproved", "+1 — the vendor record isn't approved yet");
  if (!ctx.hasAttachment) add("no_quote", "+1 — no vendor quote attached");
  const uncapped = reasons.reduce((s, r) => s + r.delta, 0);
  const count = Math.min(uncapped, MAX_APPROVALS);
  return { count, uncapped, capped: uncapped > count, reasons };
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

// Whether this person can sign the PO now: they hold Approve PO, didn't raise
// it, and haven't already signed this round.
export function canSignPo(po, user, hasCapability) {
  if (po.status !== "pending" || !hasCapability("purchasing.approve")) return false;
  if (po.createdBy === user.name) return false;
  // Whoever edited an approved PO doesn't approve their own change.
  if (po.previous && po.editedBy === user.name) return false;
  return !(po.approvals || []).some((a) => a.round === po.round && a.by === user.name);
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
