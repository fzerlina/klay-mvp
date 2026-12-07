import { CUSTOMERS } from "../data/seed/customers";
import { COMPANY_BANK_ACCOUNTS } from "../data/seed/bankAccounts";
import { DEFAULT_TAX } from "./invoiceTax";

// A sample issued invoice, used to draw template thumbnails in the picker and
// the live preview in Settings → Invoice templates. It fills every field a
// template can show, so turning a field on always shows something.
const BANK = COMPANY_BANK_ACCOUNTS.find((b) => b.active && b.currency === "IDR" && b.group === "operating");

export const INVOICE_SAMPLE = {
  status: "issued",
  invNo: "INV-202504-001",
  date: "2025-04-23",
  due: "2025-05-23",
  custPO: "PO-RUI-2025-118",
  deliveryNote: "SJ-2025-0412",
  reference: "KTR-RUI-2025-03",
  servicePeriod: "1–30 Apr 2025",
  terms: "NET 30",
  deliveryDate: "2025-04-25",
  salesperson: "Rina Kartika",
  customer: CUSTOMERS[0],
  items: [
    { desc: "Division A — Premium Retail Pack", sku: "DIV-A-PREM", qty: 12, unit: "pack", price: 2500000, discount: 5, tax: DEFAULT_TAX },
    { desc: "Setup & Training Service", sku: "SVC-SETUP", qty: 1, unit: "service", price: 2000000, discount: 0, tax: DEFAULT_TAX },
  ],
  bankAccount: BANK,
  notes: "Thank you for your order. Please quote the invoice number when you pay.",
};
