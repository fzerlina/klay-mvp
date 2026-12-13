// Purchase orders — demo records (prototype, 8 Dec 2026).
//
// One of each state the PO page has to show, dated around TODAY (23 Apr
// 2025). Four are tied to seed bills through the PO number on the bill
// (bills.js poNo), so billing progress is real, not typed in:
//   PO/2025/02/0001 ← BILL022  closed short on its line (vendor couldn't deliver the rest)
//   PO/2025/03/0002 ← BILL004  fully billed → closes itself
//   PO/2025/03/0003 ← BILL016  partly billed
//   PO/2025/04/0004 ← BILL021  open; its bill is still waiting approval
//   PO/2025/04/0011 ← the invoice Create Bill's demo scan reads (PO–Invoice
//                     Matching, 9 Dec 2026): laptops match, the installation
//                     is billed above the PO, the cables aren't on it.
//
// Matching cases (SME answers, 10 Dec 2026). Each bill is awaiting approval,
// so nothing is posted and the GL is untouched:
//   PO/2025/03/0003 ← BILL212  second bill for the rest of the AC repairs
//                     (1 PO billed across several bills)
//   PO/2025/04/0012 ← BILL209  box price above the PO → difference to accept
//   PO/2025/04/0013 ← BILL210  shipping on the bill → extra cost to accept
//   PO/2025/04/0014 ← BILL211  HDMI cables not on the PO → approved without PO
//   PO/2025/04/0015 ← BILL213  45 boxes of gloves billed, 40 ordered → qty above
//   PO/2025/04/0016 ← BILL214  approved for 150 of 200 shirts, rest overdue →
//                     "close short?" on the PO (approval is on the PO)
//   PO/2025/04/0017 ← BILL215  bill says 30 sets, GRN says 28 → bill on hold
//                     (approval is on the bill)
//
// Raised from purchase requests (13 Dec 2026), approved on submit within the
// request: PO/2025/04/0014 ← PR/2025/04/0004, PO/2025/04/0016 ← PR/2025/04/0005,
// PO/2025/04/0017 ← PR/2025/04/0006 (seed/requests.js).
//
// Lines: `account` for a service or expense, `itemId` for a catalogue item.
// `lineType` is "goods" or "service" (12 Dec 2026; see lineTypeOf). A line
// closed short carries `closed: { qty, amount, reason, by, at }`.
// `taxKey` is one of PO_TAX_CHOICES (lib/purchaseOrders.js).

const L = (id, desc, qty, unit, price, account, extra = {}) => ({ id, desc, qty, unit, price, discount: 0, account, taxKey: "ppn12dnl", ...extra });
const ev = (type, action, by, at, note) => ({ type, action, by, at, ...(note ? { note } : {}) });

