import { COMPANY } from "../data/seed/company";
import { formatDateEn } from "../lib/format";
import { terbilang } from "../lib/terbilang";
import { lineNet, poTotals } from "../lib/purchaseOrders";
import "../pages/invoice-create.css";
import "./invoice-document.css";
import "../pages/purchase-orders.css";

// The purchase order as it prints: one A4 page, in Bahasa or English. The
// signature block is what Indonesian vendors expect on a PO — who prepared
// it, who approved it (filled from the approval log), and a space for the
// vendor to sign and stamp (tanda tangan & cap) when accepting it.
// Until the PO is approved it prints with a DRAF watermark.

const ID_MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const T = {
  id: {
    title: "Pesanan Pembelian", sub: "Purchase Order", no: "Nomor PO", date: "Tanggal", delivery: "Tanggal Kirim", status: "Status",
    vendor: "Pemasok", shipTo: "Kirim ke", terms: "Syarat Pembayaran", line: "No.", desc: "Deskripsi", qty: "Qty", unit: "Satuan",
    price: "Harga Satuan", disc: "Diskon", amount: "Jumlah", subtotal: "Subtotal (DPP)", dppOther: "DPP Nilai Lain (11/12)",
    ppn: "PPN", total: "Total", words: "Terbilang", notes: "Catatan", prepared: "Dibuat oleh", approved: "Disetujui oleh",
    accepted: "Diterima oleh Pemasok", sign: "Tanda tangan & cap", stamp: "Cap", draft: "DRAF", noApproval: "Tanpa persetujuan (di bawah batas)",
    footer: "Mohon cantumkan Nomor PO pada faktur dan surat jalan.",
    statuses: { draft: "Draf", pending: "Menunggu persetujuan", open: "Disetujui", closed: "Ditutup", cancelled: "Dibatalkan" },
  },
  en: {
    title: "Purchase Order", sub: "", no: "PO No.", date: "Date", delivery: "Delivery date", status: "Status",
    vendor: "Supplier", shipTo: "Ship to", terms: "Payment terms", line: "No.", desc: "Description", qty: "Qty", unit: "Unit",
    price: "Unit price", disc: "Disc.", amount: "Amount", subtotal: "Subtotal (DPP)", dppOther: "Other tax base (11/12)",
    ppn: "VAT (PPN)", total: "Total", words: "", notes: "Notes", prepared: "Prepared by", approved: "Approved by",
    accepted: "Accepted by supplier", sign: "Signature & stamp", stamp: "Stamp", draft: "DRAFT", noApproval: "No approval needed (below band)",
    footer: "Please quote the PO number on your invoice and delivery note.",
    statuses: { draft: "Draft", pending: "Waiting approval", open: "Approved", closed: "Closed", cancelled: "Cancelled" },
  },
};

