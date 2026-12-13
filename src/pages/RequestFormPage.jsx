import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useRequests } from "../state/RequestsContext";
import { useVendors } from "../state/VendorsContext";
import { useItems, isUsableInBills } from "../state/ItemsContext";
import { isServiceItem } from "../data/seed/items";
import { useAssets } from "../state/AssetsContext";
import LineLinkPicker from "../components/LineLinkPicker";
import LineLinkTag from "../components/LineLinkTag";
import { itemLink, assetLink } from "../lib/lineLinks";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useApprovalWorkflows } from "../state/ApprovalWorkflowsContext";
import { DIM_BY_KEY } from "../data/seed/dimensions";
import { COMPANY } from "../data/seed/company";
import { employeePayeeOf } from "../data/seed/requests";
import { TODAY } from "../lib/clock";
import { isoLocal } from "../lib/purchaseOrders";
import {
  PAID_BY_LABEL, REQUEST_TYPE_LABEL, WORKFLOW_KEY, duplicateLines, purchaseLineTotal, requestTotal, requiredRequestApprovals,
} from "../lib/requests";
import "./modules.css";
import "./bill-detail.css";
import "./bill-create.css";
import "./purchase-orders.css";
import "./requests.css";

// New / edit request (12 Dec 2026 draft — docs/research/purchase-expense-request §7).
// /requests/new?type=purchase|expense, /requests/:id/edit. Same card layout
// as Create Bill, without the document preview: a requester raises it from a
// phone as often as from a desk.
//
// Purchase: reason, department, needed by, suggested vendor, deliver to, and
//   lines with an ESTIMATED price. No accounts — purchasing codes the PO.
// Expense: purpose, department, paid by (me / petty cash), and lines with a
//   date, merchant, CATEGORY (never an account), amount and a receipt.
//   "Scan a receipt" simulates the OCR read that fills a line.
//   Warnings, not blocks: a possible duplicate, a merchant that's a PPh 23
//   vendor (should be a bill), categories flagged for PPh 21.

