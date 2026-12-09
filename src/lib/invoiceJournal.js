// Journal Entry preview for an AR invoice — the lines it writes to the General
// Ledger when it posts. Pure; shown read-only on the Create form ("Journal Entry
// Preview") and on the detail page's Journal Posting tab, and written by Post.
//
// Rules (production AR design, adopted 9 Dec 2026):
//   CR  per line item         → item.acct (revenue), line DPP after discount
//   CR  Output VAT            → invoice.ppn  (PPN Keluaran tax code's account)
//   DR  Prepaid Tax — PPh 23  → invoice.pph23 (withheld by the customer)
//   DR  Accounts Receivable   → total − PPh 23 (the net receivable)
//
// PPh 23 is booked at posting here, unlike Bills, which still books its PPh at
// payment (that rule is open on the AP side).

import { TODAY } from "./clock";
import { COA_BY_CODE } from "../data/seed/coa";
import { DEFAULT_ACCOUNTS } from "../data/seed/defaultAccounts";
import { taxAccount } from "../data/seed/taxCodes";

const acct = (code) => ({ code, name: COA_BY_CODE[code]?.name || code });
export const PREPAID_PPH23 = "1-5500";

// Line DPP: qty × price less the line discount. Seed lines carry `subtotal`.
export function lineDpp(it) {
  if (it.dpp != null) return it.dpp;
  if (it.subtotal != null && it.discount == null) return it.subtotal;
  return (Number(it.qty) || 0) * (Number(it.price) || 0) - (Number(it.discount) || 0);
}

export function previewInvoiceJournal(inv) {
  const lines = [];
  const ar = acct(inv.arAccount || DEFAULT_ACCOUNTS.ar);
  const pph = inv.pph23 || 0;

  lines.push({
    side: "DR", account_code: ar.code, account_name: ar.name,
    amount: (inv.total || 0) - pph,
    description: `Receivable from ${inv.customerName || "customer"}`,
  });
  if (pph > 0) {
    const p = acct(PREPAID_PPH23);
    lines.push({ side: "DR", account_code: p.code, account_name: p.name, amount: pph, description: "PPh 23 withheld by the customer" });
  }

  // Revenue credits, grouped by account so a long invoice stays readable.
  const byAcct = new Map();
  for (const it of inv.items || []) {
    const code = it.acct || DEFAULT_ACCOUNTS.revenue;
    byAcct.set(code, (byAcct.get(code) || 0) + lineDpp(it));
  }
  for (const [code, amount] of byAcct) {
    const a = acct(code);
    lines.push({ side: "CR", account_code: a.code, account_name: a.name, amount, description: "Sales" });
  }
  if (inv.ppn > 0) {
    const v = acct(taxAccount("ppn_keluaran") || "2-2100");
    lines.push({ side: "CR", account_code: v.code, account_name: v.name, amount: inv.ppn, description: "Output VAT" });
  }

  const totalDr = lines.filter((l) => l.side === "DR").reduce((s, l) => s + l.amount, 0);
  const totalCr = lines.filter((l) => l.side === "CR").reduce((s, l) => s + l.amount, 0);
  return { lines, totalDr, totalCr, balanced: Math.abs(totalDr - totalCr) <= 1 };
}

// Full JE record, same shape as seed/journalEntries.js and billJournalPreview.
export function buildInvoiceJournalEntry(inv, jeNumber, postedBy) {
  const { lines } = previewInvoiceJournal(inv);
  const today = `${TODAY.getFullYear()}-${String(TODAY.getMonth() + 1).padStart(2, "0")}-${String(TODAY.getDate()).padStart(2, "0")}`;
  return {
    je_number: jeNumber,
    je_date: inv.postingDate || today,
    status: "posted",
    memo: `AR — ${inv.customerName} · ${inv.invNo && inv.invNo !== "—" ? inv.invNo : inv.id}`,
    reference_type: "ar_invoice",
    reference_id: inv.id,
    created_by: postedBy,
    created_date: today,
    posted_by: postedBy,
    posted_date: today,
    lines: lines.map((l) => ({
      account_code: l.account_code,
      account_name: l.account_name,
      debit: l.side === "DR" ? l.amount : 0,
      credit: l.side === "CR" ? l.amount : 0,
      description: l.description,
    })),
  };
}
