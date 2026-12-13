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
      ev("approved", "Approved — journal JE-2025-0901 waits for Finance's approval", "Sari Dewanti", "2025-04-21"),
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
      ev("approved", "Approved — journal JE-2025-0902 waits for Finance's approval", "Sari Dewanti", "2025-04-11"),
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
      ev("approved", "Approved — journal JE-2025-0903 waits for Finance's approval", "Sari Dewanti", "2025-04-16"),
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
  // ── More examples (13 Dec 2026) — one of every status. Three seed POs were
  // raised from requests (lib/requests orderedByLine reads their
  // requestLineId), so Ordered / Partially ordered / Closed are real:
  //   PR/2025/04/0004 → PO/2025/04/0014  every line on a PO      → Ordered
  //   PR/2025/04/0005 → PO/2025/04/0016  shirts ordered, caps not, then
  //                                      closed by purchasing    → Closed
  //   PR/2025/04/0006 → PO/2025/04/0017  keyboards ordered, headsets
  //                                      still to order          → Partially ordered
  {
    id: "req-0010", type: "purchase", no: "PR/2025/04/0004", status: "approved",
    requester: DIMAS, date: "2025-04-09", purpose: "Second monitors for the finance team",
    dept: "Finance", neededBy: "2025-04-18", vendor: "V020", deliverTo: "company",
    lines: [{ id: "l1", desc: "Monitor 24\" IPS Full HD", lineType: "goods", qty: 10, unit: "unit", price: 2400000 }],
    attachments: [{ name: "Penawaran-AgungElektronik-Monitor.pdf", size: 96000 }],
    required: 2, approverNames: ["Sari Dewanti", "Lutfi Hakim"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in ≥ 10.000.000 — Sari Dewanti → Lutfi Hakim (in order)" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-10", round: 1 }, { by: "Lutfi Hakim", at: "2025-04-10", round: 1 }],
    audit: [
      ev("created", "Request created", "Dimas Prasetyo", "2025-04-09"),
      ev("submitted", "Submitted for approval — Sari Dewanti → Lutfi Hakim", "Dimas Prasetyo", "2025-04-09"),
      ev("approved", "Approved (1 of 2) — next: Lutfi Hakim", "Sari Dewanti", "2025-04-10"),
      ev("approved", "Approved — to order", "Lutfi Hakim", "2025-04-10"),
      ev("po", "PO PO/2025/04/0014 raised from this request", "Dimas Prasetyo", "2025-04-11", "Within the request — approved on submit"),
    ],
  },
  {
    id: "req-0011", type: "purchase", no: "PR/2025/04/0005", status: "closed",
    requester: DIMAS, date: "2025-04-01", purpose: "Uniforms for the sales event team",
    dept: "Sales", neededBy: "2025-04-11", vendor: "V007", deliverTo: "company",
    lines: [
      { id: "l1", desc: "Kaos polo seragam, bordir logo", lineType: "goods", qty: 200, unit: "pcs", price: 85000 },
      { id: "l2", desc: "Topi bordir logo", lineType: "goods", qty: 100, unit: "pcs", price: 45000 },
    ],
    attachments: [{ name: "Ukuran-Kaos-Event.xlsx", size: 24000 }],
    required: 2, approverNames: ["Sari Dewanti", "Lutfi Hakim"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in ≥ 10.000.000 — Sari Dewanti → Lutfi Hakim (in order)" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-01", round: 1 }, { by: "Lutfi Hakim", at: "2025-04-02", round: 1 }],
    closeReason: "Caps dropped — the event organiser supplies them.",
    audit: [
      ev("created", "Request created", "Dimas Prasetyo", "2025-04-01"),
      ev("submitted", "Submitted for approval — Sari Dewanti → Lutfi Hakim", "Dimas Prasetyo", "2025-04-01"),
      ev("approved", "Approved (1 of 2) — next: Lutfi Hakim", "Sari Dewanti", "2025-04-01"),
      ev("approved", "Approved — to order", "Lutfi Hakim", "2025-04-02"),
      ev("po", "PO PO/2025/04/0016 raised from this request", "Dimas Prasetyo", "2025-04-02", "Within the request — approved on submit"),
      ev("closed", "Closed — nothing more to order", "Dimas Prasetyo", "2025-04-04", "Caps dropped — the event organiser supplies them."),
    ],
  },
  {
    id: "req-0012", type: "purchase", no: "PR/2025/04/0006", status: "approved",
    requester: MAYA, date: "2025-04-04", purpose: "Keyboards and headsets for the new call-centre desks",
    dept: "Operations", neededBy: "2025-04-25", vendor: "V020", deliverTo: "company",
    lines: [
      { id: "l1", desc: "Keyboard & mouse wireless set", lineType: "goods", qty: 30, unit: "set", price: 350000 },
      { id: "l2", desc: "USB headset with noise-cancelling mic", lineType: "goods", qty: 30, unit: "pcs", price: 275000 },
    ],
    attachments: [],
    required: 2, approverNames: ["Sari Dewanti", "Lutfi Hakim"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in ≥ 10.000.000 — Sari Dewanti → Lutfi Hakim (in order)" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-05", round: 1 }, { by: "Lutfi Hakim", at: "2025-04-07", round: 1 }],
    audit: [
      ev("created", "Request created", "Maya Lestari", "2025-04-04"),
      ev("submitted", "Submitted for approval — Sari Dewanti → Lutfi Hakim", "Maya Lestari", "2025-04-04"),
      ev("approved", "Approved (1 of 2) — next: Lutfi Hakim", "Sari Dewanti", "2025-04-05"),
      ev("approved", "Approved — to order", "Lutfi Hakim", "2025-04-07"),
      ev("po", "PO PO/2025/04/0017 raised from this request", "Budi Santoso", "2025-04-07", "Within the request — approved on submit"),
    ],
  },
  {
    id: "req-0013", type: "purchase", no: "PR/2025/04/0007", status: "closed",
    requester: EKO, date: "2025-04-03", purpose: "Projector for the small meeting room",
    dept: "Sales", neededBy: "2025-04-15", vendor: "", deliverTo: "company",
    lines: [{ id: "l1", desc: "Projector 3,600 lumens, HDMI", lineType: "goods", qty: 1, unit: "unit", price: 6800000 }],
    attachments: [],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 10.000.000,00 — Sari Dewanti" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-03", round: 1 }],
    closeReason: "Not needed — we borrowed the one from the Bekasi office.",
    audit: [
      ev("created", "Request created", "Eko Nugroho", "2025-04-03"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Eko Nugroho", "2025-04-03"),
      ev("approved", "Approved — to order", "Sari Dewanti", "2025-04-03"),
      ev("closed", "Closed — nothing more to order", "Dimas Prasetyo", "2025-04-08", "Not needed — we borrowed the one from the Bekasi office."),
    ],
  },
  {
    id: "req-0014", type: "purchase", no: "PR/2025/04/0008", status: "pending",
    requester: DIMAS, date: "2025-04-22", purpose: "Barcode scanners for the Cikarang warehouse",
    dept: "Operations", neededBy: "2025-05-09", vendor: "V020", deliverTo: "other", deliverToOther: "Gudang Cikarang, Jl. Raya Cikarang No. 51",
    lines: [{ id: "l1", desc: "Wireless barcode scanner 2D", lineType: "goods", qty: 12, unit: "unit", price: 1250000 }],
    attachments: [{ name: "Quote-Scanner-AgungElektronik.pdf", size: 120000 }],
    required: 2, approverNames: ["Sari Dewanti", "Lutfi Hakim"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in ≥ 10.000.000 — Sari Dewanti → Lutfi Hakim (in order)" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-22", round: 1 }],
    audit: [
      ev("created", "Request created", "Dimas Prasetyo", "2025-04-22"),
      ev("submitted", "Submitted for approval — Sari Dewanti → Lutfi Hakim", "Dimas Prasetyo", "2025-04-22"),
      ev("approved", "Approved (1 of 2) — next: Lutfi Hakim", "Sari Dewanti", "2025-04-22"),
    ],
  },
  {
    id: "req-0015", type: "purchase", no: "PR/2025/04/0009", status: "rejected",
    requester: MAYA, date: "2025-04-11", purpose: "Coffee machine for the pantry",
    dept: "Operations", neededBy: "", vendor: "", deliverTo: "company",
    lines: [{ id: "l1", desc: "Espresso machine, 2 groups", lineType: "goods", qty: 1, unit: "unit", price: 8900000 }],
    attachments: [],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 10.000.000,00 — Sari Dewanti" }],
    approvals: [],
    rejection: { by: "Sari Dewanti", at: "2025-04-14", note: "Not in this quarter's budget — raise it again in July." },
    audit: [
      ev("created", "Request created", "Maya Lestari", "2025-04-11"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Maya Lestari", "2025-04-11"),
      ev("rejected", "Rejected", "Sari Dewanti", "2025-04-14", "Not in this quarter's budget — raise it again in July."),
    ],
  },
  {
    id: "req-0016", type: "purchase", no: "PR/2025/04/0010", status: "cancelled",
    requester: EKO, date: "2025-04-15", purpose: "Standing desk for the sales lead",
    dept: "Sales", neededBy: "2025-04-30", vendor: "", deliverTo: "company",
    lines: [{ id: "l1", desc: "Electric standing desk 140 × 70 cm", lineType: "goods", qty: 1, unit: "unit", price: 4200000 }],
    attachments: [],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 10.000.000,00 — Sari Dewanti" }],
    approvals: [],
    cancelReason: "Found a spare one in storage.",
    audit: [
      ev("created", "Request created", "Eko Nugroho", "2025-04-15"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Eko Nugroho", "2025-04-15"),
      ev("cancelled", "Cancelled", "Eko Nugroho", "2025-04-16", "Found a spare one in storage."),
    ],
  },
  {
    id: "req-0017", type: "expense", no: "EXP/2025/04/0007", status: "approved",
    requester: EKO, date: "2025-04-20", purpose: "Booth day at the Jakarta trade fair (19 Apr)",
    dept: "Sales", paidBy: "me", jeNumber: "JE-2025-0904",
    lines: [
      { id: "l1", date: "2025-04-19", merchant: "Grab", category: "transport", desc: "Office → JIExpo Kemayoran and back, with samples", amount: 265000, receipt: receipt("grab-jiexpo.pdf", 72000) },
      { id: "l2", date: "2025-04-19", merchant: "Solaria JIExpo", category: "meals", desc: "Lunch for the booth team (5 pax)", amount: 610000, receipt: receipt("struk-solaria.jpg", 81000) },
      { id: "l3", date: "2025-04-19", merchant: "Indomaret", category: "office", desc: "Water, tape and name-tag holders", amount: 1385000, receipt: receipt("struk-indomaret.jpg", 64000), faktur: true },
    ],
    required: 2, approverNames: ["Sari Dewanti", "Lutfi Hakim"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in ≥ 2.000.000 — Sari Dewanti → Lutfi Hakim (in order)" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-21", round: 1 }, { by: "Lutfi Hakim", at: "2025-04-22", round: 1 }],
    audit: [
      ev("created", "Request created", "Eko Nugroho", "2025-04-20"),
      ev("submitted", "Submitted for approval — Sari Dewanti → Lutfi Hakim", "Eko Nugroho", "2025-04-20"),
      ev("approved", "Approved (1 of 2) — next: Lutfi Hakim", "Sari Dewanti", "2025-04-21"),
      ev("approved", "Approved — journal JE-2025-0904 waits for Finance's approval", "Lutfi Hakim", "2025-04-22"),
    ],
  },
  {
    id: "req-0018", type: "expense", no: "EXP/2025/04/0008", status: "draft",
    requester: MAYA, date: "2025-04-17", purpose: "Parking and tolls — collecting stock from the Bekasi supplier",
    dept: "Operations", paidBy: "me",
    lines: [
      { id: "l1", date: "2025-04-16", merchant: "Jasa Marga", category: "transport", desc: "Toll Cikarang–Bekasi, return", amount: 54000, receipt: receipt("etoll-history.png", 51000) },
      { id: "l2", date: "2025-04-16", merchant: "Parkir Summarecon Bekasi", category: "transport", desc: "Parking", amount: 20000, receipt: receipt("parkir-blur.jpg", 38000) },
    ],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 2.000.000,00 — Sari Dewanti" }],
    approvals: [],
    sentBack: { by: "Lutfi Hakim", at: "2025-04-19", note: "The parking receipt is unreadable — attach a clearer photo." },
    audit: [
      ev("created", "Request created", "Maya Lestari", "2025-04-17"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Maya Lestari", "2025-04-17"),
      ev("approved", "Approved — journal JE-2025-0905 waits for Finance's approval", "Sari Dewanti", "2025-04-18"),
      ev("sentBack", "Sent back by Finance — journal JE-2025-0905 voided", "Lutfi Hakim", "2025-04-19", "The parking receipt is unreadable — attach a clearer photo."),
    ],
  },
  {
    id: "req-0019", type: "expense", no: "EXP/2025/04/0009", status: "cancelled",
    requester: DIMAS, date: "2025-04-19", purpose: "JNE courier — vendor samples",
    dept: "Procurement", paidBy: "me",
    lines: [{ id: "l1", date: "2025-04-17", merchant: "JNE", category: "courier", desc: "2 parcels, YES service", amount: 148000, receipt: receipt("resi-jne.jpg") }],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 2.000.000,00 — Sari Dewanti" }],
    approvals: [],
    cancelReason: "Duplicate — already claimed on EXP/2025/04/0003.",
    audit: [
      ev("created", "Request created", "Dimas Prasetyo", "2025-04-19"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Dimas Prasetyo", "2025-04-19"),
      ev("cancelled", "Cancelled", "Dimas Prasetyo", "2025-04-19", "Duplicate — already claimed on EXP/2025/04/0003."),
    ],
  },
  // Approved expenses (13 Dec 2026): every approval in, Finance posted the
  // journal, the employee isn't paid yet — on the Payment list.
  {
    id: "req-0020", type: "expense", no: "EXP/2025/04/0010", status: "approved",
    requester: EKO, date: "2025-04-14", purpose: "Client dinner — PT Bersama Industri renewal",
    dept: "Sales", paidBy: "me", jeNumber: "JE-2025-0906",
    lines: [
      { id: "l1", date: "2025-04-11", merchant: "Remboelan Plaza Senayan", category: "meals", desc: "Dinner with the client (4 pax)", amount: 1240000, receipt: receipt("struk-remboelan.jpg", 92000) },
      { id: "l2", date: "2025-04-11", merchant: "Bluebird", category: "transport", desc: "Office → Senayan and back", amount: 168000, receipt: receipt("bluebird-0411.pdf", 74000) },
    ],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 2.000.000,00 — Sari Dewanti" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-15", round: 1 }],
    audit: [
      ev("created", "Request created", "Eko Nugroho", "2025-04-14"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Eko Nugroho", "2025-04-14"),
      ev("approved", "Approved — journal JE-2025-0906 waits for Finance's approval", "Sari Dewanti", "2025-04-15"),
      ev("posted", "Approved by Finance — journal JE-2025-0906 posted, on the Payment list", "Lutfi Hakim", "2025-04-16"),
    ],
  },
  {
    id: "req-0021", type: "expense", no: "EXP/2025/04/0011", status: "approved",
    requester: BUDI, date: "2025-04-07", purpose: "Brevet A & B tax course — April intake",
    dept: "Finance", paidBy: "me", jeNumber: "JE-2025-0907",
    lines: [
      { id: "l1", date: "2025-04-05", merchant: "IAI Jakarta", category: "training", desc: "Brevet A & B, 8 sessions", amount: 3750000, receipt: receipt("kwitansi-iai.pdf", 130000), faktur: true },
    ],
    required: 2, approverNames: ["Sari Dewanti", "Lutfi Hakim"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in ≥ 2.000.000 — Sari Dewanti → Lutfi Hakim (in order)" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-08", round: 1 }, { by: "Lutfi Hakim", at: "2025-04-09", round: 1 }],
    audit: [
      ev("created", "Request created", "Budi Santoso", "2025-04-07"),
      ev("submitted", "Submitted for approval — Sari Dewanti → Lutfi Hakim", "Budi Santoso", "2025-04-07"),
      ev("approved", "Approved (1 of 2) — next: Lutfi Hakim", "Sari Dewanti", "2025-04-08"),
      ev("approved", "Approved — journal JE-2025-0907 waits for Finance's approval", "Lutfi Hakim", "2025-04-09"),
      ev("posted", "Approved by Finance — journal JE-2025-0907 posted, on the Payment list", "Sari Dewanti", "2025-04-10"),
    ],
  },
  {
    id: "req-0022", type: "expense", no: "EXP/2025/04/0012", status: "approved",
    requester: MAYA, date: "2025-04-19", purpose: "Delivery van fuel and parking — Cikarang runs, week 3",
    dept: "Operations", paidBy: "me", jeNumber: "JE-2025-0908",
    lines: [
      { id: "l1", date: "2025-04-15", merchant: "SPBU Shell Cikarang", category: "fuel", desc: "V-Power Diesel, 35 L", amount: 518000, receipt: receipt("struk-shell.jpg", 58000) },
      { id: "l2", date: "2025-04-17", merchant: "SPBU Pertamina 34.175", category: "fuel", desc: "Dexlite, 30 L", amount: 387000, receipt: receipt("struk-pertamina.jpg", 57000) },
      { id: "l3", date: "2025-04-17", merchant: "Parkir Kawasan Jababeka", category: "transport", desc: "Parking, 3 days", amount: 45000 },
    ],
    required: 1, approverNames: ["Sari Dewanti"], approvalOrder: "in", round: 1,
    requiredReasons: [{ key: "range", text: "Total falls in < 2.000.000,00 — Sari Dewanti" }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-21", round: 1 }],
    audit: [
      ev("created", "Request created", "Maya Lestari", "2025-04-19"),
      ev("submitted", "Submitted for approval — Sari Dewanti", "Maya Lestari", "2025-04-19"),
      ev("approved", "Approved — journal JE-2025-0908 waits for Finance's approval", "Sari Dewanti", "2025-04-21"),
      ev("posted", "Approved by Finance — journal JE-2025-0908 posted, on the Payment list", "Lutfi Hakim", "2025-04-22"),
    ],
  },
];

// The journals the approved expense requests wrote: two waiting for Finance's
// approval, one posted to petty cash, four posted to the payable (so they're on Payment).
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
  je("req-0017", "pending", "2025-04-22"),
  je("req-0020", "posted", "2025-04-16", "Lutfi Hakim"),
  je("req-0021", "posted", "2025-04-10", "Sari Dewanti"),
  je("req-0022", "posted", "2025-04-22", "Lutfi Hakim"),
];

export const employeePayeeOf = payeeOf;
