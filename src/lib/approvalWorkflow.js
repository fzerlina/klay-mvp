// Approval Workflow — who approves what, per module (Settings → Approval Workflow).
//
// Matches the built product (Figma "Settings › Approval Workflow", Dec 2026):
//
//   Trigger  →  Approval Gate  →  Outcome
//
// A module's gate is a list of named approvers. Transactions split the gate
// by amount thresholds; records (vendor, customer) have one list. Each list is
// approved either IN ORDER (one after another, drag to reorder) or in ANY
// ORDER (everyone gets it at once; it moves on when all of them approve).
//
// Thresholds are stored ascending by their floor. The first floor is always
// 0, so the ranges are contiguous by construction:
//   one threshold          → "of any amount"
//   lowest of several      → "is below <next floor>"
//   middle                 → "is at least <floor> up to <next floor − 0,01>"
//   highest                → "is at least <floor>"
//
// Prototype: in memory, read by the Purchase Orders flow today; the other
// modules' flows still use their own approval rules.

import { ROLE_CAPS, ROLES, USERS } from "../data/seed/roles";

// ── Modules ─────────────────────────────────────────────────────────────────
// `cap` is who may be picked as an approver. `noun` is what one record is
// called in the copy ("See who would approve a payment").
export const WORKFLOW_MODULES = [
  {
    key: "bill", group: "transactions", title: "Bills", page: "Bill Approval",
    noun: "bill", plural: "bills", article: "a", icon: "bill",
    desc: "Set who reviews vendor bills and how they approve.",
    trigger: "When a bill is submitted for review", outcome: "Approved",
    caps: ["ap.approve"],
  },
  {
    key: "invoice", group: "transactions", title: "Invoices", page: "Invoice Approval",
    noun: "invoice", plural: "invoices", article: "an", icon: "invoice",
    desc: "Set who reviews customer invoices and how they approve.",
    trigger: "When an invoice is submitted for review", outcome: "Approved",
    caps: ["ar.approve"],
  },
  {
    key: "payment", group: "transactions", title: "Payments", page: "Payment Approval",
    noun: "payment", plural: "payments", article: "a", icon: "payment",
    desc: "Set who reviews outgoing payments and how they approve.",
    trigger: "When a payment is submitted for review", outcome: "Approved",
    caps: ["ap.payment.authorize", "ap.approve"],
  },
  {
    key: "journal", group: "transactions", title: "Manual Journal", page: "Manual Journal Approval",
    noun: "journal entry", plural: "journal entries", article: "a", icon: "journal",
    desc: "Set who reviews manual journal entries and how they approve.",
    trigger: "When a journal entry is submitted for review", outcome: "Posted",
    caps: ["gl.approve"],
  },
  // Not in the Figma set — added on the PO branch (9 Dec 2026), same pattern.
  {
    key: "purchase_order", group: "transactions", title: "Purchase Orders", page: "Purchase Order Approval",
    noun: "purchase order", plural: "purchase orders", article: "a", icon: "po",
    desc: "Set who reviews purchase orders and how they approve.",
    trigger: "When a purchase order is submitted for review", outcome: "Approved",
    caps: ["purchasing.approve"],
  },
  // Purchase & Expense Requests (12 Dec 2026, draft — docs/research/
  // purchase-expense-request §7). Two cards rather than two gates on one card,
  // so the hub and the editor stay as they are. Approvers are named people per
  // amount band; "the requester's supervisor" needs a reporting line Klay
  // doesn't have yet (§8 Q3).
  {
    key: "purchase_request", group: "transactions", title: "Purchase Requests", page: "Purchase Request Approval",
    noun: "purchase request", plural: "purchase requests", article: "a", icon: "request",
    desc: "Set who approves requests to buy something before purchasing orders it.",
    trigger: "When a purchase request is submitted", outcome: "Approved — to order",
    caps: ["purchasing.approve"],
  },
  {
    key: "expense_request", group: "transactions", title: "Expense Requests", page: "Expense Request Approval",
    noun: "expense request", plural: "expense requests", article: "an", icon: "expense",
    desc: "Set who approves expense claims. Finance always approves last, which books the claim.",
    trigger: "When an expense request is submitted", outcome: "Approved — journal to post",
    caps: ["ap.approve", "gl.approve"],
  },
  {
    key: "vendor", group: "records", title: "Vendor", page: "Vendor Approval",
    noun: "vendor", plural: "vendors", article: "a", icon: "vendor",
    desc: "Set who reviews vendor records and how they approve.",
    trigger: "When a vendor is created or a key detail changes", outcome: "Approved",
    caps: ["ap.vendor.approve"], records: true,
  },
  {
    key: "customer", group: "records", title: "Customer", page: "Customer Approval",
    noun: "customer", plural: "customers", article: "a", icon: "customer",
    desc: "Set who reviews customer records and how they approve.",
    trigger: "When a customer is created or a key detail changes", outcome: "Approved",
    caps: ["ar.customer.approve"], records: true,
  },
];
export const MODULE_BY_KEY = Object.fromEntries(WORKFLOW_MODULES.map((m) => [m.key, m]));

