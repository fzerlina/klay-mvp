// Invoice PDF templates — built by KLAY, not by the client (decided 4 Dec 2026).
//
// Templates follow what the company sells (Goods, Services, Simple), because
// that is what changes the fields an invoice needs. Language is NOT a
// template: the user picks Bilingual, Bahasa or English on each invoice.
//
// When creating an invoice the user picks a template first, then may remove
// or add fields for THAT invoice only. Those edits are saved on the invoice
// (`invoice.pdf.layout`) and never change the template.
//
// Order is fixed: no reordering (decided 4 Dec 2026). Every field has one
// place, the order of INVOICE_FIELDS below, so an added field lands where it
// belongs. Locked fields are what an invoice needs to be valid or to age in AR
// (number, dates, customer, line description and amount, total): they can't
// be removed.
//
// Not yet: down payment / progress billing (termin), export (FX, SWIFT,
// Incoterms) and proforma — see the Document Engine plan. PPN fields join
// every template once output VAT is switched on (MVP invoices carry DPP only).

export const INVOICE_SECTIONS = [
  { key: "details",    label: "Invoice details" },
  { key: "parties",    label: "Customer" },
  { key: "lines",      label: "Line columns" },
  { key: "totals",     label: "Totals" },
  { key: "payment",    label: "Payment details" },
  { key: "notes",      label: "Notes" },
  { key: "signatures", label: "Signatures" },
];

// Every field a KLAY template can place, with its English and Bahasa label,
// in the order it prints. The form always shows `en`; the PDF follows the
// invoice's language. Template layouts must follow this order.
export const INVOICE_FIELDS = {
  // Invoice details (top-right of the PDF)
  invNo:         { section: "details", en: "Invoice No.", id: "No. Faktur", locked: true },
  date:          { section: "details", en: "Invoice Date", id: "Tanggal", locked: true },
  due:           { section: "details", en: "Due Date", id: "Jatuh Tempo", locked: true },
  terms:         { section: "details", en: "Payment Terms", id: "Termin" },
  custPO:        { section: "details", en: "Customer PO", id: "No. PO" },
  deliveryNote:  { section: "details", en: "Delivery Note No.", id: "No. Surat Jalan" },
  deliveryDate:  { section: "details", en: "Delivery Date", id: "Tgl. Kirim" },
  reference:     { section: "details", en: "Contract / Ref. No.", id: "No. Kontrak / Ref." },
  servicePeriod: { section: "details", en: "Service Period", id: "Periode Jasa" },
  salesperson:   { section: "details", en: "Salesperson", id: "Sales" },

  // Customer blocks
  billTo:        { section: "parties", en: "Bill To", id: "Ditagihkan Kepada", locked: true },
  shipTo:        { section: "parties", en: "Ship To", id: "Dikirim Ke" },
  attention:     { section: "parties", en: "Attention", id: "U.p." },

  // Line table columns
  lineNo:        { section: "lines", en: "No.", id: "No." },
  sku:           { section: "lines", en: "Item Code", id: "Kode" },
  desc:          { section: "lines", en: "Description", id: "Keterangan", locked: true },
  qty:           { section: "lines", en: "Qty", id: "Kuantitas" },
  unit:          { section: "lines", en: "Unit", id: "Satuan" },
  price:         { section: "lines", en: "Unit Price", id: "Harga Satuan" },
  discount:      { section: "lines", en: "Disc. %", id: "Disk. %" },
  amount:        { section: "lines", en: "Amount", id: "Jumlah", locked: true },

  // Totals
  subtotal:      { section: "totals", en: "Subtotal", id: "Subtotal" },
  total:         { section: "totals", en: "Total", id: "Total", locked: true },
  amountWords:   { section: "totals", en: "Amount in words", id: "Terbilang" },

  // Payment
  bankAccount:   { section: "payment", en: "Pay to", id: "Pembayaran ke" },

  // Notes
  notes:         { section: "notes", en: "Notes", id: "Catatan" },
  pph23Note:     { section: "notes", en: "PPh 23 withholding", id: "Pemotongan PPh 23" },

  // Signatures. Maker and approver are filled from the approval history
  // (Document Engine); "Received by" stays an empty box for a hand signature.
  sigMaker:      { section: "signatures", en: "Prepared by", id: "Dibuat oleh" },
  sigApprover:   { section: "signatures", en: "Approved by", id: "Disetujui oleh" },
  sigReceiver:   { section: "signatures", en: "Received by", id: "Diterima oleh" },
};

