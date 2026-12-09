import { createContext, useContext, useMemo, useState, useCallback } from "react";
import { INVOICES as SEED_INVOICES } from "../data/seed/invoices";
import { nextInvoiceNumber } from "../lib/invoiceNumbering";
import { TODAY } from "../lib/clock";

// The demo clock's date (local parts — toISOString() would shift it a day in WIB).
const demoToday = () => `${TODAY.getFullYear()}-${String(TODAY.getMonth() + 1).padStart(2, "0")}-${String(TODAY.getDate()).padStart(2, "0")}`;

const InvoicesContext = createContext(null);

function isoNow() {
  const d = new Date();
  return {
    date: d.toISOString().slice(0, 10),
    time: d.toTimeString().slice(0, 5),
  };
}

function nextId(list) {
  const nums = list
    .map((i) => parseInt(String(i.id).replace(/[^0-9]/g, ""), 10))
    .filter((n) => !isNaN(n));
  const max = nums.length ? Math.max(...nums) : 0;
  return "INV" + String(max + 1).padStart(3, "0");
}

// Demo states for the approval flow (production AR design, 9 Dec 2026). The
// seed only knows draft / sent, so a few recent drafts are moved into Pending
// Review, Approved and On Hold — enough for every tab to show something. One
// is an uploaded PDF whose number couldn't be read (a Blocking exception), and
// one carries PPN + PPh 23 so the net-receivable totals and the JE show.
const DEMO_STAGES = {
  INV086: { approval: "review", source: "upload", pdf: { uploadedFile: "invoice.pdf" }, submittedBy: "Ron Weasly" },
  INV007: { approval: "review", source: "upload", pdf: { uploadedFile: "invoice.pdf", uploadedNo: "INV/TSE/2025/04/0148" }, ppnRate: 0.11, pph23Rate: 0.02, submittedBy: "Ron Weasly" },
  INV164: { approval: "review", submittedBy: "Ron Weasly" },
  INV019: { approval: "approved", source: "upload", pdf: { uploadedFile: "invoice.pdf", uploadedNo: "SO-2025-0419" } },
  INV178: { approval: "approved" },
  INV006: { approval: "hold", hold: { reason: "Customer disputes the delivered quantity", by: "Sarah Wijaya", since: "2025-04-10" } },
  INV166: { returned: { reason: "Unit price doesn't match the signed sales order — check with the customer.", by: "Sarah Wijaya" } },
};

function seedInvoices() {
  return SEED_INVOICES.map((inv) => {
    const st = DEMO_STAGES[inv.id];
    if (!st) return inv;
    const { ppnRate, pph23Rate, submittedBy, ...patch } = st;
    const next = { ...inv, ...patch };
    if (ppnRate) {
      next.ppn = Math.round(inv.dpp * ppnRate);
      next.ppnRate = ppnRate;
      next.total = inv.dpp + next.ppn;
    }
    if (pph23Rate) next.pph23 = Math.round(inv.dpp * pph23Rate);
    if (submittedBy) {
      next.audit = [...(inv.audit || []), { type: "submitted", action: "Submitted for review", by: submittedBy, date: inv.date, time: "10:00" }];
    }
    return next;
  });
}

// Fields the upload-path form saves beyond the core record.
const EXTRA_KEYS = [
  "currency", "fxRate", "postingDate", "salesOrder", "deliveryOrder", "contract",
  "fakturPajak", "bankAccount", "attachments", "arAccount", "pph23", "printedNo",
  "discount", "flagResolutions", "fcyTotal",
];

