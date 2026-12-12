// Purchase & Expense Requests — demo records (12 Dec 2026 draft).
// The demo clock is 23 Apr 2025. Requesters are the non-finance personas
// (Dimas — purchasing, Maya — warehouse, Eko — view only) plus Budi (AP);
// approvers follow Settings → Approval Workflow → Purchase / Expense Requests
// (Sari Dewanti, then Lutfi Hakim above the second band).

import { DEFAULT_EXPENSE_CATEGORIES, expenseJournal } from "../../lib/requests";
import { VENDORS } from "./vendors";

const ev = (type, action, by, at, note) => ({ type, action, by, at, ...(note ? { note } : {}) });
const who = (id, name) => ({ id, name });
const DIMAS = who("U005", "Dimas Prasetyo");
const MAYA = who("U006", "Maya Lestari");
const EKO = who("U007", "Eko Nugroho");
const BUDI = who("U003", "Budi Santoso");

const payeeOf = (userId) => {
  const v = VENDORS.find((x) => x.employeeOf === userId);
  return v ? { kind: "vendor", id: v.id, name: v.name } : null;
};
const receipt = (name, size = 184000) => ({ name, size });

export const REQUESTS = [
  // ── Purchase ──────────────────────────────────────────────────────────────
  {
    id: "req-0001", type: "purchase", no: "PR/2025/04/0001", status: "approved",
    requester: DIMAS, date: "2025-04-14", purpose: "Laptops for the three new sales hires starting 5 May",
    dept: "Sales", neededBy: "2025-05-02", vendor: "V001", deliverTo: "company",
    lines: [
      { id: "l1", desc: "Laptop 14\" i5 / 16 GB / 512 GB SSD", lineType: "goods", qty: 3, unit: "unit", price: 14500000 },
      { id: "l2", desc: "Laptop bag and wireless mouse set", lineType: "goods", qty: 3, unit: "set", price: 450000 },
    ],
    attachments: [{ name: "Penawaran-PT-Supplier-Elektronik.pdf", size: 412000 }],
    required: 2, approverNames: ["Sari Dewanti", "Lutfi Hakim"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in ≥ 10.000.000 — Sari Dewanti → Lutfi Hakim (in order)" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-15", round: 1 }, { by: "Lutfi Hakim", at: "2025-04-16", round: 1 }],
    audit: [
      ev("created", "Request created", "Dimas Prasetyo", "2025-04-14"),
      ev("submitted", "Submitted for approval — Sari Dewanti → Lutfi Hakim", "Dimas Prasetyo", "2025-04-14"),
      ev("approved", "Approved (1 of 2) — next: Lutfi Hakim", "Sari Dewanti", "2025-04-15"),
      ev("approved", "Approved — to order", "Lutfi Hakim", "2025-04-16"),
    ],
  },
  {
    id: "req-0002", type: "purchase", no: "PR/2025/04/0002", status: "pending",
    requester: MAYA, date: "2025-04-21", purpose: "Pallets and stretch film — the Cikarang warehouse runs out next week",
    dept: "Operations", neededBy: "2025-04-30", vendor: "V006", deliverTo: "other", deliverToOther: "Gudang Cikarang, Jl. Raya Cikarang No. 51",
    lines: [
      { id: "l1", desc: "Wooden pallet 120 × 100 cm", lineType: "goods", qty: 40, unit: "pcs", price: 85000 },
      { id: "l2", desc: "Stretch film 50 cm × 300 m", lineType: "goods", qty: 12, unit: "roll", price: 115000 },
    ],
    attachments: [],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 10.000.000,00 — Sari Dewanti" }],
    approvals: [],
    audit: [
      ev("created", "Request created", "Maya Lestari", "2025-04-21"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Maya Lestari", "2025-04-21"),
    ],
  },
  {
    id: "req-0003", type: "purchase", no: "PR/2025/04/0003", status: "draft",
    requester: EKO, date: "2025-04-17", purpose: "Six ergonomic chairs for the sales floor",
    dept: "Sales", neededBy: "2025-05-15", vendor: "", deliverTo: "company",
    lines: [{ id: "l1", desc: "Ergonomic office chair, mesh back", lineType: "goods", qty: 6, unit: "pcs", price: 1350000 }],
    attachments: [{ name: "quote-chairs-tokopedia.png", size: 220000 }],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 10.000.000,00 — Sari Dewanti" }],
    approvals: [],
    sentBack: { by: "Sari Dewanti", at: "2025-04-18", note: "Please get a second quote, from a vendor that can issue a faktur pajak." },
    audit: [
      ev("created", "Request created", "Eko Nugroho", "2025-04-17"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Eko Nugroho", "2025-04-17"),
      ev("sentBack", "Sent back for changes", "Sari Dewanti", "2025-04-18", "Please get a second quote, from a vendor that can issue a faktur pajak."),
    ],
  },
  // ── Expense ───────────────────────────────────────────────────────────────
  {
    id: "req-0004", type: "expense", no: "EXP/2025/04/0001", status: "pending",
    requester: EKO, date: "2025-04-22", purpose: "Client visit to PT Bersama Industri, Bandung (16–17 Apr)",
    dept: "Sales", paidBy: "me",
    lines: [
      { id: "l1", date: "2025-04-16", merchant: "KAI — Argo Parahyangan", category: "transport", desc: "Return train Jakarta–Bandung", amount: 450000, receipt: receipt("tiket-kai.pdf") },
      { id: "l2", date: "2025-04-16", merchant: "Hotel Santika Dago", category: "travel", desc: "1 night", amount: 1150000, receipt: receipt("invoice-santika.pdf"), faktur: true },
      { id: "l3", date: "2025-04-17", merchant: "Kopi Toko Djawa", category: "meals", desc: "Lunch with the client (3 pax)", amount: 685000, receipt: receipt("struk-kopi-djawa.jpg") },
    ],
    required: 2, approverNames: ["Sari Dewanti", "Lutfi Hakim"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in ≥ 2.000.000 — Sari Dewanti → Lutfi Hakim (in order)" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-22", round: 1 }],
    audit: [
      ev("created", "Request created", "Eko Nugroho", "2025-04-22"),
      ev("submitted", "Submitted for approval — Sari Dewanti → Lutfi Hakim", "Eko Nugroho", "2025-04-22"),
      ev("approved", "Approved (1 of 2) — next: Lutfi Hakim", "Sari Dewanti", "2025-04-22"),
    ],
  },
  {
    id: "req-0005", type: "expense", no: "EXP/2025/04/0002", status: "pending",
    requester: BUDI, date: "2025-04-23", purpose: "Taxi to the tax office (KPP Pratama Pancoran) to collect the SPT receipt",
    dept: "Finance", paidBy: "me",
    lines: [
      { id: "l1", date: "2025-04-22", merchant: "Bluebird", category: "transport", desc: "Office → KPP and back", amount: 186000, receipt: receipt("bluebird-e-receipt.pdf", 96000) },
    ],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 2.000.000,00 — Sari Dewanti" }],
    approvals: [],
    audit: [
      ev("created", "Request created", "Budi Santoso", "2025-04-23"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Budi Santoso", "2025-04-23"),
    ],
  },
  {
    id: "req-0006", type: "expense", no: "EXP/2025/04/0003", status: "approved",
    requester: DIMAS, date: "2025-04-18", purpose: "Courier and parking — sending samples to two vendors",
    dept: "Procurement", paidBy: "me", jeNumber: "JE-2025-0901",
    lines: [
      { id: "l1", date: "2025-04-17", merchant: "JNE", category: "courier", desc: "2 parcels, YES service", amount: 148000, receipt: receipt("resi-jne.jpg") },
      { id: "l2", date: "2025-04-17", merchant: "Parkir Mal Kota Kasablanka", category: "transport", desc: "Parking", amount: 15000, receipt: receipt("parkir.jpg", 42000) },
    ],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 2.000.000,00 — Sari Dewanti" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-21", round: 1 }],
    audit: [
      ev("created", "Request created", "Dimas Prasetyo", "2025-04-18"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Dimas Prasetyo", "2025-04-18"),
      ev("approved", "Approved — journal JE-2025-0901 waits for Finance", "Sari Dewanti", "2025-04-21"),
    ],
  },
  {
    id: "req-0007", type: "expense", no: "EXP/2025/04/0004", status: "approved",
    requester: MAYA, date: "2025-04-10", purpose: "Forklift fuel for the stock count weekend",
    dept: "Operations", paidBy: "petty", jeNumber: "JE-2025-0902",
    lines: [
      { id: "l1", date: "2025-04-12", merchant: "SPBU Pertamina 34.175", category: "fuel", desc: "Solar, 40 L", amount: 272000, receipt: receipt("struk-spbu.jpg", 61000) },
    ],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 2.000.000,00 — Sari Dewanti" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-11", round: 1 }],
    audit: [
      ev("created", "Request created", "Maya Lestari", "2025-04-10"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Maya Lestari", "2025-04-10"),
      ev("approved", "Approved — journal JE-2025-0902 waits for Finance", "Sari Dewanti", "2025-04-11"),
      ev("posted", "Journal JE-2025-0902 posted — paid from petty cash", "Sari Dewanti", "2025-04-11"),
    ],
  },
  {
    id: "req-0008", type: "expense", no: "EXP/2025/04/0005", status: "approved",
    requester: BUDI, date: "2025-04-15", purpose: "Team lunch after the March close",
    dept: "Finance", paidBy: "me", jeNumber: "JE-2025-0903",
    lines: [
      { id: "l1", date: "2025-04-14", merchant: "Bakmi GM Pancoran", category: "meals", desc: "AP team, 6 pax", amount: 640000, receipt: receipt("struk-bakmi-gm.jpg", 88000) },
    ],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 2.000.000,00 — Sari Dewanti" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-16", round: 1 }],
    audit: [
      ev("created", "Request created", "Budi Santoso", "2025-04-15"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Budi Santoso", "2025-04-15"),
      ev("approved", "Approved — journal JE-2025-0903 waits for Finance", "Sari Dewanti", "2025-04-16"),
      ev("posted", "Journal JE-2025-0903 posted — on the Payment list", "Lutfi Hakim", "2025-04-16"),
    ],
  },
  {
    id: "req-0009", type: "expense", no: "EXP/2025/04/0006", status: "rejected",
    requester: EKO, date: "2025-04-08", purpose: "Weekend trip to Bogor",
    dept: "Sales", paidBy: "me",
    lines: [
      { id: "l1", date: "2025-04-05", merchant: "Grab", category: "transport", desc: "Jakarta–Bogor", amount: 310000, receipt: receipt("grab-receipt.pdf", 70000) },
    ],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 2.000.000,00 — Sari Dewanti" }],
    approvals: [],
    rejection: { by: "Sari Dewanti", at: "2025-04-09", note: "No client meeting that weekend — personal travel isn't reimbursed." },
    audit: [
      ev("created", "Request created", "Eko Nugroho", "2025-04-08"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Eko Nugroho", "2025-04-08"),
      ev("rejected", "Rejected", "Sari Dewanti", "2025-04-09", "No client meeting that weekend — personal travel isn't reimbursed."),
    ],
  },
];

// The journals the approved expense requests wrote: one waiting for Finance,
// one posted to petty cash, one posted to the payable (so it's on Payment).
const byId = Object.fromEntries(REQUESTS.map((r) => [r.id, r]));
const je = (reqId, status, date, postedBy) => {
  const r = byId[reqId];
  const base = expenseJournal(r, { jeNumber: r.jeNumber, date, categories: DEFAULT_EXPENSE_CATEGORIES, payee: payeeOf(r.requester.id) });
  return status === "posted" ? { ...base, status, posted_by: postedBy, posted_date: date, history: [...base.history, { at: date, action: "approved and posted", by: postedBy, note: "" }] } : base;
};
export const REQUEST_JES = [
  je("req-0006", "pending", "2025-04-21"),
  je("req-0007", "posted", "2025-04-11", "Sari Dewanti"),
  je("req-0008", "posted", "2025-04-16", "Lutfi Hakim"),
];

export const employeePayeeOf = payeeOf;
