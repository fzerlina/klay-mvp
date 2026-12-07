// Sales invoice numbering, following the Document Engine (Michael's "KLAY
// Document Engine: Design and Stress Test", decided 26 Nov):
//
// - A draft never uses a number. It carries a temporary id like DRAFT-7F3K.
// - The number is given when the invoice posts, in the ADR-046 format
//   PREFIX-YYYYMM-NNN, shared by the invoice and its journal.
//
// MVP (7 Dec 2026): no approval. Downloading the PDF issues and posts the
// invoice, so that is when it is numbered.

const ID_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function newDraftId() {
  let s = "";
  for (let i = 0; i < 4; i++) s += ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)];
  return `DRAFT-${s}`;
}

// ADR-046: INV-YYYYMM-NNN, counted per month across invoices already numbered.
export function nextInvoiceNumber(invoices, dateIso) {
  const ym = (dateIso || "").slice(0, 7).replace("-", "");
  const prefix = `INV-${ym}-`;
  const used = invoices
    .map((i) => (String(i.invNo).startsWith(prefix) ? Number(String(i.invNo).slice(prefix.length)) : 0))
    .filter((n) => !isNaN(n));
  const next = (used.length ? Math.max(...used) : 0) + 1;
  return prefix + String(next).padStart(3, "0");
}