function fmtDate(input, lang) {
  if (!input) return "—";
  if (lang === "en") return formatDateEn(input);
  const d = new Date(input + "T00:00:00");
  return isNaN(d.getTime()) ? "—" : `${d.getDate()} ${ID_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
const num = (n) => Math.round(Number(n) || 0).toLocaleString("id-ID");

export default function PurchaseOrderDocument({ po, vendor, status, lang = "id" }) {
  const t = T[lang] || T.id;
  const totals = poTotals(po);
  const approvedNow = status === "open" || status === "closed";
  const signers = (po.approvals || []).filter((a) => a.round === po.round);
  const shipTo = po.shipTo === "other" && po.shipToOther
    ? { name: COMPANY.legalName, line: po.shipToOther }
    : { name: COMPANY.legalName, line: `${COMPANY.address}, ${COMPANY.city} ${COMPANY.postalCode}` };
  const hasDisc = (po.lines || []).some((l) => Number(l.discount) > 0);

  return (
    <div className="a4-doc po-doc">
      <div className="a4-head2">
        <div className="a4-brand">
          <div className="a4-brand-name">{COMPANY.legalName}</div>
          <div className="a4-brand-tag">{t.title}{t.sub ? ` · ${t.sub}` : ""}</div>
          <div className="a4-addr-line a4-addr-muted">NPWP {COMPANY.npwp}</div>
        </div>
        <div className="a4-head-meta">
          <div className="a4-head-row"><span className="a4-head-lbl">{t.no}</span><span className="a4-head-val">{po.poNo}</span></div>
          <div className="a4-head-row"><span className="a4-head-lbl">{t.date}</span><span className="a4-head-val">{fmtDate(po.date, lang)}</span></div>
          <div className="a4-head-row"><span className="a4-head-lbl">{t.delivery}</span><span className="a4-head-val">{fmtDate(po.deliveryDate, lang)}</span></div>
          <div className="a4-head-row"><span className="a4-head-lbl">{t.status}</span><span className="a4-head-val">{t.statuses[status] || status}</span></div>
        </div>
      </div>

      <div className="a4-addr-grid">
        <div className="a4-addr">
          <div className="a4-addr-lbl">{t.vendor.toUpperCase()}</div>
          <div className="a4-addr-name">{vendor?.name || "—"}</div>
          {vendor?.address && <div className="a4-addr-line">{vendor.address}</div>}
          {vendor?.tax_id && <div className="a4-addr-line">NPWP {vendor.tax_id}</div>}
        </div>
        <div className="a4-addr">
          <div className="a4-addr-lbl">{t.shipTo.toUpperCase()}</div>
          <div className="a4-addr-name">{shipTo.name}</div>
          <div className="a4-addr-line">{shipTo.line}</div>
        </div>
        <div className="a4-addr">
          <div className="a4-addr-lbl">{t.terms.toUpperCase()}</div>
          <div className="a4-addr-name">{po.terms || "—"}</div>
        </div>
      </div>

      <div className="a4-items2">
        <table>
          <thead>
            <tr>
              <th className="a4-item-num">{t.line.toUpperCase()}</th>
              <th>{t.desc.toUpperCase()}</th>
              <th className="r">{t.qty.toUpperCase()}</th>
              <th>{t.unit.toUpperCase()}</th>
              <th className="r">{t.price.toUpperCase()}</th>
              {hasDisc && <th className="r">{t.disc.toUpperCase()}</th>}
              <th className="r">{t.amount.toUpperCase()}</th>
            </tr>
          </thead>
          <tbody>
            {(po.lines || []).map((l, i) => (
              <tr key={l.id || i}>
                <td className="a4-item-num">{String(i + 1).padStart(2, "0")}</td>
                <td><div className="a4-item-name">{l.desc}</div></td>
                <td className="r mono">{Number(l.qty).toLocaleString("id-ID")}</td>
                <td>{l.unit}</td>
                <td className="r mono">{num(l.price)}</td>
                {hasDisc && <td className="r mono">{Number(l.discount) ? `${l.discount}%` : "—"}</td>}
                <td className="r mono">{num(lineNet(l))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="a4-total">
        <div className="a4-tb">
          <div className="a4-tr"><span className="lbl">{t.subtotal}</span><span className="val">{num(totals.dpp)}</span></div>
          {totals.hasOtherBase && <div className="a4-tr"><span className="lbl">{t.dppOther}</span><span className="val">{num(totals.otherBase)}</span></div>}
          {totals.ppn > 0 && <div className="a4-tr"><span className="lbl">{t.ppn} 12%</span><span className="val">{num(totals.ppn)}</span></div>}
          <div className="a4-tr grand"><span className="lbl">{t.total}</span><span className="val">Rp {num(totals.total)}</span></div>
          {lang === "id" && (
            <div className="a4-words"><span className="a4-words-lbl">{t.words}</span><span className="a4-words-val">{terbilang(totals.total)}</span></div>
          )}
        </div>
      </div>

      {po.noteToVendor && (
        <div className="a4-notes">
          <div className="a4-notes-lbl">{t.notes.toUpperCase()}</div>
          <div className="a4-notes-body">{po.noteToVendor}</div>
        </div>
      )}

      <div className="a4-sign-grid">
        <div className="a4-sign">
          <span className="a4-sign-lbl">{t.prepared}</span>
          <span className="a4-sign-space" />
          <span className="a4-sign-name">{po.createdBy || "—"}</span>
          <span className="a4-sign-when">{fmtDate(po.date, lang)}</span>
        </div>
        <div className="a4-sign">
          <span className="a4-sign-lbl">{t.approved}</span>
          <span className="a4-sign-space" />
          <span className="a4-sign-name">
            {approvedNow ? (signers.length ? signers.map((s) => s.by).join(", ") : t.noApproval) : "—"}
          </span>
          <span className="a4-sign-when">{approvedNow && po.approvedAt ? fmtDate(po.approvedAt, lang) : ""}</span>
        </div>
        <div className="a4-sign">
          <span className="a4-sign-lbl">{t.accepted}</span>
          <span className="a4-sign-space"><span className="a4-sign-stamp">{t.stamp}</span></span>
          <span className="a4-sign-name">{vendor?.contact || ""}</span>
          <span className="a4-sign-when">{t.sign}</span>
        </div>
      </div>

      <div className="a4-footer">
        <div className="a4-footer-contact">{t.footer} · {COMPANY.legalName} · {COMPANY.email} · {COMPANY.phone}</div>
      </div>

      {!approvedNow && <div className="a4-watermark" aria-hidden="true">{t.draft}</div>}
    </div>
  );
}