export function InvoicesProvider({ children }) {
  const [invoices, setInvoices] = useState(seedInvoices);

  const addInvoice = useCallback((draft) => {
    const id = nextId(invoices);
    const { date, time } = isoNow();
    const audit = [
      {
        type: "created",
        action: draft.fromAI ? "Invoice created automatically by AI" : "Invoice created",
        by: draft.fromAI ? "Klay AI System" : "Sarah Wijaya",
        date,
        time,
      },
    ];
    // Downloading the PDF issues the invoice: it gets its ADR-046 number
    // (Document Engine) and posts. A saved draft keeps its DRAFT-XXXX id.
    const issuing = draft.approval === "issued";
    // An uploaded PDF also takes the next Klay number (user, 9 Dec 2026); the
    // number printed on it stays on the record as pdf.uploadedNo.
    const uploaded = draft.source === "upload";
    const invNo = issuing ? nextInvoiceNumber(invoices, draft.date) : draft.invNo || "—";
    if (draft.approval === "review") {
      audit.push({ type: "submitted", action: "Submitted for review", by: "Sarah Wijaya", date, time });
    }
    if (issuing) {
      audit.push({ type: "issued", action: uploaded ? `Recorded as ${invNo} from the uploaded PDF${draft.pdf?.uploadedNo ? ` (printed no. ${draft.pdf.uploadedNo})` : ""}` : `Issued as ${invNo} — PDF downloaded`, by: "Sarah Wijaya", date, time });
    }
    const record = {
      id,
      invNo,
      draftId: draft.draftId,
      custPO: draft.custPO || "—",
      customer: draft.customer,
      customerName: draft.customerName,
      custCode: draft.custCode || "",
      custEmail: draft.custEmail || "",
      date: draft.date,
      due: draft.due,
      dpp: draft.dpp,
      // PPN on a templated invoice (total = DPP + PPN). The rate is the
      // effective one (e.g. 12% × 11/12 = 11%), which the Tax Register reads.
      ...(draft.ppn > 0 ? { ppn: draft.ppn, ppnRate: draft.dpp ? draft.ppn / draft.dpp : null } : {}),
      total: draft.total,
      approval: draft.approval || "draft",
      payStatus: "unpaid",
      isAI: !!draft.fromAI,
      items: draft.items,
      memo: draft.memo || "",
      ...(draft.source ? { source: draft.source } : {}),
      // The PDF this invoice prints with: the KLAY template and the setup
      // (fields + labels) saved for it when the invoice was made. Absent on
      // seed invoices, which predate templates.
      ...(draft.pdf ? { pdf: draft.pdf } : {}),
      ...Object.fromEntries(EXTRA_KEYS.filter((k) => draft[k] != null).map((k) => [k, draft[k]])),
      audit,
    };
    setInvoices((prev) => [record, ...prev]);
    return record;
  }, [invoices]);

  const sendInvoice = useCallback((id, sendInfo = {}) => {
    const { date, time } = isoNow();
    setInvoices((prev) =>
      prev.map((inv) => {
        if (inv.id !== id) return inv;
        const invNo = inv.invNo === "—"
          ? `INV-${inv.custCode?.replace(/-/g, "") || "CUST"}-${date.replace(/-/g, "")}`
          : inv.invNo;
        return {
          ...inv,
          approval: "sent",
          invNo,
          audit: [
            ...inv.audit,
            {
              type: "sent",
              action: sendInfo.channel === "wa"
                ? "Invoice sent via WhatsApp"
                : "Invoice sent via Email",
              by: "Sarah Wijaya",
              date,
              time,
            },
          ],
        };
      }),
    );
  }, []);

  // A customer receipt reconciled on a bank statement. The invoice is paid in
  // full when the receipt is short of the subtotal by no more than the 2% PPh 23
  // the customer withholds; otherwise it is part-paid. `lineId` ties it to the
  // statement line so undoing the reconciliation takes it back.
  const recordReceipt = useCallback((id, { amount, date, lineId, by, paysInFull }) => {
    const { time } = isoNow();
    setInvoices((prev) =>
      prev.map((inv) => {
        if (inv.id !== id) return inv;
        const receipts = [...(inv.receipts || []), { amount, date, lineId }];
        return {
          ...inv,
          receipts,
          payStatus: paysInFull ? "paid" : "partial",
          _payStatusBefore: inv._payStatusBefore ?? inv.payStatus,
          audit: [
            ...inv.audit,
            { type: "paid", action: paysInFull ? "Payment received — reconciled on bank statement" : "Part payment received — reconciled on bank statement", by, date, time },
          ],
        };
      }),
    );
  }, []);

  const undoReceipt = useCallback((lineId) => {
    setInvoices((prev) =>
      prev.map((inv) => {
        if (!(inv.receipts || []).some((r) => r.lineId === lineId)) return inv;
        const receipts = inv.receipts.filter((r) => r.lineId !== lineId);
        const { _payStatusBefore, ...rest } = inv;
        return receipts.length
          ? { ...inv, receipts }
          : { ...rest, receipts, payStatus: _payStatusBefore || "unpaid", audit: inv.audit.slice(0, -1) };
      }),
    );
  }, []);

  // Apply a partial patch, optionally appending one audit entry in the same
  // update (workflow transition + its audit line stay atomic). Used by the
  // detail page's actions: Submit, Approve, Post, Hold, Return, Cancel, and
  // resolving exceptions. Same contract as BillsContext.updateBill.
  const updateInvoice = useCallback((id, patch, auditEntry) => {
    setInvoices((prev) => prev.map((inv) => {
      if (inv.id !== id) return inv;
      const next = { ...inv, ...(typeof patch === "function" ? patch(inv) : patch) };
      if (auditEntry) {
        const { date, time } = isoNow();
        next.audit = [...(inv.audit || []), { date, time, ...auditEntry }];
      }
      return next;
    }));
  }, []);

  // Post an approved invoice: give it its Klay number (ADR-046) and stamp the
  // JE number. The caller writes the JE (JournalEntriesContext).
  const postInvoice = useCallback((id, { jeNumber, by }) => {
    const { time } = isoNow();
    const date = demoToday();
    setInvoices((prev) => prev.map((inv) => {
      if (inv.id !== id) return inv;
      const invNo = inv.invNo && inv.invNo !== "—" ? inv.invNo : nextInvoiceNumber(prev, inv.date);
      return {
        ...inv,
        invNo,
        approval: "sent",
        je_number: jeNumber,
        postingDate: inv.postingDate || date,
        audit: [...(inv.audit || []), { type: "posted", action: `Posted as ${invNo} · ${jeNumber}`, by, date, time }],
      };
    }));
  }, []);

  const value = useMemo(
    () => ({ invoices, addInvoice, updateInvoice, postInvoice, sendInvoice, recordReceipt, undoReceipt }),
    [invoices, addInvoice, updateInvoice, postInvoice, sendInvoice, recordReceipt, undoReceipt],
  );

  return <InvoicesContext.Provider value={value}>{children}</InvoicesContext.Provider>;
}

export function useInvoices() {
  const ctx = useContext(InvoicesContext);
  if (!ctx) throw new Error("useInvoices must be used inside <InvoicesProvider>");
  return ctx;
}