export const ORDER_LABEL = { in: "In order", any: "Any order" };
export const ORDER_HELP = {
  in: "One after another, in this order. Drag to reorder.",
  any: "Everyone gets it at the same time. It moves on once all of them approve.",
};

// ── People ──────────────────────────────────────────────────────────────────
const roleHolds = (roleKey, cap) => {
  const dot = cap.indexOf(".");
  const mod = cap.slice(0, dot);
  const grant = cap.slice(dot + 1);
  const list = ROLE_CAPS[roleKey]?.[mod] || [];
  return list.includes(grant) || list.includes(cap) || list.includes("full");
};
const roleName = (k) => ROLES.find((r) => r.key === k)?.name || k;

export const userById = (id) => USERS.find((u) => u.id === id) || null;
export function initialsOf(name = "") {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase();
}
// A stable avatar colour per person.
const AVATAR_COLORS = ["#B88A00", "#1E9BB4", "#E2582F", "#2E4FD1", "#B83D08", "#4A7C59", "#7A4FB0"];
export function avatarColor(id = "") {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

// Everyone who can be put on this module's gate: active, and holding the
// module's approve capability through one of their roles.
export function approverCandidates(moduleKey) {
  const mod = MODULE_BY_KEY[moduleKey];
  return USERS
    .filter((u) => u.status === "Active")
    .map((u) => {
      const holding = (u.roleKeys || []).filter((rk) => mod.caps.some((c) => roleHolds(rk, c)));
      return holding.length ? { id: u.id, name: u.name, role: holding.map(roleName).join(" · ") } : null;
    })
    .filter(Boolean);
}
export function personOf(id) {
  const u = userById(id);
  if (!u) return { id, name: id, role: "" };
  return { id, name: u.name, role: (u.roleKeys || []).map(roleName).join(" · ") };
}

// ── Thresholds ──────────────────────────────────────────────────────────────
let seq = 0;
export const newThresholdId = () => `t${Date.now().toString(36)}${(seq++).toString(36)}`;

export function emptyWorkflow() {
  return { thresholds: [{ id: "t0", from: 0, approvers: [], order: "in" }] };
}

export const sortThresholds = (ts) => [...ts].sort((a, b) => a.from - b.from);
export const isSetUp = (wf) => !!wf && wf.thresholds.length > 0 && wf.thresholds.every((t) => t.approvers.length > 0);
export const hasAnyApprover = (wf) => !!wf && wf.thresholds.some((t) => t.approvers.length > 0);

const idr = (n) => Number(n).toLocaleString("id-ID");
export const fmtIdr = (n) => `IDR ${idr(n)}`;
export const fmtIdrCents = (n) => `IDR ${idr(n)},00`;
// The exclusive ceiling shown as the last cent below it: 10.000.000 → 9.999.999,99.
export const upToLabel = (ceiling) => `${idr(ceiling - 1)},99`;

// i indexes the ASCENDING list.
export function rangeKind(ts, i) {
  if (ts.length === 1) return "any";
  if (i === 0) return "below";
  if (i === ts.length - 1) return "atLeast";
  return "between";
}
// "Falls in range:" text in the test panel.
export function rangeLabel(ts, i) {
  const kind = rangeKind(ts, i);
  if (kind === "any") return "Any amount";
  if (kind === "below") return `< ${idr(ts[1].from)},00`;
  if (kind === "atLeast") return `≥ ${idr(ts[i].from)}`;
  return `${idr(ts[i].from)},00 – ${upToLabel(ts[i + 1].from)}`;
}
// Short phrase for the audit trail: "Add Sari Dewanti to any amount".
export function rangePhrase(ts, i) {
  const kind = rangeKind(ts, i);
  if (kind === "any") return "any amount";
  if (kind === "below") return `amounts below ${fmtIdr(ts[1].from)}`;
  if (kind === "atLeast") return `amounts from ${fmtIdr(ts[i].from)}`;
  return `${fmtIdr(ts[i].from)} – ${upToLabel(ts[i + 1].from)}`;
}

export function thresholdIndexFor(ts, amount) {
  let hit = 0;
  ts.forEach((t, i) => { if (amount >= t.from) hit = i; });
  return hit;
}

// Who approves this amount, in what order.
export function evaluate(wf, amount) {
  if (!wf || !wf.thresholds.length) return null;
  const ts = sortThresholds(wf.thresholds);
  const i = thresholdIndexFor(ts, Number(amount) || 0);
  const t = ts[i];
  return {
    index: i,
    range: rangeLabel(ts, i),
    order: t.order,
    approvers: t.approvers.map(personOf),
    setUp: t.approvers.length > 0,
  };
}

// ── Edits ───────────────────────────────────────────────────────────────────
// Adding a floor splits the range that contains it; the new upper part starts
// with no approvers (the Figma's "Add Threshold" flow).
export function addThreshold(wf, from) {
  if (!from || wf.thresholds.some((t) => t.from === from)) return wf;
  return { ...wf, thresholds: sortThresholds([...wf.thresholds, { id: newThresholdId(), from, approvers: [], order: "in" }]) };
}
// Removing a floor hands its range to the one below it.
export function removeThreshold(wf, id) {
  const t = wf.thresholds.find((x) => x.id === id);
  if (!t || t.from === 0) return wf;
  return { ...wf, thresholds: wf.thresholds.filter((x) => x.id !== id) };
}
export const patchThreshold = (wf, id, fn) => ({ ...wf, thresholds: wf.thresholds.map((t) => (t.id === id ? fn(t) : t)) });

// ── Audit ───────────────────────────────────────────────────────────────────
// What changed between the saved workflow and the one being saved, as the
// lines the Audit Trail tab shows. Thresholds are matched by floor.
export function diffWorkflows(before, after) {
  const lines = [];
  const bTs = sortThresholds(before.thresholds);
  const aTs = sortThresholds(after.thresholds);
  const bByFrom = new Map(bTs.map((t) => [t.from, t]));
  const aByFrom = new Map(aTs.map((t) => [t.from, t]));
  for (const t of bTs) if (t.from > 0 && !aByFrom.has(t.from)) lines.push(`Remove threshold ${fmtIdrCents(t.from)}`);
  for (const t of aTs) if (t.from > 0 && !bByFrom.has(t.from)) lines.push(`Add new threshold ${fmtIdrCents(t.from)}`);
  aTs.forEach((t, i) => {
    const prev = bByFrom.get(t.from);
    const where = rangePhrase(aTs, i);
    const was = new Set(prev?.approvers || []);
    const now = new Set(t.approvers);
    for (const id of t.approvers) if (!was.has(id)) lines.push(`Add ${personOf(id).name} to ${where}`);
    for (const id of prev?.approvers || []) if (!now.has(id)) lines.push(`Remove ${personOf(id).name} from ${where}`);
    if (prev && prev.order !== t.order && t.approvers.length > 1) lines.push(`Change ${where} to ${ORDER_LABEL[t.order].toLowerCase()}`);
    else if (prev && t.order === "in" && prev.approvers.join() !== t.approvers.join()
      && prev.approvers.length === t.approvers.length && [...was].every((id) => now.has(id))) {
      lines.push(`Reorder approvers for ${where}`);
    }
  });
  return lines;
}

// ── Seed ────────────────────────────────────────────────────────────────────
// Payments and POs are set up, Vendor too (a record example); the rest start
// "Not Set Up" so the hub shows both states.
export function seedWorkflows() {
  const wf = Object.fromEntries(WORKFLOW_MODULES.map((m) => [m.key, emptyWorkflow()]));
  wf.payment = {
    thresholds: [
      { id: "pay0", from: 0, approvers: ["U002"], order: "in" },
      { id: "pay1", from: 5000000, approvers: ["U002", "U010"], order: "any" },
      { id: "pay2", from: 10000000, approvers: ["U080", "U002", "U010"], order: "in" },
    ],
  };
  wf.purchase_order = {
    thresholds: [
      { id: "po0", from: 0, approvers: ["U002"], order: "in" },
      { id: "po1", from: 50000000, approvers: ["U002", "U010"], order: "in" },
    ],
  };
  // Bands from the Jurnal SOP blog's typical Indonesian bands; approvers are
  // the existing personas (no supervisor field yet).
  wf.purchase_request = {
    thresholds: [
      { id: "pr0", from: 0, approvers: ["U002"], order: "in" },
      { id: "pr1", from: 10000000, approvers: ["U002", "U010"], order: "in" },
    ],
  };
  wf.expense_request = {
    thresholds: [
      { id: "er0", from: 0, approvers: ["U002"], order: "in" },
      { id: "er1", from: 2000000, approvers: ["U002", "U010"], order: "in" },
    ],
  };
  wf.vendor = { thresholds: [{ id: "v0", from: 0, approvers: ["U002", "U010"], order: "in" }] };
  return wf;
}

export function seedAudit() {
  return {
    payment: [
      { text: `Add ${personOf("U010").name} to amounts from ${fmtIdr(10000000)}`, by: "Andi", at: "2026-06-12T14:26:00" },
      { text: `Add new threshold ${fmtIdrCents(10000000)}`, by: "Andi", at: "2026-06-12T14:25:00" },
      { text: `Add new threshold ${fmtIdrCents(5000000)}`, by: "Andi", at: "2026-06-12T14:14:00" },
    ],
    purchase_order: [
      { text: `Add new threshold ${fmtIdrCents(50000000)}`, by: "Andi", at: "2026-12-08T10:05:00" },
      { text: `Add ${personOf("U002").name} to any amount`, by: "Andi", at: "2026-12-08T10:02:00" },
    ],
    vendor: [
      { text: `Add ${personOf("U010").name} to any amount`, by: "Andi", at: "2026-05-20T09:12:00" },
      { text: `Add ${personOf("U002").name} to any amount`, by: "Andi", at: "2026-05-20T09:11:00" },
    ],
  };
}