// Meterai (stamp duty) box: a template option. UU 10/2020 puts Rp10.000
// meterai on documents that state more than Rp5.000.000. In the engine,
// Finance decides which types and amounts need it; this is the default.
export const MATERAI_THRESHOLD = 5000000;

export const INVOICE_LANGUAGES = [
  { key: "bi", label: "Bilingual" },
  { key: "id", label: "Bahasa" },
  { key: "en", label: "English" },
];
export const DEFAULT_LANGUAGE = "bi";

export const INVOICE_TEMPLATES = [
  {
    id: "goods",
    name: "Goods",
    nameId: "Penjualan Barang",
    description: "For selling products: item codes, quantities, units, discounts, ship-to and delivery details.",
    style: "formal",
    materai: true,
    title: { en: "Sales Invoice", id: "Faktur Penjualan" },
    layout: {
      details:    ["invNo", "date", "due", "custPO", "deliveryNote", "deliveryDate"],
      parties:    ["billTo", "shipTo"],
      lines:      ["lineNo", "sku", "desc", "qty", "unit", "price", "discount", "amount"],
      totals:     ["subtotal", "total", "amountWords"],
      payment:    ["bankAccount"],
      notes:      ["notes"],
      signatures: ["sigMaker", "sigApprover", "sigReceiver"],
    },
  },
  {
    id: "services",
    name: "Services",
    nameId: "Jasa",
    description: "For services: description and amount, service period, contract reference and the PPh 23 note.",
    style: "classic",
    materai: true,
    title: { en: "Invoice", id: "Tagihan Jasa" },
    layout: {
      details:    ["invNo", "date", "due", "terms", "reference", "servicePeriod"],
      parties:    ["billTo", "attention"],
      lines:      ["lineNo", "desc", "amount"],
      totals:     ["subtotal", "total", "amountWords"],
      payment:    ["bankAccount"],
      notes:      ["notes", "pph23Note"],
      signatures: ["sigMaker", "sigApprover"],
    },
  },
  {
    id: "simple",
    name: "Simple",
    nameId: "Sederhana",
    description: "For small or one-off sales: description, amount, total and where to pay. Nothing else.",
    style: "minimal",
    title: { en: "Invoice", id: "Tagihan" },
    layout: {
      details:    ["invNo", "date", "due"],
      parties:    ["billTo"],
      lines:      ["desc", "amount"],
      totals:     ["total"],
      payment:    ["bankAccount"],
      notes:      ["notes"],
      signatures: [],
    },
  },
];

export const DEFAULT_TEMPLATE_ID = "goods";

export function getTemplate(id) {
  return INVOICE_TEMPLATES.find((t) => t.id === id) || INVOICE_TEMPLATES[0];
}

// A fresh, independent copy of a template's layout for one invoice.
export function layoutFromTemplate(template) {
  return Object.fromEntries(INVOICE_SECTIONS.map((s) => [s.key, [...(template.layout[s.key] || [])]]));
}

// Label in one language: "en" | "id". Bilingual rendering is the PDF's job.
export function fieldLabel(key, lang = "en") {
  const f = INVOICE_FIELDS[key];
  if (!f) return key;
  return lang === "id" ? f.id : f.en;
}

// Put field keys in their fixed print order.
const FIELD_ORDER = Object.keys(INVOICE_FIELDS);
export function sortFields(keys) {
  return [...keys].sort((a, b) => FIELD_ORDER.indexOf(a) - FIELD_ORDER.indexOf(b));
}

// Has this invoice's layout drifted from its template?
export function layoutDiffers(template, layout) {
  return INVOICE_SECTIONS.some((s) => {
    const a = template.layout[s.key] || [];
    const b = layout[s.key] || [];
    return a.length !== b.length || a.some((k, i) => k !== b[i]);
  });
}
