import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useVendors } from "../state/VendorsContext";
import { useItems, isUsableInBills } from "../state/ItemsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useBills } from "../state/BillsContext";
import { getActiveAccounts } from "../data/seed/coa";
import { COMPANY } from "../data/seed/company";
import AccountCombobox from "../components/AccountCombobox";
import PurchaseOrderDocument from "../components/PurchaseOrderDocument";
import UploadedFileView from "../components/UploadedFileView";
import { TODAY } from "../lib/clock";
import {
  LINE_TYPE_LABEL, PO_TAX_CHOICES, approvalContext, isoLocal, lineNet, lineTypeOf, linkedBills, nextPoNumber, poTotals, reapprovalReasons, requiredPoApprovals,
} from "../lib/purchaseOrders";
import { isServiceItem } from "../data/seed/items";
import { useRequests } from "../state/RequestsContext";
import { fromRequestCheck, orderedByLine } from "../lib/requests";
import { useAssets } from "../state/AssetsContext";
import { ASSET_LINE_CATEGORIES, assetAccountFor, linkableAssets, carryLink } from "../lib/lineLinks";

// A PO line books to an Account, an Item (Item Master) or an Asset (Asset
// Register: a new asset of a category, or more cost on an existing one) —
// 12 Dec 2026. The kind is derived from what the line links to.
const kindOf = (l) => (l.itemId ? "item" : (l.assetId || l.assetCategory) ? "asset" : "account");
import "./modules.css";
import "./bill-detail.css";
import "./bill-create.css";
import "./purchase-orders.css";

// New / edit purchase order (prototype, 8 Dec 2026). 9 Dec 2026: same pattern
// and layout as Create Bill (production AP design) — back link + title, the
// form as cards on the left, the live printable PO as the Document Preview on
// the right, Cancel / Save as a Draft / Submit in the footer.
//
// A PO is raised directly or for a purchase request (?request=, picked first
// in the Create PO popup). Lines are a SERVICE (an account) or a catalogue ITEM.
// The approval card shows, before submitting, how many approvals the PO will
// need and why — the same derivation the approver will read.
//
// Editing an OPEN (approved) PO applies directly unless the edit commits more
// money (higher total, other vendor, new lines); the banner says which before
// saving.
//
// 12 Dec 2026: Create PO starts like Create Invoice — "Upload existing PDF"
// (?mode=upload) or the one Klay PO template (no mode). An uploaded PO was
// raised outside Klay: Klay reads it and fills the form, the PDF itself is the
// Document Preview, and the number printed on it stays as a reference
// (uploadedNo) next to the PO's own Klay number. It goes through the same
// approval as a template PO.
const UPLOAD_EXT = ["pdf", "png", "jpg", "jpeg", "heic"];
const UPLOAD_MAX = 20 * 1024 * 1024;
const fmtSize = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

const ACCOUNTS = getActiveAccounts().slice().sort((a, b) => a.code.localeCompare(b.code));
const TERMS = ["COD", "NET 7", "NET 14", "NET 15", "NET 30", "NET 45", "NET 60"];
const fmt2 = (n) => Number(n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const digits = (s) => Number(String(s).replace(/[^\d]/g, "")) || 0;
const iso = isoLocal;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const PDF_LANGS = [{ key: "id", label: "Bahasa" }, { key: "en", label: "English" }];

let lineSeq = 100;
// lineType (12 Dec 2026): Goods are billed — and later received — by qty;
// a Service is billed by amount. An item line takes it from the item.
const blankLine = () => ({ id: `n${++lineSeq}`, kind: "account", lineType: "service", account: "", itemId: "", desc: "", qty: 1, unit: "", price: 0, discount: 0, taxKey: "ppn12dnl" });
const itemLineType = (it) => (isServiceItem(it) ? "service" : "goods");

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
  check: <svg viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>,
  upload: <svg viewBox="0 0 24 24" aria-hidden><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v4a2 2 0 002 2h12a2 2 0 002-2v-4"/></svg>,
  folder: <svg viewBox="0 0 24 24" aria-hidden><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/></svg>,
};

