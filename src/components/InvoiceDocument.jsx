import { COMPANY } from "../data/seed/company";
import { fieldLabel } from "../data/seed/invoiceTemplates";
import { setupLabel } from "../lib/invoiceTemplateSetup";
import { computeTax, taxGroups } from "../lib/invoiceTax";
import { shipToAddress, shipsToBilling } from "../state/CustomersContext";
import { formatDateEn } from "../lib/format";
import { terbilang } from "../lib/terbilang";
import "../pages/invoice-create.css";
import "./invoice-document.css";

// The invoice as it prints: one A4 page drawn from a KLAY template and its
// saved setup (fields shown + renamed labels), in the invoice's language
// ("bi" = Bahasa with English underneath, "id", or "en"). Used by the create
// page preview, the template picker thumbnails and Settings → Invoice
// templates, so what the user sees is what the PDF shows.

const ID_MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

function fmtDate(input, lang) {
  if (!input) return "—";
  if (lang === "en") return formatDateEn(input);
  const d = new Date(input);
  if (isNaN(d.getTime())) return "—";
  return `${d.getDate()} ${ID_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString("id-ID");
}

export function lineGross(it) {
  return (Number(it.qty) || 0) * (Number(it.price) || 0);
}
export function lineNet(it) {
  return lineGross(it) * (1 - (Number(it.discount) || 0) / 100);
}
// One line's tax (each line carries its own, set with "+ Add tax").
export function lineTaxAmount(it) {
  return it.tax ? computeTax(lineNet(it), it.tax).amount : 0;
}
// DPP is the line total after discounts. With `taxOn` (the template uses
// tax) each line's tax is added up per rate into `groups`, and the total
// includes it.
export function invoiceTotals(items, taxOn = false) {
  const subtotal = items.reduce((s, it) => s + lineGross(it), 0);
  const dpp = items.reduce((s, it) => s + lineNet(it), 0);
  const groups = taxOn ? taxGroups(items.map((it) => ({ net: lineNet(it), tax: it.tax }))) : [];
  const tax = groups.reduce((s, g) => s + g.amount, 0);
  return { subtotal, discount: subtotal - dpp, dpp, groups, tax, total: dpp + tax };
}

const TEXT = {
  noItems: { id: "Tambahkan item di formulir sebelah kiri", en: "Add an item in the form on the left" },
  notesEmpty: {
    id: "Mohon lakukan pembayaran sebelum jatuh tempo dan cantumkan nomor faktur sebagai berita transfer.",
    en: "Please pay by the due date and quote the invoice number as the transfer reference.",
  },
  pph23: {
    id: "Atas tagihan jasa ini dikenakan PPh Pasal 23 sebesar 2% dari DPP yang dipotong oleh pemberi kerja. Mohon kirimkan bukti potong bersama pembayaran.",
    en: "This service invoice is subject to 2% PPh 23 withholding by the customer. Please send the withholding slip (bukti potong) with your payment.",
  },
  discount: { id: "Diskon", en: "Discount" },
  dpp: { id: "DPP", en: "Tax base" },
  dppOther: { id: "DPP Nilai Lain", en: "Other tax base" },
  sameAsBilling: { id: "Sama dengan alamat penagihan", en: "Same as billing address" },
};

export default function InvoiceDocument({ template, layout, setup, data, lang = "bi", highlight, company = COMPANY }) {
  const bi = lang === "bi";
  const one = bi ? "id" : lang; // the main language for dates and long text

  // A label: Bahasa with a small English line under it when bilingual.
  const L = (key, { upper = false, suffix = "" } = {}) => {
    const fmt = (s) => (upper ? s.toUpperCase() : s) + suffix;
    const label = (l) => (setup ? setupLabel(setup, key, l) : fieldLabel(key, l));
    if (!bi) return fmt(label(lang));
    const idL = label("id");
    const enL = label("en");
    if (idL === enL) return fmt(idL);
    return (
      <span className="a4-bi">
        <span>{fmt(idL)}</span>
        <span className="a4-bi-en">{fmt(enL)}</span>
      </span>
    );
  };
  // Short text inline ("Diskon / Discount"); long text as two paragraphs.
  const tx = (key) => (bi ? `${TEXT[key].id} / ${TEXT[key].en}` : TEXT[key][lang]);
  const txLong = (key) => (bi ? (<><span>{TEXT[key].id}</span><span className="a4-bi-en a4-bi-block">{TEXT[key].en}</span></>) : TEXT[key][lang]);
  const title = bi ? template.title.id : template.title[lang];

  const hl = (key) => (highlight === key ? " a4-hl" : "");
  const { customer, items = [] } = data;
  const filled = items.filter((it) => it.desc);
  const taxOn = (layout.totals || []).includes("tax");
  const totals = invoiceTotals(filled, taxOn);
  // Downloading issues the invoice (it gets its number); until then the
  // preview is a draft.
  const issued = data.status === "issued";

  const detailValue = {
    invNo: data.invNo || "—",
    date: fmtDate(data.date, one),
    due: fmtDate(data.due, one),
    terms: data.terms || "—",
    custPO: data.custPO || "—",
    deliveryNote: data.deliveryNote || "—",
    deliveryDate: fmtDate(data.deliveryDate, one),
    reference: data.reference || "—",
    servicePeriod: data.servicePeriod || "—",
    salesperson: data.salesperson || "—",
  };

  const cell = {
    lineNo: (it, i) => String(i + 1).padStart(2, "0"),
    sku: (it) => it.sku || "—",
    desc: (it) => <div className="a4-item-name">{it.desc}</div>,
    qty: (it) => fmtNum(it.qty),
    unit: (it) => it.unit || "—",
    price: (it) => fmtNum(it.price),
    discount: (it) => (Number(it.discount) ? `${it.discount}%` : "—"),
    lineTax: (it) => (it.tax ? fmtNum(lineTaxAmount(it)) : "—"),
    amount: (it) => fmtNum(lineNet(it)),
  };
  const numericCol = { qty: true, price: true, discount: true, lineTax: true, amount: true };

  const companyAddress = [company.address, company.city, company.postalCode].filter(Boolean).join(", ");
  const bank = data.bankAccount;
  const notesKeys = layout.notes || [];

  return (
    <div className={`a4-doc a4-inv a4-tpl-${template.style || "classic"}`}>
      {/* Letterhead + invoice details */}
      <div className="a4-head2">
        <div className="a4-brand">
          {company.logo && <img className="a4-logo" src={company.logo} alt="" />}
          <div className="a4-brand-name">{company.legalName}</div>
          <div className="a4-brand-line">{companyAddress}</div>
          {company.npwp && <div className="a4-brand-line">NPWP {company.npwp}</div>}
        </div>
        <div className="a4-head-right">
          <div className="a4-doc-title">
            {title}
            {bi && template.title.en !== template.title.id && <div className="a4-doc-title-en">{template.title.en}</div>}
          </div>
          <div className="a4-head-meta">
            {(layout.details || []).map((key) => (
              <div key={key} className={`a4-head-row${hl(key)}`}>
                <span className="a4-head-lbl">{L(key)}</span>
                <span className="a4-head-val">{detailValue[key]}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Customer blocks */}
      {(layout.parties || []).length > 0 && (
        <div className="a4-addr-grid" style={{ gridTemplateColumns: `repeat(${Math.max(layout.parties.length, 2)}, 1fr)` }}>
          {layout.parties.map((key) => (
            <div key={key} className={`a4-addr${hl(key)}`}>
              <div className="a4-addr-lbl">{L(key)}</div>
              {key === "billTo" && (
                <>
                  <div className="a4-addr-name">{customer?.name || "—"}</div>
                  <div className="a4-addr-line">{customer?.address || ""}</div>
                  {customer?.npwp && <div className="a4-addr-line">NPWP {customer.npwp}</div>}
                </>
              )}
              {key === "shipTo" && (
                <>
                  <div className="a4-addr-name">{customer?.name || "—"}</div>
                  <div className="a4-addr-line">{customer ? shipToAddress(customer) : ""}</div>
                  {customer && shipsToBilling(customer) && <div className="a4-addr-line a4-addr-muted">{tx("sameAsBilling")}</div>}
                </>
              )}
              {key === "attention" && (
                <>
                  <div className="a4-addr-name">{customer?.contacts?.[0]?.name || "—"}</div>
                  {customer?.contacts?.[0]?.title && customer.contacts[0].title !== "—" && (
                    <div className="a4-addr-line">{customer.contacts[0].title}</div>
                  )}
                  {customer?.contacts?.[0]?.email && <div className="a4-addr-line">{customer.contacts[0].email}</div>}
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Line table */}
      <div className="a4-items2">
        <table>
          <thead>
            <tr>
              {(layout.lines || []).map((key) => (
                <th key={key} className={`${numericCol[key] ? "r" : ""}${key === "lineNo" ? " a4-item-num" : ""}${hl(key)}`}>
                  {L(key, { upper: true })}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filled.length === 0 && (
              <tr><td colSpan={layout.lines.length || 1} className="empty">{tx("noItems")}</td></tr>
            )}
            {filled.map((it, i) => (
              <tr key={i}>
                {layout.lines.map((key) => (
                  <td key={key} className={`${numericCol[key] ? "r mono" : ""}${key === "lineNo" ? " a4-item-num" : ""}${key === "sku" ? " a4-item-code-cell" : ""}${hl(key)}`}>
                    {cell[key](it, i)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Totals */}
      <div className="a4-total">
        <div className="a4-tb">
          {(layout.totals || []).map((key) => {
            if (key === "subtotal") {
              return (
                <div key={key}>
                  <div className={`a4-tr${hl(key)}`}><span className="lbl">{L(key)}</span><span className="val">{fmtNum(totals.subtotal)}</span></div>
                  {totals.discount > 0 && (
                    <div className="a4-tr"><span className="lbl">{tx("discount")}</span><span className="val">− {fmtNum(totals.discount)}</span></div>
                  )}
                </div>
              );
            }
            if (key === "tax") {
              // One row per rate, added up from the lines. The base row shows
              // when the rate applies to something other than the whole
              // subtotal: a fraction like 11/12, or only some lines taxed.
              return (
                <div key={key}>
                  {totals.groups.map((g) => {
                    const showBase = g.mode !== "amount" && (g.hasBase || Math.round(g.taxBase) !== Math.round(totals.dpp));
                    return (
                      <div key={g.key}>
                        {showBase && (
                          <div className="a4-tr">
                            <span className="lbl">{tx(g.hasBase ? "dppOther" : "dpp")}{g.hasBase ? ` (${g.base})` : ""}</span>
                            <span className="val">{fmtNum(g.taxBase)}</span>
                          </div>
                        )}
                        <div className={`a4-tr${hl(key)}`}>
                          <span className="lbl">{L(key, { suffix: g.mode === "amount" ? "" : ` ${g.rate}%` })}</span>
                          <span className="val">{fmtNum(g.amount)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            }
            if (key === "total") {
              return (
                <div key={key} className={`a4-tr grand${hl(key)}`}><span className="lbl">{L(key)}</span><span className="val">Rp {fmtNum(totals.total)}</span></div>
              );
            }
            return (
              <div key={key} className={`a4-words${hl(key)}`}>
                <span className="a4-words-lbl">{L(key)}</span>
                <span className="a4-words-val">{terbilang(totals.total)}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Payment details */}
      {(layout.payment || []).includes("bankAccount") && (
        <div className={`a4-pay${hl("bankAccount")}`}>
          <div className="a4-notes-lbl">{L("bankAccount", { upper: true })}</div>
          {bank ? (
            <div className="a4-pay-body">
              <span className="a4-pay-bank">{bank.bank}</span>
              <span className="mono">{bank.number}</span>
              <span className="a4-pay-holder">a/n {company.legalName}</span>
            </div>
          ) : (
            <div className="a4-notes-empty">—</div>
          )}
        </div>
      )}

      {/* Notes and the PPh 23 note, in layout order */}
      {notesKeys.map((key) => (key === "notes" ? (
        <div key={key} className={`a4-notes${hl(key)}`}>
          <div className="a4-notes-lbl">{L(key, { upper: true })}</div>
          <div className="a4-notes-body">
            {data.notes ? data.notes : <span className="a4-notes-empty">{txLong("notesEmpty")}</span>}
          </div>
        </div>
      ) : (
        <div key={key} className={`a4-notes a4-tax-note${hl(key)}`}>
          <div className="a4-notes-lbl">{L(key, { upper: true })}</div>
          <div className="a4-notes-body">{txLong("pph23")}</div>
        </div>
      )))}

      <div className="a4-footer">
        <div className="a4-footer-contact">{company.legalName} · {company.email} · {company.phone}</div>
      </div>

      {!issued && <div className="a4-watermark" aria-hidden="true">{lang === "en" ? "DRAFT" : "DRAF"}</div>}
    </div>
  );
}
