// Invoice workflow + exception helpers, shared by the Invoices list, the
// upload-path Create form and the Invoice detail page. Mirrors lib/billStatus.js
// and lib/reviewWorkflow.js for AR, following the production AR design
// (Figma "Account-Receivable", Ready to Build — adopted 9 Dec 2026):
//
//   Draft → Pending Review → Approved → Posted, plus On Hold and Canceled.
//
// `approval` on the record carries the stage:
//   draft · review · approved · hold · canceled · sent / issued (= Posted)
// "sent" is the seed's posted value and "issued" is what the template path
// writes when its PDF is downloaded; both read as Posted, so every report that
// already keys on "not draft" keeps working. arAging counts Posted only.

import { daysSince } from "./clock";
import { CUSTOMERS } from "../data/seed/customers";

export const STATUS_LABEL = {
  DRAFT: "Draft",
  PENDING_REVIEW: "Pending Review",
  APPROVED: "Approved",
  ON_HOLD: "On Hold",
  POSTED: "Posted",
  CANCELED: "Canceled",
};

// Journal-status pill tone: Draft grey, Pending Review amber, Approved blue,
// On Hold red, Posted green, Canceled grey.
export const JOURNAL_TONE = {
  DRAFT: "draft", PENDING_REVIEW: "review", APPROVED: "approved",
  ON_HOLD: "hold", POSTED: "posted", CANCELED: "draft",
};

export function workflowStatus(inv) {
  switch (inv?.approval) {
    case "draft": return "DRAFT";
    case "review": return "PENDING_REVIEW";
    case "approved": return "APPROVED";
    case "hold": return "ON_HOLD";
    case "canceled": return "CANCELED";
    default: return "POSTED"; // sent · issued · (list-only) auto / anomaly
  }
}

export const isPosted = (inv) => workflowStatus(inv) === "POSTED";

// The number to show for an invoice. Klay gives it its own number when it
// posts; before that, an uploaded invoice shows the number printed on its PDF.
export function displayNo(inv) {
  if (inv?.invNo && inv.invNo !== "—") return inv.invNo;
  return inv?.pdf?.uploadedNo || inv?.id || "—";
}

// How the invoice came in: uploaded PDF, a KLAY template, or recurring.
export function sourceChannelFor(inv) {
  if (inv?.recurring) return "recurring";
  if (inv?.source === "upload") return "upload";
  return "template";
}

// Net receivable — what the customer actually pays: total less the PPh 23
// they withhold. PPh 23 is booked when the invoice posts (Dr Prepaid PPh 23),
// so AR carries the net (decided 9 Dec 2026, per the production design).
export function netReceivable(inv) {
  return (inv?.total || 0) - (inv?.pph23 || 0);
}

// ─── Exceptions ("Needs Your Attention") ─────────────────────────────────────
// Severity ladder as on Bills: BLOCKING stops Submit / Post until fixed;
// REVIEW and ADVISORY can be marked "This is Correct". Resolutions live on the
// record as `flagResolutions: { [flagId]: { how: "correct" | "fixed", by, at } }`.

export const SEVERITY = { BLOCKING: "BLOCKING", REVIEW: "REVIEW", ADVISORY: "ADVISORY" };
export const SEVERITY_LABEL = { BLOCKING: "Blocking", REVIEW: "Need Review", ADVISORY: "Advisory" };
const BIG_TRANSACTION = 50_000_000;