const fmt2 = (n) => Number(n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const digits = (s) => Number(String(s).replace(/[^\d]/g, "")) || 0;
const iso = isoLocal;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const DEPTS = DIM_BY_KEY.dept.values;

let seq = 500;
const nid = () => `n${++seq}`;
const blankPurchase = () => ({ id: nid(), desc: "", lineType: "goods", qty: 1, unit: "", price: 0 });
const blankExpense = () => ({ id: nid(), date: iso(TODAY), merchant: "", category: "", desc: "", amount: 0, receipt: null, faktur: false });

const Ico = {
  back: <svg viewBox="0 0 24 24" aria-hidden><path d="M19 12H5M11 6l-6 6 6 6"/></svg>,
  chev: <svg viewBox="0 0 24 24" aria-hidden><path d="M6 9l6 6 6-6"/></svg>,
  x: <svg viewBox="0 0 24 24" aria-hidden><path d="M18 6L6 18M6 6l12 12"/></svg>,
  plus: <svg viewBox="0 0 24 24" aria-hidden><path d="M12 5v14M5 12h14"/></svg>,
  file: <svg viewBox="0 0 24 24" aria-hidden><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6"/></svg>,
  attach: <svg viewBox="0 0 24 24" aria-hidden><path d="M21.4 11.1l-9.2 9.2a6 6 0 01-8.5-8.5l9.2-9.2a4 4 0 015.7 5.7l-9.2 9.2a2 2 0 01-2.8-2.8l8.5-8.5"/></svg>,
  info: <svg viewBox="0 0 24 24" aria-hidden><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/></svg>,
  danger: <svg viewBox="0 0 24 24" aria-hidden><path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17v.01"/></svg>,
  draft: <svg viewBox="0 0 24 24" aria-hidden><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/></svg>,
  send: <svg viewBox="0 0 24 24" aria-hidden><path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/></svg>,
  scan: <svg viewBox="0 0 24 24" aria-hidden><path d="M3 7V5a2 2 0 012-2h2M17 3h2a2 2 0 012 2v2M21 17v2a2 2 0 01-2 2h-2M7 21H5a2 2 0 01-2-2v-2"/><path d="M7 12h10"/></svg>,
};

// What the simulated receipt read returns, in turn.
const SCANS = [
  { merchant: "Bluebird", category: "transport", desc: "Taxi", amount: 124000 },
  { merchant: "Solaria Plaza Semanggi", category: "meals", desc: "Lunch with a vendor", amount: 286000 },
  { merchant: "Gramedia", category: "office", desc: "Notebooks and pens", amount: 158500 },
];

export default function RequestFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { requests, requestById, createRequest, saveRequest, categories } = useRequests();
  const { vendors } = useVendors();
  const { items: catalogue } = useItems();
  const { assets: registerAssets } = useAssets();
  const { user } = useCurrentUser();
  const { workflows } = useApprovalWorkflows();
  const editing = id ? requestById(id) : null;
  const type = editing?.type || (params.get("type") === "expense" ? "expense" : "purchase");
  const isExpense = type === "expense";

  const [purpose, setPurpose] = useState(editing?.purpose || "");
  const [dept, setDept] = useState(editing?.dept || "");
  const [neededBy, setNeededBy] = useState(editing?.neededBy || iso(addDays(TODAY, 14)));
  const [vendor, setVendor] = useState(editing?.vendor || "");
  const [deliverTo, setDeliverTo] = useState(editing?.deliverTo || "company");
  const [deliverToOther, setDeliverToOther] = useState(editing?.deliverToOther || "");
  const [paidBy, setPaidBy] = useState(editing?.paidBy || "me");
  const [lines, setLines] = useState(() => (editing?.lines?.length ? editing.lines.map((l) => ({ ...l })) : [isExpense ? blankExpense() : blankPurchase()]));
  const [attachments, setAttachments] = useState(editing?.attachments || []);
  const [showErrors, setShowErrors] = useState(false);
  const [scanning, setScanning] = useState(false);
  const scanRef = useRef(null);
  const scanTurn = useRef(0);

  const activeVendors = useMemo(() => vendors.filter((v) => v.status === "active" && !v.employeeOf).sort((a, b) => a.name.localeCompare(b.name)), [vendors]);
  const activeCats = categories.filter((c) => c.active);
  const catOf = (k) => categories.find((c) => c.key === k);
  const payee = employeePayeeOf(user.id);

  const draft = {
    type, purpose: purpose.trim(), dept, lines, attachments,
    ...(isExpense ? { paidBy } : { neededBy, vendor, deliverTo, deliverToOther }),
  };
  const total = requestTotal(draft);
  const approval = requiredRequestApprovals({ ...draft, requester: editing?.requester || { id: user.id, name: user.name } }, workflows);
  const dupes = isExpense ? duplicateLines({ ...draft, id: editing?.id }, requests) : [];

  const patchLine = (lid, p) => setLines((ls) => ls.map((l) => (l.id === lid ? { ...l, ...p } : l)));

  // Master Data link (12 Dec 2026): a purchase line can name an Item (fills
  // unit, type and the purchase price as the estimate) or an Asset (a new asset
  // of a category, or more cost on an existing one). The link carries on to the
  // PO and the bill. Free text stays fine for one-off buys.
  const activeItems = useMemo(() => catalogue.filter(isUsableInBills).sort((a, b) => a.name.localeCompare(b.name)), [catalogue]);
  const pickItem = (lid, it) => {
    const cur = lines.find((l) => l.id === lid);
    patchLine(lid, {
      ...itemLink(it), desc: it.name, unit: it.primary_unit || cur?.unit || "",
      lineType: isServiceItem(it) ? "service" : "goods",
      ...(Number(cur?.price) > 0 ? {} : { price: Number(it.purchase_price) || 0 }),
    });
  };
  const pickAsset = (lid, link) => {
    const cur = lines.find((l) => l.id === lid);
    const asset = link.assetId ? registerAssets.find((a) => a.id === link.assetId) : null;
    patchLine(lid, { ...assetLink(link), lineType: "goods", ...(asset && (!cur?.desc || cur?.itemId || asset.name.toLowerCase().includes(cur.desc.trim().toLowerCase())) ? { desc: asset.name } : {}) });
  };
  // Typing keeps an asset link (the text names the asset) but drops an item
  // link (the text was the item's name).
  const typeDesc = (lid, text) => {
    const cur = lines.find((l) => l.id === lid);
    patchLine(lid, { desc: text, ...(cur?.itemId ? { itemId: undefined } : {}) });
  };

  // ── Expense: warnings per line ──
  // A merchant that's a vendor withholding PPh 23 should send its invoice as
  // a bill — the payer withholds, which an employee can't do.
  const pph23Vendor = (merchant) => {
    const m = String(merchant || "").trim().toLowerCase();
    if (m.length < 4) return null;
    return vendors.find((v) => String(v.pph || "").startsWith("pph23") && (v.name.toLowerCase().includes(m) || m.includes(v.name.toLowerCase())));
  };

  // Simulated receipt read: a new line with what the receipt says.
  function onScan(fileList) {
    const f = Array.from(fileList || [])[0];
    if (!f) return;
    setScanning(true);
    setTimeout(() => {
      const s = SCANS[scanTurn.current++ % SCANS.length];
      const line = { ...blankExpense(), ...s, date: iso(addDays(TODAY, -1)), receipt: { name: f.name, size: f.size, url: URL.createObjectURL(f) }, scanned: true };
      setLines((ls) => {
        const empty = ls.length === 1 && !ls[0].merchant && !ls[0].amount;
        return empty ? [line] : [...ls, line];
      });
      setScanning(false);
    }, 1200);
  }

  // ── What still stops a submit ──
  const filled = isExpense ? lines.filter((l) => l.merchant || l.amount || l.category) : lines.filter((l) => l.desc || l.price);
  const blocks = [];
  if (!purpose.trim()) blocks.push(isExpense ? "Say what the expense was for" : "Say why it's needed");
  if (!dept) blocks.push("Pick a department");
  if (!filled.length) blocks.push("Add at least one line");
  filled.forEach((l, i) => {
    if (isExpense) {
      if (!l.merchant) blocks.push(`Line ${i + 1}: who was paid`);
      if (!l.category) blocks.push(`Line ${i + 1}: pick a category`);
      if (!(Number(l.amount) > 0)) blocks.push(`Line ${i + 1}: enter the amount`);
      const need = catOf(l.category)?.receiptAbove ?? 0;
      if (!l.receipt && Number(l.amount) >= need) blocks.push(`Line ${i + 1}: attach the receipt`);
      if (l.date > iso(TODAY)) blocks.push(`Line ${i + 1}: the date is in the future`);
    } else {
      if (!l.desc) blocks.push(`Line ${i + 1}: what's to be bought`);
      if (!(Number(l.qty) > 0)) blocks.push(`Line ${i + 1}: quantity must be more than 0`);
      if (!(Number(l.price) > 0)) blocks.push(`Line ${i + 1}: enter an estimated price`);
    }
  });
  const canSubmit = blocks.length === 0;
  const bad = (cond) => (showErrors && cond ? " is-blocking" : "");

  function save(mode) {
    if (mode === "submit" && !canSubmit) { setShowErrors(true); return; }
    const payload = { ...draft, lines: filled.length ? filled : lines };
    if (editing) {
      const out = saveRequest(editing.id, payload, { by: user.name, submit: mode === "submit" });
      navigate(`/requests/${editing.id}`, { state: { toast: mode === "submit" ? (out?.status === "approved" ? "Approved on submit" : "Submitted for approval") : "Draft saved" } });
      return;
    }
    const created = createRequest(payload, { user, submit: mode === "submit" });
    navigate(`/requests/${created.id}`, { state: { toast: mode === "submit" ? (created.status === "approved" ? "Approved on submit" : "Submitted for approval") : "Draft saved" } });
  }
  const leave = () => navigate(editing ? `/requests/${editing.id}` : "/requests");

  const footNote = blocks[0] && (showErrors || filled.length > 0)
    ? <span className="danger">{Ico.danger}{blocks[0]}</span>
    : canSubmit
      ? (approval.count === 0 ? "No approval needed — approved when you submit" : `Goes to ${approval.approvers.join(approval.order === "in" ? " → " : ", ")} after you submit`)
      : isExpense ? "Add what you paid, with the receipt, to continue" : "Say what's needed and why to continue";

  return (
    <div className="bd-page bc-page pof-page rq-form">
      <div className="bc-head">
        <button type="button" className="bc-back" onClick={leave}>{Ico.back}{editing ? `Back to ${editing.no}` : "Back to requests"}</button>
        <div className="bc-title">
          <span>{editing ? `Edit ${editing.no}` : `New ${REQUEST_TYPE_LABEL[type]} Request`}</span>
          {total > 0 && <><span className="bc-title-dot" aria-hidden>•</span><span className="bc-title-amt">IDR {fmt2(total)}</span></>}
        </div>
      </div>

      <div className="bc-body">
        <div className="bc-form-scroll">
          <div className="bc-form">
            {editing?.sentBack && (
              <div className="bc-banner pof-banner warn">
                {Ico.danger}
                <div>
                  <div className="bc-banner-title">Sent back by {editing.sentBack.by} on {editing.sentBack.at}</div>
                  <div className="bc-banner-sub">“{editing.sentBack.note}” Change what's asked and submit again — approval starts from the beginning.</div>
                </div>
              </div>
            )}

            {/* About */}
            <section className="bc-card">
              <h3 className="bc-card-title">{isExpense ? "Expense" : "Request"}</h3>
              <div className="rq-grid2">
                <div className={`bc-fld rq-span2${bad(!purpose.trim())}`}>
                  <label htmlFor="rq-purpose">{isExpense ? "What was it for" : "Why it's needed"}</label>
                  <input id="rq-purpose" className="bc-input" type="text" value={purpose} onChange={(e) => setPurpose(e.target.value)}
                    placeholder={isExpense ? "e.g. Client visit to PT Bersama Industri, Bandung" : "e.g. Laptops for the three new sales hires starting 5 May"} />
                  {showErrors && !purpose.trim() && <div className="bc-field-msg blocking">{isExpense ? "Say what the expense was for" : "Say why it's needed"}</div>}
                </div>
                <div className={`bc-fld${bad(!dept)}`}>
                  <label htmlFor="rq-dept">Department</label>
                  <div className="bc-native-sel">
                    <select id="rq-dept" className="bc-input" value={dept} onChange={(e) => setDept(e.target.value)}>
                      <option value="">Select department</option>
                      {DEPTS.map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                    {Ico.chev}
                  </div>
                  <div className="bc-help">Tags the cost to the department in reports.</div>
                </div>
                {!isExpense && (
                  <div className="bc-fld">
                    <label htmlFor="rq-needed">Needed by</label>
                    <input id="rq-needed" className="bc-input bc-mono" type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
                  </div>
                )}
                <div className="bc-fld">
                  <label>Requested by</label>
                  <input className="bc-input" value={editing?.requester?.name || user.name} disabled readOnly />
                </div>
              </div>
            </section>

            {/* Purchase: vendor & delivery */}
            {!isExpense && (
              <section className="bc-card">
                <h3 className="bc-card-title">Vendor &amp; Delivery</h3>
                <div className="rq-grid2">
                  <div className="bc-fld">
                    <label htmlFor="rq-vendor">Suggested vendor <span className="bc-opt">optional</span></label>
                    <div className="bc-native-sel">
                      <select id="rq-vendor" className="bc-input" value={vendor} onChange={(e) => setVendor(e.target.value)}>
                        <option value="">No preference — purchasing picks</option>
                        {activeVendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                      </select>
                      {Ico.chev}
                    </div>
                    <div className="bc-help">{vendor ? "A PO to another vendor needs its own approval." : "Purchasing chooses the vendor when raising the PO."}</div>
                  </div>
                  <div className="bc-fld">
                    <label htmlFor="rq-ship">Deliver to</label>
                    <div className="bc-native-sel">
                      <select id="rq-ship" className="bc-input" value={deliverTo} onChange={(e) => setDeliverTo(e.target.value)}>
                        <option value="company">{COMPANY.legalName} — {COMPANY.address}</option>
                        <option value="other">Another address…</option>
                      </select>
                      {Ico.chev}
                    </div>
                    {deliverTo === "other" && <input className="bc-input" type="text" placeholder="Gudang, site or branch address" value={deliverToOther} onChange={(e) => setDeliverToOther(e.target.value)} aria-label="Delivery address" />}
                  </div>
                </div>
              </section>
            )}

            {/* Expense: paid by */}
            {isExpense && (
              <section className="bc-card">
                <h3 className="bc-card-title">Paid By</h3>
                <div className="rq-paidby" role="radiogroup" aria-label="Paid by">
                  {Object.entries(PAID_BY_LABEL).map(([k, lbl]) => (
                    <label key={k} className={paidBy === k ? "on" : ""}>
                      <input type="radio" name="rq-paidby" checked={paidBy === k} onChange={() => setPaidBy(k)} />
                      <span>{lbl}<small>{k === "me" ? "You paid with your own money. Finance pays you back once it's approved and booked." : "Paid from the office petty cash. Nothing to pay back; the petty cash balance goes down."}</small></span>
                    </label>
                  ))}
                </div>
                {paidBy === "me" && !payee && (
                  <div className="bc-help warn" style={{ marginTop: 8 }}>You're not set up as a payee yet, so Finance adds your bank account before paying you (draft: employees are vendors for now, research §8 Q6).</div>
                )}
                {paidBy === "me" && payee && <div className="bc-help" style={{ marginTop: 8 }}>Paid to {payee.name}'s bank account on file.</div>}
              </section>
            )}

            {/* Lines */}
            <section className="bc-card">
              <h3 className="bc-card-title">{isExpense ? "What You Paid" : "What's Needed"}</h3>
              {isExpense && (
                <div className="rq-scan">
                  {Ico.scan}
                  <div className="rq-scan-txt">
                    {scanning ? <strong>Reading the receipt…</strong> : <><strong>Scan a receipt</strong> — Klay reads the merchant, date and amount and adds a line. Check the category before submitting.</>}
                  </div>
                  <input ref={scanRef} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.heic,image/*,application/pdf" onChange={(e) => { onScan(e.target.files); e.target.value = ""; }} />
                  <button type="button" className="bc-btn outline" disabled={scanning} onClick={() => scanRef.current?.click()}>{Ico.attach}Upload receipt</button>
                </div>
              )}
              <div className="bc-table-box">
                <div className="bc-table-scroll">
                  {isExpense ? (
                    <table className="bc-lines rq-lines">
                      <colgroup><col style={{ width: 128 }} /><col style={{ width: 170 }} /><col style={{ width: 190 }} /><col style={{ width: 190 }} /><col style={{ width: 140 }} /><col style={{ width: 36 }} /></colgroup>
                      <thead><tr><th>Date</th><th>Paid to</th><th>Category</th><th>Description</th><th className="r">Amount (IDR)</th><th /></tr></thead>
                      <tbody>
                        {lines.map((l, i) => {
                          const cat = catOf(l.category);
                          const dup = dupes.find((d) => d.lineId === l.id);
                          const p23 = pph23Vendor(l.merchant);
                          const needReceipt = Number(l.amount) >= (cat?.receiptAbove ?? 0);
                          return (
                            <tr key={l.id}>
                              <td><input className="bc-input bc-mono" type="date" value={l.date} max={iso(TODAY)} onChange={(e) => patchLine(l.id, { date: e.target.value })} aria-label={`Line ${i + 1} date`} /></td>
                              <td className={bad(!l.merchant).trim()}>
                                <input className="bc-input" type="text" placeholder="Merchant" value={l.merchant} onChange={(e) => patchLine(l.id, { merchant: e.target.value })} aria-label={`Line ${i + 1} paid to`} />
                                {p23 && <div className="rq-line-note warn">{p23.name} withholds PPh 23 — send their invoice as a bill, not an expense. <Link to="/bills/new">Record a bill</Link></div>}
                              </td>
                              <td className={bad(!l.category).trim()}>
                                <div className="bc-native-sel">
                                  <select className="bc-input" value={l.category} onChange={(e) => patchLine(l.id, { category: e.target.value })} aria-label={`Line ${i + 1} category`}>
                                    <option value="">Pick a category</option>
                                    {activeCats.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
                                  </select>
                                  {Ico.chev}
                                </div>
                                {cat?.pph21 && <div className="rq-line-note">May count as income for PPh 21 — Finance checks it.</div>}
                              </td>
                              <td>
                                <input className="bc-input" type="text" placeholder="e.g. Taxi to the client" value={l.desc} onChange={(e) => patchLine(l.id, { desc: e.target.value })} aria-label={`Line ${i + 1} description`} />
                                <label className="rq-faktur" title="Only a faktur pajak in the company's name lets Finance claim the PPN. A shop receipt (struk) doesn't.">
                                  <input type="checkbox" checked={!!l.faktur} onChange={(e) => patchLine(l.id, { faktur: e.target.checked })} />
                                  Faktur pajak in the company's name
                                </label>
                              </td>
                              <td className={bad(!(Number(l.amount) > 0)).trim()}>
                                <input className="bc-input bc-num" type="text" inputMode="numeric" placeholder="000" value={l.amount ? Number(l.amount).toLocaleString("id-ID") : ""} onChange={(e) => patchLine(l.id, { amount: digits(e.target.value) })} aria-label={`Line ${i + 1} amount`} />
                                <div style={{ marginTop: 4, textAlign: "right" }}>
                                  {l.receipt ? (
                                    <span className="rq-receipt" title={l.receipt.name}>{Ico.file}{l.receipt.name}</span>
                                  ) : (
                                    <label className={`rq-receipt${showErrors && needReceipt ? " missing" : ""}`}>
                                      {Ico.attach}Attach receipt
                                      <input type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) patchLine(l.id, { receipt: { name: f.name, size: f.size, url: URL.createObjectURL(f) } }); e.target.value = ""; }} />
                                    </label>
                                  )}
                                </div>
                                {dup && <div className="rq-line-note warn">Same amount, date and merchant as {dup.other} — check it isn't claimed twice.</div>}
                                {l.scanned && <div className="rq-line-note">Read from the receipt</div>}
                              </td>
                              <td><button type="button" className="bc-row-del" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.id !== l.id))} aria-label={`Remove line ${i + 1}`}>{Ico.x}</button></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <table className="bc-lines rq-lines">
                      <colgroup><col style={{ width: 280 }} /><col style={{ width: 150 }} /><col style={{ width: 72 }} /><col style={{ width: 80 }} /><col style={{ width: 150 }} /><col style={{ width: 140 }} /><col style={{ width: 36 }} /></colgroup>
                      <thead><tr><th>Item or service</th><th>Type</th><th className="r">Qty</th><th>Unit</th><th className="r">Est. Unit Price (IDR)</th><th className="r">Est. Subtotal (IDR)</th><th /></tr></thead>
                      <tbody>
                        {lines.map((l, i) => (
                          <tr key={l.id}>
                            <td className={bad(!l.desc).trim()}>
                              <LineLinkPicker value={l.desc} link={l} items={activeItems} assets={registerAssets}
                                onText={(v) => typeDesc(l.id, v)} onPickItem={(it) => pickItem(l.id, it)} onPickAsset={(lk) => pickAsset(l.id, lk)}
                                placeholder="Pick an item or asset, or describe it" ariaLabel={`Line ${i + 1} item or description`} invalid={showErrors && !l.desc} />
                              <LineLinkTag line={l} />
                            </td>
                            <td>
                              {/* Type comes from what the line links to: an item's type, and an
                                  asset is always goods. Only a free-text line picks it. */}
                              {l.itemId || l.assetId || l.assetCategory ? (
                                <span className={`pod-type-tag ${l.lineType === "service" ? "service" : "goods"}`} title={l.itemId ? "From the item's type" : "An asset is goods"} aria-label={`Line ${i + 1} type`}>{l.lineType === "service" ? "Service" : "Goods"}</span>
                              ) : (
                                <div className="pof-kind" role="group" aria-label={`Line ${i + 1} type`}>
                                  <button type="button" className={l.lineType !== "service" ? "on" : ""} onClick={() => patchLine(l.id, { lineType: "goods" })}>Goods</button>
                                  <button type="button" className={l.lineType === "service" ? "on" : ""} onClick={() => patchLine(l.id, { lineType: "service" })}>Service</button>
                                </div>
                              )}
                            </td>
                            <td className={bad(!(Number(l.qty) > 0)).trim()}><input className="bc-input bc-num" type="text" inputMode="decimal" value={l.qty} onChange={(e) => patchLine(l.id, { qty: e.target.value.replace(/[^\d.]/g, "") })} aria-label={`Line ${i + 1} quantity`} /></td>
                            <td><input className="bc-input" type="text" placeholder="pcs" value={l.unit} onChange={(e) => patchLine(l.id, { unit: e.target.value })} aria-label={`Line ${i + 1} unit`} /></td>
                            <td className={bad(!(Number(l.price) > 0)).trim()}><input className="bc-input bc-num" type="text" inputMode="numeric" placeholder="000" value={l.price ? Number(l.price).toLocaleString("id-ID") : ""} onChange={(e) => patchLine(l.id, { price: digits(e.target.value) })} aria-label={`Line ${i + 1} estimated unit price`} /></td>
                            <td className="r"><span className="bc-cell-amt">{fmt2(purchaseLineTotal(l))}</span></td>
                            <td><button type="button" className="bc-row-del" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.id !== l.id))} aria-label={`Remove line ${i + 1}`}>{Ico.x}</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
                <button type="button" className="bc-add-item" onClick={() => setLines((ls) => [...ls, isExpense ? blankExpense() : blankPurchase()])}>{Ico.plus}Add {isExpense ? "another expense" : "item"}</button>
                <div className="bc-net"><span>{isExpense ? "TOTAL (IDR)" : "ESTIMATED TOTAL (IDR)"}</span><span className="bc-amt">{fmt2(total)}</span></div>
              </div>
              <div className="bc-help">
                {isExpense
                  ? "Amounts as paid, tax included. Pick the category — Finance maps it to the account. Tick the faktur box only if the tax invoice names the company."
                  : "Estimated prices are enough — the PO carries the vendor's actual price. Goods are ordered by qty; a service by amount."}
              </div>
            </section>

            {/* Approval preview */}
            <section className="bc-card">
              <h3 className="bc-card-title">Approval</h3>
              <div className="pof-approval">
                {approval.count === 0
                  ? <><strong>No approval needed</strong> — it's approved when you submit.</>
                  : <><strong>Needs {approval.count} approval{approval.count === 1 ? "" : "s"}</strong>{approval.count > 1 ? (approval.order === "in" ? ", one after another" : ", in any order") : ""} — set in <Link to={`/approval/${WORKFLOW_KEY[type]}`}>Approval Workflow</Link>. You never approve your own request.</>}
                <ul>{approval.reasons.map((r) => <li key={r.key}>{r.text}</li>)}</ul>
                <div className="rq-muted">{isExpense ? "Then Finance approves last — checks the category, receipts and tax — which books it, and pays you." : "After approval, purchasing raises the PO."}</div>
              </div>
            </section>

            {/* Purchase: quote */}
            {!isExpense && (
              <section className="bc-card">
                <h3 className="bc-card-title">Attachment</h3>
                {attachments.length > 0 && (
                  <div className="bc-att-group">
                    <div className="bc-att-lbl">Quote</div>
                    {attachments.map((a, i) => (
                      <div key={`${a.name}-${i}`} className="bc-att-file">
                        <span className="bc-att-ico">{Ico.file}</span>
                        <span className="bc-att-name">{a.name}</span>
                        <span className="bc-att-size"><span className="bc-dot" />{Math.max(1, Math.round((a.size || 0) / 1024))} KB</span>
                        <button type="button" className="bc-att-del" onClick={() => setAttachments((xs) => xs.filter((_, j) => j !== i))} aria-label={`Remove ${a.name}`}>{Ico.x}</button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="bc-att-chips">
                  <label className="bc-att-chip pof-att-chip">
                    {Ico.attach}Quote (penawaran) or a screenshot
                    <input type="file" multiple hidden onChange={(e) => {
                      const files = Array.from(e.target.files || []).map((f) => ({ name: f.name, size: f.size, url: URL.createObjectURL(f) }));
                      setAttachments((xs) => [...xs, ...files]);
                      e.target.value = "";
                    }} />
                  </label>
                </div>
                <div className="bc-help">Optional. The approver sees it next to the request, and it's copied to the PO.</div>
              </section>
            )}
          </div>
        </div>
      </div>

      <div className="bc-footer">
        <div className="bc-footer-note">{footNote}</div>
        <div className="bc-footer-btns">
          <button type="button" className="bc-btn outline danger" onClick={leave}>{Ico.x}Cancel</button>
          <button type="button" className="bc-btn outline" onClick={() => save("draft")}>{Ico.draft}Save as a Draft</button>
          <button type="button" className="bc-btn primary" onClick={() => save("submit")} title={blocks[0] || ""}>
            {Ico.send}{approval.count === 0 ? "Submit, Approved on Submit" : "Submit for Approval"}
          </button>
        </div>
      </div>
    </div>
  );
}