export default function PurchaseOrderFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { pos, poById, createPo, savePo, policy } = usePurchaseOrders();
  const { vendors, vendorById } = useVendors();
  const { items } = useItems();
  const { user } = useCurrentUser();
  const editing = id ? poById(id) : null;
  // From an approved purchase request (12 Dec 2026 draft): ?request=<id> fills
  // the form with what's left to order on each of its lines. One request can
  // become several POs — remove the lines another vendor will supply.
  const { requestById, logPoRaised } = useRequests();
  const fromReq = requestById(editing?.requestId || params.get("request") || "");
  const reqSeed = !editing && fromReq ? orderedByLine(fromReq, pos).filter((r) => r.leftQty > 0) : null;
  const isOpenEdit = editing?.status === "open";
  const { bills } = useBills();
  // Ramp's rule: once a bill is linked the vendor can't change.
  const vendorLocked = isOpenEdit && linkedBills(editing, bills).length > 0;

  const [vendor, setVendor] = useState(editing?.vendor || (reqSeed ? fromReq.vendor || "" : "") || params.get("vendor") || "");
  const [date, setDate] = useState(editing?.date || iso(TODAY));
  const [deliveryDate, setDeliveryDate] = useState(editing?.deliveryDate || (reqSeed && fromReq.neededBy) || iso(addDays(TODAY, 14)));
  const [terms, setTerms] = useState(editing?.terms || "NET 30");
  const [shipTo, setShipTo] = useState(editing?.shipTo || (reqSeed ? fromReq.deliverTo || "company" : "company"));
  const [shipToOther, setShipToOther] = useState(editing?.shipToOther || (reqSeed ? fromReq.deliverToOther || "" : ""));
  const [memo, setMemo] = useState(editing?.memo || (reqSeed ? `${fromReq.purpose} (${fromReq.no})` : ""));
  const [noteToVendor, setNoteToVendor] = useState(editing?.noteToVendor || "");
  const [lines, setLines] = useState(() => (editing?.lines?.length
    ? editing.lines.map((l) => ({ kind: kindOf(l), itemId: "", ...l, lineType: lineTypeOf(l) }))
    : reqSeed?.length
      ? reqSeed.map((r) => ({ ...blankLine(), kind: kindOf(r.line), ...carryLink(r.line), account: assetAccountFor(r.line), lineType: r.line.lineType || "goods", desc: r.line.desc, qty: r.leftQty, unit: r.line.unit || "", price: Number(r.line.price) || 0, requestLineId: r.line.id }))
      : [blankLine()]));
  const [attachments, setAttachments] = useState(editing?.attachments || (reqSeed ? fromReq.attachments || [] : []));
  const [showErrors, setShowErrors] = useState(false);
  const [lang, setLang] = useState("id");
  const [previewOpen, setPreviewOpen] = useState(true);
  const [previewTab, setPreviewTab] = useState("po");
  const formScrollRef = useRef(null);

  // Upload path (Create PO › Upload existing PDF).
  const isUpload = editing ? editing.source === "upload" : params.get("mode") === "upload";
  const [uploadedFile, setUploadedFile] = useState(editing?.uploadedFile || null);
  const [uploadedNo, setUploadedNo] = useState(editing?.uploadedNo || "");
  const [upload, setUpload] = useState(null);      // { name, size, pct, phase }
  const [uploadErr, setUploadErr] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [aiFilled, setAiFilled] = useState(false);
  const fileRef = useRef(null);

  const activeVendors = useMemo(() => vendors.filter((v) => v.status === "active" && !v.employeeOf).sort((a, b) => a.name.localeCompare(b.name)), [vendors]);
  // Item Master lifecycle (Active only), the same rule bills use.
  const activeItems = useMemo(() => items.filter(isUsableInBills), [items]);
  const { assets: registerAssets } = useAssets();
  const assetOptions = useMemo(() => linkableAssets(registerAssets), [registerAssets]);
  // "new:<category>" or "asset:<id>" → the line's link and its asset account.
  const pickAsset = (lid, v) => {
    const [mode, key] = String(v).split(":");
    const link = mode === "asset" ? { assetId: key, assetCategory: undefined } : mode === "new" ? { assetId: undefined, assetCategory: key } : { assetId: undefined, assetCategory: undefined };
    const asset = link.assetId ? registerAssets.find((a) => a.id === link.assetId) : null;
    patchLine(lid, { ...link, lineType: "goods", account: assetAccountFor({ ...link, asset }), ...(asset ? { desc: lines.find((x) => x.id === lid)?.desc || asset.name } : {}) });
  };
  const v = vendorById(vendor);
  const poNo = editing?.poNo || nextPoNumber(pos, date);

  const draft = {
    vendor, date, deliveryDate, terms, shipTo, shipToOther, memo, noteToVendor, lines, attachments,
    ...(fromReq ? { requestId: fromReq.id, requestNo: fromReq.no } : {}),
    ...(isUpload ? { source: "upload", uploadedFile, uploadedNo: uploadedNo.trim() } : {}),
  };
  const totals = poTotals(draft);
  // Editing an approved PO: it was approved before, at its current vendor.
  const history = editing?.approvedAt ? { approvedAt: editing.approvedAt, previous: { vendor: editing.vendor } } : {};
  const fromRequest = fromReq ? fromRequestCheck(fromReq, { id: editing?.id, vendor }, pos, totals.dpp) : null;
  const ctx = { ...approvalContext({ ...draft, id: editing?.id, ...history }, pos, v), fromRequest };
  const req = requiredPoApprovals(totals.total, ctx, policy);
  const reapproval = isOpenEdit ? reapprovalReasons(editing, { ...editing, ...draft }) : [];

  const patchLine = (lid, p) => setLines((ls) => ls.map((l) => (l.id === lid ? { ...l, ...p } : l)));
  const pickItem = (lid, itemId) => {
    const it = activeItems.find((i) => i.id === itemId);
    patchLine(lid, { itemId, desc: it?.name || "", unit: it?.primary_unit || "", price: it?.purchase_price || 0, account: "", ...(it ? { lineType: itemLineType(it) } : {}) });
  };
  const pickVendor = (vid) => {
    setVendor(vid);
    const nv = vendorById(vid);
    if (nv?.payment_terms && TERMS.includes(nv.payment_terms)) setTerms(nv.payment_terms);
  };

  // ── Upload: check the file, simulate upload + read, then fill the form ──
  function onFiles(fileList) {
    setDragOver(false);
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (files.length > 1) { setUploadErr({ title: "Upload one file at a time", detail: "Drop the PO only — add the vendor quote under Attachment." }); return; }
    const f = files[0];
    const ext = (f.name.split(".").pop() || "").toLowerCase();
    if (!UPLOAD_EXT.includes(ext)) { setUploadErr({ title: "Unsupported file format", detail: `“${f.name}” can't be read. Upload a PDF (.pdf), PNG (.png), JPG (.jpg) or HEIC (.heic).` }); return; }
    if (f.size > UPLOAD_MAX) { setUploadErr({ title: "File is too large", detail: `“${f.name}” is ${fmtSize(f.size)}. The limit is 20 MB.` }); return; }
    if (f.size === 0) { setUploadErr({ title: "The file is empty or damaged", detail: `“${f.name}” has no content Klay can read. Export the PO again and retry.` }); return; }
    setUploadErr(null);
    const file = { name: f.name, size: f.size, type: f.type, url: URL.createObjectURL(f) };
    setUpload({ name: f.name, size: fmtSize(f.size), pct: 0, phase: "upload" });
    setTimeout(() => setUpload((u) => u && { ...u, pct: 50 }), 400);
    setTimeout(() => setUpload((u) => u && { ...u, pct: 100 }), 900);
    setTimeout(() => setUpload((u) => u && { ...u, phase: "read" }), 1100);
    setTimeout(() => { setUpload(null); fillFromPdf(file); }, 2300);
  }

  // Simulated read of the uploaded PO: a vendor, two lines (a catalogue item
  // and a service), dates, terms and the number printed on it.
  function fillFromPdf(file) {
    const nv = activeVendors.find((x) => x.pkp === "PKP" && x.category === "inventory") || activeVendors.find((x) => x.pkp === "PKP") || activeVendors[0];
    const it = activeItems.find((x) => x.purchase_price > 0);
    const pdfDate = iso(addDays(TODAY, -1));
    setUploadedFile(file);
    setPreviewOpen(true);
    setPreviewTab("po");
    if (nv) pickVendor(nv.id);
    setDate(pdfDate);
    setDeliveryDate(iso(addDays(TODAY, 13)));
    setUploadedNo(`PO/${(nv?.code || "EXT").replace(/[^A-Z0-9]/gi, "")}/${pdfDate.slice(0, 4)}/${pdfDate.slice(5, 7)}/0117`);
    setLines([
      ...(it ? [{ ...blankLine(), kind: "item", lineType: itemLineType(it), itemId: it.id, desc: it.name, unit: it.primary_unit || "", qty: 40, price: it.purchase_price }] : []),
      { ...blankLine(), kind: "account", account: "6-4000", desc: "Delivery and unloading", qty: 1, unit: "trip", price: 750000 },
    ]);
    setNoteToVendor("Kirim ke gudang. Mohon sertakan surat jalan.");
    setAiFilled(true);
  }

  // What still stops a save / submit — the first one shows in the footer.
  const filled = lines.filter((l) => l.desc || l.price || l.account || l.itemId);
  const blocks = [];
  if (isUpload && !uploadedFile) blocks.push("Upload the PO PDF");
  if (!vendor) blocks.push("Pick a vendor");
  if (!filled.length) blocks.push("Add at least one line");
  filled.forEach((l, i) => {
    if (l.kind === "account" && !l.account) blocks.push(`Line ${i + 1}: pick an account`);
    if (l.kind === "item" && !l.itemId) blocks.push(`Line ${i + 1}: pick an item`);
    if (l.kind === "asset" && !l.assetId && !l.assetCategory) blocks.push(`Line ${i + 1}: pick an asset`);
    if (!(Number(l.qty) > 0)) blocks.push(`Line ${i + 1}: quantity must be more than 0`);
    if (!(Number(l.price) > 0)) blocks.push(`Line ${i + 1}: enter a unit price`);
  });
  if (deliveryDate && deliveryDate < date) blocks.push("Delivery date is before the PO date");
  const canSubmit = blocks.length === 0;
  const canSaveDraft = !!vendor;

  function payload() {
    const clean = { itemId: "", assetId: undefined, assetCategory: undefined };
    return { ...draft, lines: filled.map(({ kind, ...l }) => (
      kind === "item" ? { ...l, account: "", assetId: undefined, assetCategory: undefined }
        : kind === "asset" ? { ...l, itemId: "" }
          : { ...l, ...clean }
    )) };
  }
  function save(mode) {
    if (mode !== "draft" && !canSubmit) { setShowErrors(true); return; }
    const by = user.name;
    if (editing) {
      const ctxNow = { ...approvalContext({ ...editing, ...payload(), ...history }, pos, v), fromRequest };
      savePo(editing.id, payload(), { by, submit: mode === "submit", ctx: ctxNow });
      navigate(`/purchase-orders/${editing.id}`, { state: { toast: isOpenEdit ? (reapproval.length ? "Sent back for approval" : "Changes saved") : mode === "submit" ? "Submitted" : "Draft saved" } });
      return;
    }
    const created = createPo(payload(), { by, submit: mode === "submit", ctx });
    if (fromReq) logPoRaised(fromReq.id, by, created.poNo, fromRequest?.within ? "Within the request — approved on submit" : fromRequest?.text);
    navigate(`/purchase-orders/${created.id}`, { state: { toast: mode === "submit" ? (created.status === "open" ? "Approved on submit" : "Submitted for approval") : "Draft saved" } });
  }
  const leave = () => navigate(editing ? `/purchase-orders/${editing.id}` : fromReq ? `/requests/${fromReq.id}` : "/purchase-orders");

  const previewStatus = isOpenEdit ? (reapproval.length ? "pending" : "open") : "draft";
  const previewPo = {
    ...draft, lines: filled, poNo, createdBy: editing?.createdBy || user.name,
    approvals: editing?.approvals || [], round: editing?.round || 0, approvedAt: editing?.approvedAt,
  };
  const bad = (cond) => (showErrors && cond ? " is-blocking" : "");
  const previewTabs = [{ k: "po", label: isUpload ? (uploadedFile?.name || "Uploaded PO") : `${poNo.replace(/\//g, "-")}.pdf` }, ...attachments.map((a, i) => ({ k: `a${i}`, label: a.name, attach: a }))];
  const activeTab = previewTabs.find((t) => t.k === previewTab) || previewTabs[0];

  const footNote = blocks[0] && (showErrors || filled.length > 0)
    ? <span className="danger">{Ico.danger}{blocks[0]}</span>
    : canSubmit
      ? (isOpenEdit
        ? (reapproval.length ? "Saving sends it back for approval" : "Changes apply straight away")
        : req.fromRequest ? "Within the approved request — approved when you submit" : req.count === 0 ? "No approval workflow — approved when you submit" : `Needs ${req.count} approval${req.count === 1 ? "" : "s"} after you submit`)
      : isUpload && !uploadedFile ? "Upload the PO PDF to continue" : "Pick a vendor and add at least one line to continue";

  return (
    <div className="bd-page bc-page pof-page">
      {/* ── Header ─────────────────────────────────────────────────── */}
      <div className="bc-head">
        <button type="button" className="bc-back" onClick={leave}>{Ico.back}{editing ? `Back to ${editing.poNo}` : "Back to purchase orders"}</button>
        <div className="bc-title">
          {v ? (
            <>
              <span>{v.name}</span>
              {totals.total > 0 && <><span className="bc-title-dot" aria-hidden>•</span><span className="bc-title-amt">IDR {fmt2(totals.total)}</span></>}
            </>
          ) : editing ? `Edit ${editing.poNo}` : "Create New Purchase Order"}
          {!previewOpen && (
            <button type="button" className="bc-show-preview" onClick={() => setPreviewOpen(true)}>{Ico.file}Show document preview</button>
          )}
        </div>
      </div>

      <div className={`bc-body${previewOpen ? " split" : ""}`}>
        <div className="bc-form-scroll" ref={formScrollRef}>
          <div className="bc-form">
            {isUpload && (
              <>
                <input ref={fileRef} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.heic,application/pdf,image/png,image/jpeg,image/heic"
                  onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
                {!upload ? (
                  <div className={`bc-upload${dragOver ? " over" : ""}${uploadErr ? " err" : ""}`}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => { e.preventDefault(); onFiles(e.dataTransfer.files); }}>
                    <div className="bc-upload-ico">{uploadErr ? Ico.danger : Ico.upload}</div>
                    <div className="bc-upload-txt">
                      <div className="bc-upload-title">{uploadErr ? uploadErr.title : uploadedFile ? "Upload another PO file to replace this one" : "Upload the PO file to auto-fill this purchase order"}</div>
                      <div className="bc-upload-sub">{uploadErr ? uploadErr.detail : <>PDF (.pdf), PNG (.png), JPG (.jpg), or HEIC (.heic)<span className="bc-dot" />Max 20 MB</>}</div>
                    </div>
                    <button type="button" className="bc-btn primary" onClick={() => fileRef.current?.click()}>{Ico.folder}{uploadErr ? "Try Again" : "Browse Files"}</button>
                  </div>
                ) : (
                  <div className="bc-uploading">
                    <div className="bc-uploading-row">
                      <span className="bc-spinner" aria-hidden />
                      <span className="bc-uploading-lbl">{upload.phase === "read" ? "Reading the PO…" : "Uploading file…"}</span>
                      <span className="bc-uploading-pct">{upload.phase === "read" ? "" : `${upload.pct}%`}</span>
                    </div>
                    <div className="bc-progress"><div className={`bc-progress-fill${upload.phase === "read" ? " indeterminate" : ""}`} style={{ width: `${upload.pct}%` }} /></div>
                    <div className="bc-uploading-file">{upload.name}<span className="bc-dot" />{upload.size}</div>
                  </div>
                )}
                {aiFilled && (
                  <div className="bc-banner">
                    {Ico.info}
                    <div>
                      <div className="bc-banner-title">Auto-filled from the uploaded PO</div>
                      <div className="bc-banner-sub">Check each field against the Document Preview before submitting. Klay gives the PO its own number; the number printed on the PDF stays as a reference.</div>
                    </div>
                  </div>
                )}
              </>
            )}
            {editing?.rejection && editing.status === "draft" && (
              <div className="bc-banner pof-banner danger">
                {Ico.danger}
                <div>
                  <div className="bc-banner-title">Rejected by {editing.rejection.by} on {editing.rejection.at}</div>
                  <div className="bc-banner-sub">“{editing.rejection.note}”</div>
                </div>
              </div>
            )}
            {fromReq && !editing && (
              <div className={`bc-banner pof-banner${fromRequest && !fromRequest.within ? " warn" : ""}`}>
                {Ico.info}
                <div>
                  <div className="bc-banner-title">From {fromReq.no} — {fromReq.requester.name}</div>
                  <div className="bc-banner-sub">
                    Lines are filled with what's left to order on the request. Remove the lines another vendor will supply and raise a second PO for them.
                    {" "}{fromRequest?.within
                      ? <>While it stays within the request (IDR {fmt2(fromRequest.headroom)} left, {fromReq.vendor ? "same vendor" : "any vendor"}), the request was the approval: <strong>approved on submit</strong>.</>
                      : <>{fromRequest?.text}.</>}
                  </div>
                </div>
              </div>
            )}
            {isOpenEdit && (
              <div className={`bc-banner pof-banner${reapproval.length ? " warn" : ""}`}>
                {Ico.info}
                <div>
                  <div className="bc-banner-title">{reapproval.length ? "Saving sends this PO back for approval" : "This PO is approved"}</div>
                  <div className="bc-banner-sub">
                    {reapproval.length
                      ? <>{reapproval.join(" · ")}. It stays usable for bills already linked; new bills wait until it's approved again.</>
                      : <>Edits that don't commit more money — notes, dates, a lower total — apply straight away and are logged. A higher total, another vendor or new lines send it back for approval. If the vendor has the PO, send them the updated copy after saving.</>}
                  </div>
                </div>
              </div>
            )}

            {/* PO Information */}
            <section className="bc-card">
              <h3 className="bc-card-title">PO Information</h3>
              <div className="bc-grid3">
                <div className="bc-fld">
                  <label htmlFor="pof-no">PO Number</label>
                  <input id="pof-no" className="bc-input bc-mono" value={poNo} disabled readOnly />
                  {!editing && <div className="bc-help">Next in the PO/YYYY/MM series</div>}
                </div>
                <div className="bc-fld">
                  <label htmlFor="pof-date">PO Date</label>
                  <input id="pof-date" className="bc-input bc-mono" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </div>
                <div className={`bc-fld${bad(deliveryDate < date)}`}>
                  <label htmlFor="pof-delivery">Delivery Date</label>
                  <input id="pof-delivery" className="bc-input bc-mono" type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} />
                  {showErrors && deliveryDate < date && <div className="bc-field-msg blocking">Delivery date is before the PO date</div>}
                </div>
                <div className="bc-fld">
                  <label htmlFor="pof-terms">Payment Terms</label>
                  <div className="bc-native-sel">
                    <select id="pof-terms" className="bc-input" value={terms} onChange={(e) => setTerms(e.target.value)}>
                      {TERMS.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                    {Ico.chev}
                  </div>
                </div>
                <div className="bc-fld">
                  <label htmlFor="pof-cur">Currency</label>
                  <input id="pof-cur" className="bc-input" value="IDR" disabled readOnly />
                </div>
                {isUpload ? (
                  <div className="bc-fld">
                    <label htmlFor="pof-pdfno">Number on the PDF</label>
                    <input id="pof-pdfno" className="bc-input bc-mono" type="text" placeholder="As printed on the PO" value={uploadedNo} onChange={(e) => setUploadedNo(e.target.value)} />
                    <div className="bc-help">Kept as a reference</div>
                  </div>
                ) : (
                  <div className="bc-fld">
                    <label>Source</label>
                    <input className="bc-input" value={fromReq ? `From ${fromReq.no}` : "Klay PO template"} disabled readOnly />
                  </div>
                )}
                <div className="bc-fld pof-span3">
                  <label htmlFor="pof-memo">Memo <span className="bc-opt">internal, not printed</span></label>
                  <input id="pof-memo" className="bc-input" type="text" placeholder="What this is for — e.g. Laptops for the new sales team" value={memo} onChange={(e) => setMemo(e.target.value)} />
                </div>
              </div>
            </section>

            {/* Vendor & Delivery */}
            <section className="bc-card">
              <h3 className="bc-card-title">Vendor &amp; Delivery</h3>
              <div className="pof-grid2">
                <div className={`bc-fld${bad(!vendor)}`}>
                  <label htmlFor="pof-vendor">Vendor</label>
                  <div className="bc-native-sel">
                    <select id="pof-vendor" className="bc-input" value={vendor} disabled={vendorLocked} title={vendorLocked ? "Locked — bills are already linked to this PO" : undefined} onChange={(e) => pickVendor(e.target.value)}>
                      <option value="">Select vendor</option>
                      {activeVendors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                    {Ico.chev}
                  </div>
                  {showErrors && !vendor && <div className="bc-field-msg blocking">Pick a vendor</div>}
                  {v && (
                    <div className="bc-help">
                      {v.code}<span className="bc-dot" />{v.pkp === "PKP" ? "PKP" : "Non-PKP"}{v.tax_id ? <><span className="bc-dot" />NPWP {v.tax_id}</> : null}
                      {String(v.pph || "").startsWith("pph23") ? <><span className="bc-dot" />PPh 23 is withheld on the bill, not on the PO</> : null}
                    </div>
                  )}
                  {v?.approval === "pending_approval" && <div className="bc-help warn">This vendor isn't approved yet.</div>}
                  {vendorLocked && <div className="bc-help">Locked — bills are already linked to this PO.</div>}
                </div>
                <div className="bc-fld">
                  <label htmlFor="pof-ship">Deliver To</label>
                  <div className="bc-native-sel">
                    <select id="pof-ship" className="bc-input" value={shipTo} onChange={(e) => setShipTo(e.target.value)}>
                      <option value="company">{COMPANY.legalName} — {COMPANY.address}</option>
                      <option value="other">Another address…</option>
                    </select>
                    {Ico.chev}
                  </div>
                  {shipTo === "other" && (
                    <input className="bc-input" type="text" placeholder="Gudang, site or branch address" value={shipToOther} onChange={(e) => setShipToOther(e.target.value)} aria-label="Delivery address" />
                  )}
                </div>
              </div>
            </section>

            {/* Line Items */}
            <section className="bc-card">
              <h3 className="bc-card-title">Line Items</h3>
              <div className="bc-table-box">
                <div className="bc-table-scroll">
                  <table className="bc-lines pof-lines">
                    <colgroup>
                      <col style={{ width: 180 }} /><col style={{ width: 64 }} /><col style={{ width: 72 }} /><col style={{ width: 128 }} />
                      <col style={{ width: 64 }} /><col style={{ width: 140 }} /><col style={{ width: 124 }} /><col style={{ width: 224 }} /><col style={{ width: 36 }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th>Description</th>
                        <th className="r">Qty</th>
                        <th>Unit</th>
                        <th className="r">Unit Price (IDR)</th>
                        <th className="r">Disc %</th>
                        <th>Tax</th>
                        <th className="r">Subtotal (IDR)</th>
                        <th>Account / Item</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l, i) => (
                        <tr key={l.id}>
                          <td className={bad(!l.desc).trim()}>
                            <input className="bc-input" type="text" placeholder="What's being bought" value={l.desc} onChange={(e) => patchLine(l.id, { desc: e.target.value })} aria-label={`Line ${i + 1} description`} />
                          </td>
                          <td className={bad(!(Number(l.qty) > 0)).trim()}>
                            <input className="bc-input bc-num" type="text" inputMode="decimal" value={l.qty} onChange={(e) => patchLine(l.id, { qty: e.target.value.replace(/[^\d.]/g, "") })} aria-label={`Line ${i + 1} quantity`} />
                          </td>
                          <td>
                            <input className="bc-input" type="text" placeholder="pcs" value={l.unit} onChange={(e) => patchLine(l.id, { unit: e.target.value })} aria-label={`Line ${i + 1} unit`} />
                          </td>
                          <td className={bad(!(l.price > 0)).trim()}>
                            <input className="bc-input bc-num" type="text" inputMode="numeric" placeholder="000" value={l.price ? Number(l.price).toLocaleString("id-ID") : ""} onChange={(e) => patchLine(l.id, { price: digits(e.target.value) })} aria-label={`Line ${i + 1} unit price`} />
                          </td>
                          <td>
                            <input className="bc-input bc-num" type="text" inputMode="decimal" placeholder="0" value={l.discount || ""} onChange={(e) => patchLine(l.id, { discount: Math.min(100, Number(e.target.value.replace(/[^\d.]/g, "")) || 0) })} aria-label={`Line ${i + 1} discount percent`} />
                          </td>
                          <td>
                            <div className="bc-native-sel">
                              <select className="bc-input pof-tax-sel" value={l.taxKey} onChange={(e) => patchLine(l.id, { taxKey: e.target.value })} title={PO_TAX_CHOICES.find((t) => t.key === l.taxKey)?.label} aria-label={`Line ${i + 1} tax`}>
                                {PO_TAX_CHOICES.map((t) => <option key={t.key} value={t.key}>{t.key === "ppn12dnl" ? "PPN 12% × 11/12" : t.label}</option>)}
                              </select>
                              {Ico.chev}
                            </div>
                          </td>
                          <td className="r"><span className="bc-cell-amt">{fmt2(lineNet(l))}</span></td>
                          <td className={bad(l.kind === "account" ? !l.account : l.kind === "asset" ? !(l.assetId || l.assetCategory) : !l.itemId).trim()}>
                            <div className="pof-kind-row">
                              {/* What it books to: an account, or a catalogue item */}
                              <div className="pof-kind" role="group" aria-label={`Line ${i + 1} books to`}>
                                <button type="button" className={l.kind === "account" ? "on" : ""} onClick={() => patchLine(l.id, { kind: "account", itemId: "", assetId: undefined, assetCategory: undefined })}>Account</button>
                                <button type="button" className={l.kind === "item" ? "on" : ""} onClick={() => patchLine(l.id, { kind: "item", account: "", assetId: undefined, assetCategory: undefined })}>Item</button>
                                <button type="button" className={l.kind === "asset" ? "on" : ""} onClick={() => patchLine(l.id, { kind: "asset", itemId: "", account: "" })}>Asset</button>
                              </div>
                              {/* Goods or Service (12 Dec 2026). An item line takes it from the item. */}
                              {l.kind === "account" ? (
                                <div className="pof-kind" role="group" aria-label={`Line ${i + 1} type`}>
                                  <button type="button" className={l.lineType === "goods" ? "on" : ""} onClick={() => patchLine(l.id, { lineType: "goods" })}>Goods</button>
                                  <button type="button" className={l.lineType !== "goods" ? "on" : ""} onClick={() => patchLine(l.id, { lineType: "service" })}>Service</button>
                                </div>
                              ) : l.kind === "asset" ? (
                                <span className="pod-type-tag goods" title="An asset is goods">{LINE_TYPE_LABEL.goods}</span>
                              ) : l.itemId ? (
                                <span className={`pod-type-tag ${l.lineType}`} title="From the item's type">{LINE_TYPE_LABEL[l.lineType]}</span>
                              ) : null}
                            </div>
                            {l.kind === "account" ? (
                              <div className="pof-book">
                                <AccountCombobox value={l.account} onChange={(code) => patchLine(l.id, { account: code || "" })} accounts={ACCOUNTS} placeholder="Expense or asset account…" invalid={showErrors && !l.account} />
                              </div>
                            ) : l.kind === "asset" ? (
                              <div className="bc-native-sel pof-book">
                                <select className="bc-input" value={l.assetId ? `asset:${l.assetId}` : l.assetCategory ? `new:${l.assetCategory}` : ""} onChange={(e) => pickAsset(l.id, e.target.value)} aria-label={`Line ${i + 1} asset`}>
                                  <option value="">Choose an asset…</option>
                                  <optgroup label="New asset">
                                    {ASSET_LINE_CATEGORIES.map((c) => <option key={c.key} value={`new:${c.key}`}>New asset · {c.label} ({c.typeLabel})</option>)}
                                  </optgroup>
                                  <optgroup label="Add to an existing asset">
                                    {assetOptions.map((a) => <option key={a.id} value={`asset:${a.id}`}>{a.asset_tag} · {a.name}</option>)}
                                  </optgroup>
                                </select>
                                {Ico.chev}
                              </div>
                            ) : (
                              <div className="bc-native-sel pof-book">
                                <select className="bc-input" value={l.itemId} onChange={(e) => pickItem(l.id, e.target.value)} aria-label={`Line ${i + 1} item`}>
                                  <option value="">Choose an item…</option>
                                  {activeItems.map((it) => <option key={it.id} value={it.id}>{it.sku} · {it.name}</option>)}
                                </select>
                                {Ico.chev}
                              </div>
                            )}
                          </td>
                          <td>
                            <button type="button" className="bc-row-del" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.id !== l.id))} aria-label={`Remove line ${i + 1}`}>{Ico.x}</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button type="button" className="bc-add-item" onClick={() => setLines((ls) => [...ls, blankLine()])}>{Ico.plus}Add item</button>
                <div className="bc-totals">
                  <div className="bc-trow"><span>Subtotal (Tax Base / DPP)</span><span className="bc-amt">{fmt2(totals.dpp)}</span></div>
                  {totals.hasOtherBase && <div className="bc-trow"><span>DPP nilai lain (11/12) · PPN base, not added</span><span className="bc-amt">{fmt2(totals.otherBase)}</span></div>}
                  <div className="bc-trow"><span>PPN</span><span className={`bc-amt${totals.ppn ? " pos" : ""}`}>{totals.ppn ? `+ (${fmt2(totals.ppn)})` : "-"}</span></div>
                </div>
                <div className="bc-net"><span>TOTAL (IDR)</span><span className="bc-amt">{fmt2(totals.total)}</span></div>
              </div>
              <div className="bc-help">A line books to an account, takes its price, unit and type from an Item, or buys an Asset (a new one, drafted in the Asset Register when the bill is submitted, or more cost on an existing one). Goods are billed by qty and unit price; a service is billed by amount. PPh 23 is withheld on the bill, not here.</div>
            </section>

            {/* Approval preview */}
            <section className="bc-card">
              <h3 className="bc-card-title">Approval</h3>
              <div className="pof-approval">
                {req.fromRequest
                  ? <><strong>No approval needed</strong> — it comes from an approved request and stays within it, so it's approved when you submit.</>
                  : req.count === 0
                  ? <><strong>No approval needed</strong> — no approval workflow is set up for POs, so it's approved when you submit.</>
                  : <><strong>Needs {req.count} approval{req.count === 1 ? "" : "s"}</strong>{req.count > 1 ? (req.order === "in" ? ", one after another" : ", in any order") : ""} — set in <Link to="/approval/purchase_order">Approval Workflow</Link>. Whoever raised the PO never approves it.</>}
                {req.reasons.length > 0 && (
                  <ul>
                    {req.reasons.map((r) => <li key={r.key}>{r.text}</li>)}
                  </ul>
                )}
              </div>
            </section>

            {/* Attachment */}
            <section className="bc-card">
              <h3 className="bc-card-title">Attachment</h3>
              {attachments.length > 0 && (
                <div className="bc-att-group">
                  <div className="bc-att-lbl">Vendor quote</div>
                  {attachments.map((a, i) => (
                    <div key={`${a.name}-${i}`} className="bc-att-file">
                      <span className="bc-att-ico">{Ico.file}</span>
                      <button type="button" className="bc-att-name" onClick={() => { setPreviewOpen(true); setPreviewTab(`a${i}`); }}>{a.name}</button>
                      <span className="bc-att-size"><span className="bc-dot" />{Math.max(1, Math.round((a.size || 0) / 1024))} KB</span>
                      <button type="button" className="bc-att-del" onClick={() => setAttachments((xs) => xs.filter((_, j) => j !== i))} aria-label={`Remove ${a.name}`}>{Ico.x}</button>
                    </div>
                  ))}
                </div>
              )}
              <div className="bc-att-chips">
                <label className="bc-att-chip pof-att-chip">
                  {Ico.attach}Vendor quote (penawaran)
                  <input type="file" multiple hidden onChange={(e) => {
                    const files = Array.from(e.target.files || []).map((f) => ({ name: f.name, size: f.size, url: URL.createObjectURL(f) }));
                    setAttachments((xs) => [...xs, ...files]);
                    e.target.value = "";
                  }} />
                </label>
              </div>
              <div className="bc-help">The approver sees it next to the PO.</div>
            </section>

            {/* Note to vendor */}
            <section className="bc-card">
              <h3 className="bc-card-title">Note to Vendor</h3>
              <textarea aria-label="Note to vendor" className="bc-input bc-textarea" maxLength={1000} placeholder="e.g. Kirim ke gudang Cikarang. Mohon sertakan surat jalan." value={noteToVendor} onChange={(e) => setNoteToVendor(e.target.value)} />
              <div className="bc-counter">{noteToVendor.length}/1000 · printed on the PO</div>
            </section>
          </div>
        </div>

        {/* Document Preview — the PO as it prints, live */}
        {previewOpen && (
          <>
            <div className="bc-splitter" aria-hidden><span /></div>
            <aside className="bc-preview">
              <div className="bc-preview-head">
                <div className="bc-preview-title">Document Preview</div>
                <div className="bc-preview-tools">
                  {activeTab.k === "po" && !isUpload && (
                    <span className="pod-lang" role="radiogroup" aria-label="PDF language">
                      {PDF_LANGS.map((l) => (
                        <button key={l.key} type="button" role="radio" aria-checked={lang === l.key} className={lang === l.key ? "on" : ""} onClick={() => setLang(l.key)}>{l.label}</button>
                      ))}
                    </span>
                  )}
                  <button type="button" className="bc-icon-btn" onClick={() => setPreviewOpen(false)} aria-label="Close preview">{Ico.x}</button>
                </div>
              </div>
              <div className="bc-preview-tabs" role="tablist">
                {previewTabs.map((t) => (
                  <button type="button" role="tab" key={t.k} aria-selected={t === activeTab} className={`bc-preview-tab${t === activeTab ? " on" : ""}`} onClick={() => setPreviewTab(t.k)}>{t.label}</button>
                ))}
              </div>
              <div className="bc-preview-body">
                {activeTab.k === "po" && isUpload ? (
                  <UploadedFileView file={uploadedFile} emptyText="Upload the PO to see it here. Klay reads it and fills in the form." />
                ) : activeTab.k === "po" ? (
                  <>
                    <div className="pod-preview-hint">
                      {isOpenEdit ? "Already approved — send the vendor the updated copy after saving." : "The vendor gets this PO once it's approved — until then it prints as a draft."}
                    </div>
                    <div className="bc-doc bc-doc-po"><PurchaseOrderDocument po={previewPo} vendor={v} status={previewStatus} lang={lang} /></div>
                  </>
                ) : (
                  <div className="bc-doc-empty">
                    {Ico.file}
                    <div className="bc-doc-empty-name">{activeTab.label}</div>
                    {activeTab.attach?.url
                      ? <a className="pof-open-file" href={activeTab.attach.url} target="_blank" rel="noreferrer">Open the file</a>
                      : <div className="bc-muted">Vendor quote · the file's pages show here in the product.</div>}
                  </div>
                )}
              </div>
            </aside>
          </>
        )}
      </div>

      {/* ── Footer ─────────────────────────────────────────────────── */}
      <div className="bc-footer">
        <div className="bc-footer-note">{footNote}</div>
        <div className="bc-footer-btns">
          <button type="button" className="bc-btn outline danger" onClick={leave}>{Ico.x}Cancel</button>
          {isOpenEdit ? (
            <button type="button" className="bc-btn primary" disabled={!canSubmit} title={blocks[0] || ""} onClick={() => save("open")}>
              {reapproval.length ? <>{Ico.send}Save &amp; Send for Approval</> : <>{Ico.check}Save Changes</>}
            </button>
          ) : (
            <>
              <button type="button" className="bc-btn outline" disabled={!canSaveDraft} title={canSaveDraft ? "Save without sending for approval" : "Pick a vendor first"} onClick={() => save("draft")}>{Ico.draft}Save as a Draft</button>
              <button type="button" className="bc-btn primary" onClick={() => save("submit")} title={blocks[0] || ""}>
                {Ico.send}{req.count === 0 ? "Submit, Approved on Submit" : "Submit for Approval"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