const fmt = (n) => Number(n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Per-customer stats over the other invoices, built once per list render.
export function buildFlagContext(invoices) {
  const byCustomer = new Map();
  for (const i of invoices) {
    if (!i.customer) continue;
    if (!byCustomer.has(i.customer)) byCustomer.set(i.customer, []);
    byCustomer.get(i.customer).push(i);
  }
  return { byCustomer };
}

export function computeInvoiceFlags(inv, ctx) {
  const flags = [];
  if (!inv) return flags;
  const posted = isPosted(inv) || inv.approval === "canceled";
  if (posted) return flags;

  if (inv.source === "upload" && !inv.pdf?.uploadedNo) {
    flags.push({
      id: "inv_no_unread", severity: SEVERITY.BLOCKING, field: "invNo",
      label: "Invoice number couldn't be read",
      detail: "The scan was unreadable here — type the invoice number.",
    });
  }
  if (!inv.customer) {
    flags.push({
      id: "no_customer", severity: SEVERITY.BLOCKING, field: "customer",
      label: "Customer is missing",
      detail: "Pick the customer this invoice is billed to.",
    });
  }

  const others = (ctx?.byCustomer?.get(inv.customer) || []).filter((o) => o.id !== inv.id && isPosted(o));
  if (others.length >= 2) {
    const avg = others.reduce((s, o) => s + (o.total || 0), 0) / others.length;
    if (avg > 0 && inv.total > avg * 1.5) {
      flags.push({
        id: "amount_unusual", severity: SEVERITY.REVIEW, field: "total",
        label: "Amount looks unusual",
        detail: `IDR ${fmt(inv.total)} is ${(inv.total / avg).toFixed(1)}× higher than this customer's typical IDR ${fmt(avg)} across ${others.length} invoices.`,
      });
    }
  }
  const dup = (ctx?.byCustomer?.get(inv.customer) || []).find((o) =>
    o.id !== inv.id && o.total === inv.total && o.approval !== "canceled" &&
    Math.abs(daysSince(o.date, inv.date)) <= 30);
  if (dup) {
    flags.push({
      id: "possible_duplicate", severity: SEVERITY.REVIEW, field: "total",
      label: "Possible duplicate",
      detail: `Same customer and amount as ${displayNo(dup)} within 30 days.`,
    });
  }
  const cust = CUSTOMERS.find((c) => c.id === inv.customer);
  if (cust?.creditLimit && (cust.ar || 0) + (inv.total || 0) > cust.creditLimit) {
    flags.push({
      id: "credit_limit", severity: SEVERITY.REVIEW, field: "customer",
      label: "Over the credit limit",
      detail: `This invoice takes ${cust.name} past its IDR ${fmt(cust.creditLimit)} credit limit.`,
    });
  }
  if (inv.returned) {
    flags.push({
      id: "returned", severity: SEVERITY.REVIEW, field: null,
      label: "Returned by the approver",
      detail: inv.returned.reason || "Sent back for changes.",
    });
  }
  if ((inv.total || 0) > BIG_TRANSACTION) {
    flags.push({
      id: "big_transaction", severity: SEVERITY.ADVISORY, field: "total",
      label: "Big transaction",
      detail: `Total IDR ${fmt(inv.total)} exceeds the IDR ${fmt(BIG_TRANSACTION)} threshold.`,
    });
  }
  return flags;
}

export function invoiceFlags(inv, ctx) {
  const res = inv?.flagResolutions || {};
  return computeInvoiceFlags(inv, ctx).map((f) => ({ ...f, status: res[f.id] ? "resolved" : "open", resolution: res[f.id] || null }));
}

// Counts by severity, open only. Same shape as reviewWorkflow.flagSummary so
// the list's exception line reads the same on Bills and Invoices.
export function flagSummary(inv, ctx) {
  const flags = invoiceFlags(inv, ctx);
  const open = flags.filter((f) => f.status === "open");
  return {
    total: flags.length,
    openBlocking: open.filter((f) => f.severity === SEVERITY.BLOCKING).length,
    openReview: open.filter((f) => f.severity === SEVERITY.REVIEW).length,
    openAdvisory: open.filter((f) => f.severity === SEVERITY.ADVISORY).length,
    open: open.length,
    flags: flags.map((f) => ({ ...f, severity: SEVERITY_LABEL[f.severity] })),
    canSubmit: !open.some((f) => f.severity === SEVERITY.BLOCKING),
  };
}

// "Most urgent first": blocking exceptions, then items waiting on someone
// (Pending Review, On Hold), then overdue posted invoices by days late.
export function urgencyScore(inv, summary) {
  const ws = workflowStatus(inv);
  let s = 0;
  if (summary?.openBlocking) s += 5000;
  if (summary?.openReview) s += 2000;
  if (ws === "PENDING_REVIEW") s += 1500;
  if (ws === "ON_HOLD") s += 1200;
  if (ws === "APPROVED") s += 1000;
  if (ws === "DRAFT") s += 500;
  if (ws === "POSTED" && inv.payStatus !== "paid") {
    const late = daysSince(inv.due);
    if (Number.isFinite(late)) s += Math.max(0, late);
  }
  return s;
}