export const PURCHASE_ORDERS = [
  {
    // Closed short per line (12 Dec 2026): 9 of 12 lots billed, 3 closed —
    // saved on the line, so the PO reads Closed by itself.
    id: "po-0001", poNo: "PO/2025/02/0001", status: "open",
    vendor: "V066", date: "2025-02-24", deliveryDate: "2025-03-05", terms: "NET 30", shipTo: "company",
    noteToVendor: "Kirim ke gudang Cikarang. Mohon sertakan surat jalan.", memo: "Packaging for Q1 production run.",
    createdBy: "Dimas Prasetyo", approvedAt: "2025-02-25",
    lines: [L("l1", "Material kemasan — lot 25 kg", 12, "lot", 4425000, "1-1300", {
      lineType: "goods",
      closed: { qty: 3, amount: 13275000, reason: "Vendor can only supply 9 of the 12 lots this season — the rest is cancelled.", by: "Sari Dewanti", at: "2025-03-12" },
    })],
    attachments: [{ name: "Penawaran-KencanaEnergi-0224.pdf", size: 182000 }],
    approvals: [{ by: "Sari Dewanti", at: "2025-02-25", round: 1 }], required: 1, round: 1,
    audit: [
      ev("created", "PO created", "Dimas Prasetyo", "2025-02-24"),
      ev("submitted", "Submitted for approval — needs 1", "Dimas Prasetyo", "2025-02-24"),
      ev("approved", "Approved", "Sari Dewanti", "2025-02-25"),
      ev("closed", "Closed short — Material kemasan — lot 25 kg", "Sari Dewanti", "2025-03-12", "Vendor can only supply 9 of the 12 lots this season — the rest is cancelled."),
    ],
  },
  {
    id: "po-0002", poNo: "PO/2025/03/0002", status: "open",
    vendor: "V004", date: "2025-03-03", deliveryDate: "2025-03-14", terms: "NET 45", shipTo: "company",
    noteToVendor: "Lingkup sesuai proposal 28 Feb 2025.", memo: "Internal audit Q1 — process review.",
    createdBy: "Sari Dewanti", approvedAt: "2025-03-04",
    lines: [L("l1", "Jasa Konsultasi — Audit Internal & Rekomendasi Proses", 1, "paket", 25000000, "6-2700")],
    attachments: [{ name: "Proposal-Audit-Q1.pdf", size: 420000 }],
    approvals: [{ by: "Lutfi Hakim", at: "2025-03-04", round: 1 }], required: 1, round: 1,
    audit: [
      ev("created", "PO created", "Sari Dewanti", "2025-03-03"),
      ev("submitted", "Submitted for approval — needs 1", "Sari Dewanti", "2025-03-03"),
      ev("approved", "Approved", "Lutfi Hakim", "2025-03-04"),
    ],
  },
  {
    id: "po-0003", poNo: "PO/2025/03/0003", status: "open",
    vendor: "V037", date: "2025-03-20", deliveryDate: "2025-04-30", terms: "NET 60", shipTo: "company",
    noteToVendor: "Perbaikan AC dikerjakan bertahap per lantai.", memo: "Office maintenance package — floors 1–6.",
    createdBy: "Budi Santoso", approvedAt: "2025-03-21",
    lines: [
      L("l1", "Cloud hosting — 9 bulan", 9, "bulan", 975000, "6-2600"),
      L("l2", "Lisensi software tahunan", 336, "seat", 12000, "6-2600"),
      L("l3", "Perbaikan AC — per unit", 66, "unit", 2550000, "6-3200"),
    ],
    attachments: [{ name: "Quote-HarapanTekstil-AC.pdf", size: 254000 }],
    approvals: [{ by: "Sari Dewanti", at: "2025-03-21", round: 1 }], required: 1, round: 1,
    audit: [
      ev("created", "PO created", "Budi Santoso", "2025-03-20"),
      ev("submitted", "Submitted for approval — needs 1", "Budi Santoso", "2025-03-20"),
      ev("approved", "Approved", "Sari Dewanti", "2025-03-21"),
    ],
  },
  {
    id: "po-0004", poNo: "PO/2025/04/0004", status: "open",
    vendor: "V038", date: "2025-04-01", deliveryDate: "2025-04-08", terms: "NET 45", shipTo: "company",
    noteToVendor: "", memo: "Printers & scanners for the new Bandung branch.",
    createdBy: "Dimas Prasetyo", approvedAt: "2025-04-02",
    lines: [
      L("l1", "AC & pendingin ruangan — filter", 27, "pcs", 6000, "1-6300", { lineType: "goods" }),
      L("l2", "Printer & scanner multifungsi", 38, "unit", 3025000, "1-6300", { lineType: "goods" }),
    ],
    attachments: [{ name: "Penawaran-SuryaTekstil.pdf", size: 98000 }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-02", round: 1 }], required: 1, round: 1,
    audit: [
      ev("created", "PO created", "Dimas Prasetyo", "2025-04-01"),
      ev("submitted", "Submitted for approval — needs 1", "Dimas Prasetyo", "2025-04-01"),
      ev("approved", "Approved", "Sari Dewanti", "2025-04-02"),
    ],
  },
  {
    id: "po-0005", poNo: "PO/2025/04/0005", status: "cancelled", cancelReason: "Shipment moved to our own fleet.",
    vendor: "V003", date: "2025-04-07", deliveryDate: "2025-04-14", terms: "NET 7", shipTo: "company",
    noteToVendor: "", memo: "April shipping — week 2.",
    createdBy: "Budi Santoso", approvedAt: "2025-04-07",
    lines: [L("l1", "Jasa Pengiriman — Paket April Minggu 2", 1, "paket", 15000000, "6-3100")],
    attachments: [],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-07", round: 1 }], required: 1, round: 1,
    audit: [
      ev("created", "PO created", "Budi Santoso", "2025-04-07"),
      ev("submitted", "Submitted for approval — needs 1", "Budi Santoso", "2025-04-07"),
      ev("approved", "Approved", "Sari Dewanti", "2025-04-07"),
      ev("cancelled", "Cancelled — nothing was billed", "Budi Santoso", "2025-04-09", "Shipment moved to our own fleet."),
    ],
  },
  {
    id: "po-0006", poNo: "PO/2025/04/0006", status: "open",
    vendor: "V002", date: "2025-04-10", deliveryDate: "2025-04-17", terms: "NET 15", shipTo: "company",
    noteToVendor: "Barang diantar ke lantai 3.", memo: "Paint & filler — meeting room refresh.",
    createdBy: "Budi Santoso", approvedAt: "2025-04-10",
    lines: [
      L("l1", "Cat tembok interior 20 L", 5, "pail", 1250000, "6-3200", { lineType: "goods" }),
      L("l2", "Plamir & dempul", 10, "kg", 250000, "6-3200", { lineType: "goods" }),
    ],
    attachments: [],
    approvals: [], required: 0, round: 1,
    audit: [
      ev("created", "PO created", "Budi Santoso", "2025-04-10"),
      ev("approved", "Approved on submit — below the approval band", "Budi Santoso", "2025-04-10"),
    ],
  },
  {
    id: "po-0007", poNo: "PO/2025/04/0007", status: "draft",
    vendor: "V007", date: "2025-04-15", deliveryDate: "2025-04-25", terms: "NET 14", shipTo: "company",
    noteToVendor: "Desain final terlampir.", memo: "Brochures & banners — May promo.",
    createdBy: "Dimas Prasetyo",
    rejection: { by: "Sari Dewanti", at: "2025-04-16", note: "Get a second quote — the last run cost Rp 9 jt for the same quantity." },
    lines: [
      L("l1", "Brosur A5 2 sisi, art paper 150 gsm", 5000, "lembar", 1800, "6-1200", { lineType: "goods" }),
      L("l2", "Banner flexi 3×1 m", 12, "pcs", 285000, "6-1200", { lineType: "goods" }),
    ],
    attachments: [],
    approvals: [], required: 1, round: 1,
    audit: [
      ev("created", "PO created", "Dimas Prasetyo", "2025-04-15"),
      ev("submitted", "Submitted for approval — needs 1", "Dimas Prasetyo", "2025-04-15"),
      ev("rejected", "Rejected — back to draft", "Sari Dewanti", "2025-04-16", "Get a second quote — the last run cost Rp 9 jt for the same quantity."),
    ],
  },
  {
    id: "po-0008", poNo: "PO/2025/04/0008", status: "pending",
    vendor: "V008", date: "2025-04-21", deliveryDate: "2025-05-01", terms: "NET 30", shipTo: "company",
    noteToVendor: "Kontrak 12 bulan, mulai 1 Mei 2025.", memo: "ERP server maintenance & IT support — 12 months.",
    createdBy: "Dimas Prasetyo",
    lines: [
      L("l1", "Software maintenance — 12 bulan", 12, "bulan", 3900000, "6-2700"),
      L("l2", "On-site IT support — 12 kunjungan", 12, "kunjungan", 1500000, "6-2700"),
    ],
    attachments: [{ name: "Quote-TSD-Maintenance-2025.pdf", size: 310000 }],
    approvals: [], required: 2, round: 1,
    requiredReasons: [
      { key: "band", delta: 1, text: "Base 1 — the total falls in the single-approval band" },
      { key: "new_scope", delta: 1, text: "+1 — a 12-month service contract" },
    ],
    audit: [
      ev("created", "PO created", "Dimas Prasetyo", "2025-04-21"),
      ev("submitted", "Submitted for approval — needs 2", "Dimas Prasetyo", "2025-04-21"),
    ],
  },
  {
    id: "po-0009", poNo: "PO/2025/04/0009", status: "pending",
    vendor: "V020", date: "2025-04-22", deliveryDate: "2025-05-15", terms: "NET 30", shipTo: "company",
    noteToVendor: "Garansi resmi 3 tahun. Instalasi termasuk.", memo: "Laptops for the new sales team (40 seats).",
    createdBy: "Budi Santoso",
    lines: [
      L("l1", "Laptop 14\" i7 / 16 GB / 512 GB SSD", 40, "unit", 14500000, "1-6300", { lineType: "goods" }),
      L("l2", "Docking station USB-C", 40, "unit", 1000000, "1-6300", { discount: 5, lineType: "goods" }),
    ],
    attachments: [{ name: "Penawaran-AgungElektronik.pdf", size: 205000 }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-22", round: 1 }], required: 2, round: 1,
    requiredReasons: [
      { key: "band", delta: 2, text: "Base 2 — the total falls in the dual-approval band" },
    ],
    audit: [
      ev("created", "PO created", "Budi Santoso", "2025-04-22"),
      ev("submitted", "Submitted for approval — needs 2", "Budi Santoso", "2025-04-22"),
      ev("approved", "Approved (1 of 2)", "Sari Dewanti", "2025-04-22"),
    ],
  },
  {
    id: "po-0010", poNo: "PO/2025/04/0010", status: "draft",
    vendor: "V006", date: "2025-04-23", deliveryDate: "2025-05-07", terms: "NET 30", shipTo: "company",
    noteToVendor: "", memo: "Corrugated boxes for May orders.",
    createdBy: "Dimas Prasetyo",
    lines: [
      L("l1", "Kardus double wall 40×30×30", 5000, "pcs", 6200, "1-1300", { lineType: "goods" }),
      L("l2", "Lakban coklat 48 mm", 200, "roll", 9500, "1-1300", { lineType: "goods" }),
    ],
    attachments: [],
    approvals: [], required: 0, round: 0,
    audit: [ev("created", "PO created", "Dimas Prasetyo", "2025-04-23")],
  },
  {
    id: "po-0011", poNo: "PO/2025/04/0011", status: "open",
    vendor: "V008", date: "2025-04-14", deliveryDate: "2025-04-21", terms: "NET 30", shipTo: "company",
    noteToVendor: "Instalasi di kantor Jakarta, lantai 5.", memo: "Laptops for the new finance hires, with network setup.",
    createdBy: "Dimas Prasetyo", approvedAt: "2025-04-15",
    lines: [
      L("l1", "Laptop Dell Latitude 5450", 5, "unit", 14500000, "1-6300", { lineType: "goods" }),
      L("l2", "Jasa instalasi & setup jaringan", 1, "paket", 7500000, "6-2700"),
    ],
    attachments: [{ name: "Quote-TSD-Laptops-0414.pdf", size: 188000 }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-15", round: 1 }], required: 1, round: 1,
    audit: [
      ev("created", "PO created", "Dimas Prasetyo", "2025-04-14"),
      ev("submitted", "Submitted for approval — needs 1", "Dimas Prasetyo", "2025-04-14"),
      ev("approved", "Approved", "Sari Dewanti", "2025-04-15"),
    ],
  },
  // ── Matching cases (10 Dec 2026) ─────────────────────────────────────────
  {
    id: "po-0012", poNo: "PO/2025/04/0012", status: "open",
    vendor: "V006", date: "2025-04-08", deliveryDate: "2025-04-16", terms: "NET 30", shipTo: "company",
    noteToVendor: "Kirim ke gudang Cikarang.", memo: "Shipping boxes and tape for April orders.",
    createdBy: "Dimas Prasetyo", approvedAt: "2025-04-09",
    lines: [
      L("l1", "Medium Cardboard Box", 4000, "pcs", 3800, "1-1300", { itemId: "ITM013" }),
      L("l2", "Clear Packing Tape 2 inch", 100, "roll", 9000, "1-1300", { itemId: "ITM016" }),
    ],
    attachments: [{ name: "Penawaran-KemasanNusantara-0408.pdf", size: 121000 }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-09", round: 1 }], required: 1, round: 1,
    audit: [
      ev("created", "PO created", "Dimas Prasetyo", "2025-04-08"),
      ev("submitted", "Submitted for approval — needs 1", "Dimas Prasetyo", "2025-04-08"),
      ev("approved", "Approved", "Sari Dewanti", "2025-04-09"),
    ],
  },
  {
    id: "po-0013", poNo: "PO/2025/04/0013", status: "open",
    vendor: "V007", date: "2025-04-09", deliveryDate: "2025-04-18", terms: "NET 30", shipTo: "company",
    noteToVendor: "Desain final terlampir. Kirim ke kantor Jakarta.", memo: "2026 desk calendars for customers.",
    createdBy: "Budi Santoso", approvedAt: "2025-04-10",
    lines: [L("l1", "Kalender meja 2026, 13 lembar", 500, "pcs", 35000, "6-1200", { lineType: "goods" })],
    attachments: [{ name: "Desain-Kalender-2026.pdf", size: 2400000 }],
    approvals: [{ by: "Sari Dewanti", at: "2025-04-10", round: 1 }], required: 1, round: 1,
    audit: [
      ev("created", "PO created", "Budi Santoso", "2025-04-09"),
      ev("submitted", "Submitted for approval — needs 1", "Budi Santoso", "2025-04-09"),
      ev("approved", "Approved", "Sari Dewanti", "2025-04-10"),
    ],
  },
  {
    id: "po-0014", poNo: "PO/2025/04/0014", status: "open", requestId: "req-0010", requestNo: "PR/2025/04/0004",
    vendor: "V020", date: "2025-04-11", deliveryDate: "2025-04-18", terms: "NET 30", shipTo: "company",
    noteToVendor: "", memo: "Second monitors for the finance team.",
    createdBy: "Dimas Prasetyo", approvedAt: "2025-04-11",
    lines: [L("l1", "Monitor 24\" IPS Full HD", 10, "unit", 2400000, "1-6300", { lineType: "goods", requestLineId: "l1" })],
    attachments: [{ name: "Penawaran-AgungElektronik-Monitor.pdf", size: 96000 }],
    approvals: [], required: 0, round: 1,
    audit: [
      ev("created", "PO created from PR/2025/04/0004", "Dimas Prasetyo", "2025-04-11"),
      ev("approved", "Approved on submit — within the approved request PR/2025/04/0004", "Dimas Prasetyo", "2025-04-11"),
    ],
  },
  {
    id: "po-0015", poNo: "PO/2025/04/0015", status: "open",
    vendor: "V002", date: "2025-04-14", deliveryDate: "2025-04-21", terms: "NET 15", shipTo: "company",
    noteToVendor: "Diantar ke gudang produksi.", memo: "Cleaning supplies for the production floor.",
    createdBy: "Budi Santoso", approvedAt: "2025-04-14",
    lines: [
      L("l1", "Nitrile Gloves", 40, "box", 85000, "6-2500", { itemId: "ITM011" }),
      L("l2", "Industrial Cleaning Fluid", 20, "jerigen", 120000, "6-2500", { itemId: "ITM012" }),
    ],
    attachments: [],
    approvals: [], required: 0, round: 1,
    audit: [
      ev("created", "PO created", "Budi Santoso", "2025-04-14"),
      ev("approved", "Approved on submit — below the approval band", "Budi Santoso", "2025-04-14"),
    ],
  },
  // Short delivery (SME, 11 Dec 2026): 150 of 200 shirts arrived and were
  // billed; the rest is overdue → the PO suggests closing short.
  {
    id: "po-0016", poNo: "PO/2025/04/0016", status: "open", requestId: "req-0011", requestNo: "PR/2025/04/0005",
    vendor: "V007", date: "2025-04-02", deliveryDate: "2025-04-11", terms: "NET 30", shipTo: "company",
    noteToVendor: "Bordir logo di dada kiri. Ukuran sesuai lampiran.", memo: "Polo shirts for the sales event team.",
    createdBy: "Dimas Prasetyo", approvedAt: "2025-04-03",
    lines: [L("l1", "Kaos polo seragam, bordir logo", 200, "pcs", 85000, "6-1200", { lineType: "goods", requestLineId: "l1" })],
    attachments: [{ name: "Ukuran-Kaos-Event.xlsx", size: 24000 }],
    approvals: [], required: 0, round: 1,
    audit: [
      ev("created", "PO created from PR/2025/04/0005", "Dimas Prasetyo", "2025-04-02"),
      ev("approved", "Approved on submit — within the approved request PR/2025/04/0005", "Dimas Prasetyo", "2025-04-02"),
    ],
  },
  // Bill ≠ goods received (SME, 11 Dec 2026): 28 of 30 sets received, the
  // bill says 30 → the bill is on hold until checked against the GRN.
  {
    id: "po-0017", poNo: "PO/2025/04/0017", status: "open", requestId: "req-0012", requestNo: "PR/2025/04/0006",
    vendor: "V020", date: "2025-04-07", deliveryDate: "2025-04-15", terms: "NET 30", shipTo: "company",
    noteToVendor: "", memo: "Wireless keyboard & mouse sets for the call centre.",
    createdBy: "Budi Santoso", approvedAt: "2025-04-07",
    lines: [L("l1", "Keyboard & mouse wireless set", 30, "set", 350000, "1-6300", { lineType: "goods", requestLineId: "l1" })],
    attachments: [],
    approvals: [], required: 0, round: 1,
    audit: [
      ev("created", "PO created from PR/2025/04/0006", "Budi Santoso", "2025-04-07"),
      ev("approved", "Approved on submit — within the approved request PR/2025/04/0006", "Budi Santoso", "2025-04-07"),
    ],
  },
];
