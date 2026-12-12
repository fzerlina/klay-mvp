import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useBills } from "../state/BillsContext";
import { useVendors } from "../state/VendorsContext";
import { useItems } from "../state/ItemsContext";
import { useAssets } from "../state/AssetsContext";
import { lineLinkLabel } from "../lib/lineLinks";
import { useCurrentUser } from "../state/CurrentUserContext";
import { COA_BY_CODE } from "../data/seed/coa";
import { COMPANY } from "../data/seed/company";
import PurchaseOrderDocument from "../components/PurchaseOrderDocument";
import UploadedFileView from "../components/UploadedFileView";
import { billMatchState, poLineBilling } from "../lib/poMatching";
import { formatDateEn } from "../lib/format";
import { TODAY } from "../lib/clock";
import {
  PO_PROGRESS_LABEL, PO_TAX_BY_KEY, approvalContext, LINE_TYPE_LABEL, canSignPo, closedByLine, closedReason, lineTypeOf, poApproversLeft,
  effectiveStatus, isoLocal, lineNet, poBilling, poProgress, poTotals,
} from "../lib/purchaseOrders";
import { useRequests } from "../state/RequestsContext";
import { fromRequestCheck } from "../lib/requests";
import "./modules.css";
import "./bill-detail.css";
import "./bill-detail-prod.css";
import "./purchase-orders.css";

// One purchase order (prototype, 8 Dec 2026). 9 Dec 2026: same pattern and
// layout as Bill Detail (production AP design) — header with back link, PO
// number, vendor • total, tabs + stepper; section cards on the left, the
// printable PO as the Document Preview on the right; actions in the bar.
// Actions depend on the record status and who is looking:
//   draft    → Edit · Submit · Cancel           (purchasing.transact)
//   pending  → Approve · Reject                 (purchasing.approve, not the person who raised it)
//   open     → Edit · Record a bill · Close short · Cancel (cancel only if nothing is billed)
//   closed   → Reopen (a short close only — a fully billed PO has nothing to reopen for)
// 12 Dec 2026 (SME): one progress status — Not billed → Partially billed →
// Fully billed, or Closed short — and what a short close took off each line.

const fmt2 = (n) => Number(n || 0).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (d) => (d ? formatDateEn(d) : "-");
const PROGRESS_PILL = { draft: "draft", pending: "review", none: "approved", partial: "approved", full: "posted", short: "draft", cancelled: "hold" };
const fmtQty = (n) => Number(n || 0).toLocaleString("id-ID", { maximumFractionDigits: 2 });
// A Billing-table cell (12 Dec 2026, DualEntry benchmark): lines counted in qty
// read qty first ("150 pcs") with the IDR amount under it; others read IDR.
const withMinus = (n, f) => (n < 0 ? `−${f(-n)}` : f(n));
// Goods read in qty; services in IDR.
const unitOf = (r) => (r.line.unit ? ` ${r.line.unit}` : "");
function QtyAmt({ r, qty, amt }) {
  if (r.mode !== "item") return withMinus(amt, fmt2);
  return <>{withMinus(qty, fmtQty)}{unitOf(r)}<div className="sub">IDR {withMinus(amt, fmt2)}</div></>;
}
// "Kursi kantor: 8 of 10 pcs billed, 2 closed" — a line closed short.
const closedLineText = (r) => (r.mode === "item"
  ? `${r.line.desc}: ${fmtQty(r.billedQty + r.awaitingQty)} of ${fmtQty(r.orderedQty)}${unitOf(r)} billed, ${fmtQty(r.closedQty)} closed`
  : `${r.line.desc}: IDR ${fmt2(r.billed + r.awaiting)} of ${fmt2(r.ordered)} billed, IDR ${fmt2(r.closed)} closed`);
// What closing a still-open line would take off: "close 50 pcs (IDR 4.250.000,00)".
const closeChoiceText = (r) => (r.mode === "item"
  ? `${fmtQty(r.billedQty + r.awaitingQty)} of ${fmtQty(r.orderedQty)}${unitOf(r)} billed · close ${fmtQty(r.leftQty)}${unitOf(r)} (IDR ${fmt2(r.left)})`
  : `IDR ${fmt2(r.billed + r.awaiting)} of ${fmt2(r.ordered)} billed · close IDR ${fmt2(r.left)}`);

const Ico = {
  back: <svg viewBox="0 0 16 16" aria-hidden><path d="M13 8H3M7 4L3 8l4 4"/></svg>,
  edit: <svg viewBox="0 0 16 16" aria-hidden><path d="M11 2.5l2.5 2.5L6 12.5H3.5V10z"/></svg>,
  check: <svg viewBox="0 0 16 16" aria-hidden><path d="M3 8.5l3 3 7-7"/></svg>,
  x: <svg viewBox="0 0 16 16" aria-hidden><path d="M4 4l8 8M12 4l-8 8"/></svg>,
  send: <svg viewBox="0 0 16 16" aria-hidden><path d="M14 2L7 9M14 2l-4.5 12L7 9 2 6.5z"/></svg>,
  bill: <svg viewBox="0 0 16 16" aria-hidden><path d="M4 2h8v12l-2-1.2L8 14l-2-1.2L4 14z"/><path d="M6 5.5h4M6 8h4"/></svg>,
  lock: <svg viewBox="0 0 16 16" aria-hidden><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2"/></svg>,
  reopen: <svg viewBox="0 0 16 16" aria-hidden><path d="M3 8a5 5 0 109-3M12 2v3H9"/></svg>,
  file: <svg viewBox="0 0 16 16" aria-hidden><path d="M9.5 2H4.5A1.5 1.5 0 003 3.5v9A1.5 1.5 0 004.5 14h7a1.5 1.5 0 001.5-1.5V5.5z"/><path d="M9.5 2v3.5H13"/></svg>,
  warn: <svg viewBox="0 0 16 16" aria-hidden><path d="M8 2.5l6 10.5H2z"/><path d="M8 6.8v2.8M8 11.4v.1"/></svg>,
};
const ACTION_ICON = { cancel: Ico.x, reject: Ico.x, edit: Ico.edit, submit: Ico.send, approve: Ico.check, close: Ico.lock, bill: Ico.bill, reopen: Ico.reopen };

// A reason is always required. With `choices`, it's also a pick list — Close
// short ticks the lines to close (12 Dec 2026: per line, not the whole PO).
function ReasonDialog({ dlg, onClose }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState(() => new Set(dlg?.initial || []));
  if (!dlg) return null;
  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const needsPick = !!dlg.choices;
  return (
    <div className="pod-dialog-back" onClick={onClose}>
      <div className="pod-dialog" role="dialog" aria-modal="true" aria-labelledby="pod-dlg-title" onClick={(e) => e.stopPropagation()}>
        <h3 id="pod-dlg-title">{dlg.title}</h3>
        <p>{dlg.body}</p>
        {dlg.list?.length > 0 && <ul className="pod-dialog-list">{dlg.list.map((t) => <li key={t}>{t}</li>)}</ul>}
        {needsPick && (
          <div className="pod-dialog-picks" role="group" aria-label="Lines to close">
            {dlg.choices.map((c) => (
              <label key={c.id} className={`pod-pick${picked.has(c.id) ? " on" : ""}`}>
                <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
                <span><span className="pod-pick-t">{c.label}</span><span className="pod-pick-s">{c.sub}</span></span>
              </label>
            ))}
          </div>
        )}
        <textarea rows={3} autoFocus placeholder={dlg.placeholder} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="pod-dialog-actions">
          <button type="button" className="bdx-btn outline sm" onClick={onClose}>Back</button>
          <button type="button" className={`bdx-btn sm ${dlg.danger ? "outline danger" : "primary"}`} disabled={!text.trim() || (needsPick && picked.size === 0)} onClick={() => { dlg.onConfirm(text.trim(), [...picked]); onClose(); }}>
            {needsPick && picked.size > 1 ? `${dlg.confirm} (${picked.size} lines)` : dlg.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}

// Draft → Waiting Approval → Open → Closed, in Bill Detail's stepper markup.
function PoStepper({ status }) {
  const steps = ["Draft", "Waiting Approval", "Open", status === "cancelled" ? "Cancelled" : "Closed"];
  const activeIdx = { draft: 0, pending: 1, open: 2, closed: 4, cancelled: 3 }[status] ?? 0;
  return (
    <div className="bd-stepper-wrap">
      <ol className="bd-stepper">
        {steps.map((label, i) => {
          const state = i < activeIdx ? "done" : i === activeIdx ? "active" : "pending";
          return (
            <li key={label} className={`bd-step bd-step-${state}${status === "cancelled" && i === 3 ? " pod-step-cancel" : ""}`}>
              <div className="bd-step-dot">
                {state === "done"
                  ? <svg viewBox="0 0 12 12" aria-hidden><polyline points="2 6 5 9 10 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  : <span className="bd-step-num">{i + 1}</span>}
              </div>
              <div className="bd-step-lbl">{label}</div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Kv({ label, value, mono, field }) {
  return (
    <div className="bdx-kv" data-fx={field}>
      <div className="bdx-kv-lbl">{label}</div>
      <div className={`bdx-kv-val${mono ? " mono" : ""}`}>{value}</div>
    </div>
  );
}

export default function PurchaseOrderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { state: navState } = useLocation();
  const { pos, poById, submitPo, approvePo, rejectPo, closeLines, reopenLines, cancelPo, matchTolerance } = usePurchaseOrders();
  const { bills } = useBills();
  const { vendorById } = useVendors();
  const { itemById } = useItems();
  const { assetById } = useAssets();
  const { user, hasCapability } = useCurrentUser();
  const { requestById } = useRequests();
  const [tab, setTab] = useState("detail");
  const [lang, setLang] = useState("id");
  const [dlg, setDlg] = useState(null);
  const [toast, setToast] = useState(navState?.toast || "");
  const [previewOpen, setPreviewOpen] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [docTab, setDocTab] = useState("po");
  const [attnOpen, setAttnOpen] = useState(true);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(""), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const po = poById(id);
  const billing = useMemo(() => (po ? poBilling(po, bills) : null), [po, bills]);
  // Per PO line: ordered, billed, held by bills waiting for approval, left (PO–Invoice Matching).
  const lineBilling = useMemo(() => (po ? poLineBilling(po, bills) : null), [po, bills]);
  const goBack = () => navigate("/purchase-orders");
  if (!po) {
    return (
      <div className="bd-page bdx">
        <div className="bdx-head" style={{ paddingBottom: 16 }}>
          <button type="button" className="bdx-back" onClick={goBack}>{Ico.back}Back to purchase orders</button>
        </div>
        <div className="bdx-form"><div className="bdx-card">That purchase order doesn't exist.</div></div>
      </div>
    );
  }

  const vendor = vendorById(po.vendor);
  // Raised from a purchase request (12 Dec 2026 draft).
  const fromReq = po.requestId ? requestById(po.requestId) : null;
  const status = effectiveStatus(po, billing);
  const progress = poProgress(po, billing);
  // Open: what a short close would take off each line. Closed short: what it did.
  const closedRows = closedByLine(lineBilling);
  const totals = poTotals(po);
  const signed = (po.approvals || []).filter((a) => a.round === po.round);
  const canTransact = hasCapability("purchasing.transact");
  const mySign = canSignPo(po, user, hasCapability);
  const left = poApproversLeft(po);
  const isCreator = po.createdBy === user.name;
  const by = user.name;
  const say = (m) => setToast(m);
  const committed = ["open", "closed"].includes(status);
  // Same rule as the PO list: past delivery and approved + awaiting bills
  // don't cover the PO yet.
  const lateDays = status === "open" && po.deliveryDate && po.deliveryDate < isoLocal(TODAY) && billing.billed + billing.awaiting + billing.closed < billing.ordered
    ? Math.round((TODAY - new Date(`${po.deliveryDate}T00:00:00`)) / 86400000) : 0;
  // Lines with something left to bill — what Close short can close.
  const openRows = (lineBilling?.rows || []).filter((r) => r.left > 0 && !r.line.closed);
  const openCloseDialog = (onlyLineId) => setDlg({
    title: onlyLineId ? "Close this line short?" : `Close ${po.poNo} short?`,
    body: "Tick the lines that won't come. What's billed stays; the rest of a ticked line is closed and no more bills can be linked to it. The ordered qty stays on the PO, and you can reopen a line.",
    choices: openRows.map((r) => ({ id: r.line.id, label: r.line.desc, sub: closeChoiceText(r) })),
    initial: onlyLineId ? [onlyLineId] : openRows.map((r) => r.line.id),
    placeholder: "e.g. 2 arrived damaged, vendor won't replace them",
    confirm: "Close short",
    onConfirm: (reason, ids) => {
      const closes = openRows.filter((r) => ids.includes(r.line.id)).map((r) => ({ lineId: r.line.id, qty: Math.max(0, r.mode === "item" ? r.leftQty : 0), amount: Math.max(0, r.left) }));
      closeLines(po.id, closes, by, reason);
      say(closes.length === 1 ? "Line closed short" : `${closes.length} lines closed short`);
    },
  });

  // ── Actions ──────────────────────────────────────────────────────────────
  const actions = [];
  if (status === "draft" && canTransact) {
    actions.push({ k: "cancel", label: "Cancel PO", kind: "danger", run: () => setDlg({ title: `Cancel ${po.poNo}?`, body: "Nothing has been billed against it. It stays on record as Cancelled.", placeholder: "Why it's no longer needed", confirm: "Cancel PO", danger: true, onConfirm: (r) => { cancelPo(po.id, by, r); say("Cancelled"); } }) });
    actions.push({ k: "edit", label: "Edit", kind: "ghost", run: () => navigate(`/purchase-orders/${po.id}/edit`) });
    actions.push({ k: "submit", label: "Submit for Approval", kind: "primary", run: () => { submitPo(po.id, by, { ...approvalContext(po, pos, vendor), fromRequest: fromReq ? fromRequestCheck(fromReq, po, pos, poTotals(po).dpp) : null }); say("Submitted"); } });
  }
  if (status === "pending" && mySign) {
    actions.push({ k: "reject", label: "Reject", kind: "danger", run: () => setDlg({ title: `Reject ${po.poNo}?`, body: `It goes back to ${po.createdBy} as a draft with your note. They can change it and submit again.`, placeholder: "What needs to change — e.g. get a second quote", confirm: "Reject", danger: true, onConfirm: (r) => { rejectPo(po.id, by, r); say("Rejected — back to draft"); } }) });
    actions.push({ k: "approve", label: signed.length + 1 >= po.required ? "Approve" : `Approve (${signed.length + 1} of ${po.required})`, kind: "primary", run: () => { approvePo(po.id, by); say("Approved"); } });
  }
  if (status === "open") {
    if (canTransact && billing.billed === 0 && billing.awaiting === 0) {
      actions.push({ k: "cancel", label: "Cancel PO", kind: "danger", run: () => setDlg({ title: `Cancel ${po.poNo}?`, body: "Nothing has been billed against it, so it can be cancelled. Tell the vendor the order is off.", placeholder: "Why it's cancelled", confirm: "Cancel PO", danger: true, onConfirm: (r) => { cancelPo(po.id, by, r); say("Cancelled"); } }) });
    }
    // Short delivery (SME, 11–12 Dec 2026): purchasing closes what won't come,
    // per line, with a reason. The ordered qty stays on the PO; what was closed
    // is saved on the line. Bills waiting for approval keep their share.
    if (canTransact && openRows.length && (billing.billed + billing.awaiting > 0 || openRows.length > 1)) {
      actions.push({ k: "close", label: "Close short", kind: "ghost", run: () => openCloseDialog() });
    }
    if (canTransact) actions.push({ k: "edit", label: "Edit", kind: "ghost", run: () => navigate(`/purchase-orders/${po.id}/edit`) });
    if (hasCapability("ap.transact")) actions.push({ k: "bill", label: "Record a Bill", kind: "primary", run: () => navigate(`/bills/new?po=${encodeURIComponent(po.poNo)}`) });
  }
  // A PO closed short reopens all its closed lines at once; one line reopens
  // from its row in the Billing table.
  if (status === "closed" && (po.status === "closed" || closedRows.length) && canTransact) {
    actions.push({ k: "reopen", label: "Reopen", kind: "ghost", run: () => { reopenLines(po.id, by); say("Reopened"); } });
  }
  const ordered = [...actions.filter((a) => a.kind === "danger"), ...actions.filter((a) => a.kind === "ghost"), ...actions.filter((a) => a.kind === "primary")];
  const download = () => say(`Downloaded ${po.poNo.replace(/\//g, "-")}.pdf`);

  const accountLabel = (l) => {
    if (l.itemId) { const it = itemById?.(l.itemId); return it ? `${it.sku} • item` : "Item"; }
    if (l.assetId || l.assetCategory) return lineLinkLabel(l, { assetById });
    const a = COA_BY_CODE[l.account];
    return a ? `${a.code} • ${a.name}` : l.account || "-";
  };

  // ── What's going on, as "Needs Your Attention" items ─────────────────────
  const attn = [];
  if (status === "pending") {
    const approvedBy = signed.length ? ` (${signed.map((s) => s.by).join(", ")})` : "";
    if (mySign) attn.push({ k: "mine", sev: "review", label: "Waiting on your approval", msg: `${signed.length} of ${po.required} approved${approvedBy}. Check the lines and the vendor's quote before approving.`, target: "items" });
    else if (isCreator) attn.push({ k: "creator", sev: "advisory", label: "Waiting approval", msg: `You raised this PO, so someone else approves it. ${signed.length} of ${po.required} approved so far.`, target: "approval" });
    else if (po.previous && po.editedBy === user.name) attn.push({ k: "editor", sev: "advisory", label: "Waiting approval", msg: `You edited this PO, so someone else approves the change. ${signed.length} of ${po.required} approved so far.`, target: "approval" });
    else {
      const next = left.length
        ? (po.approvalOrder === "in" ? `Next: ${left[0]}${left.length > 1 ? `, then ${left.slice(1).join(", ")}` : ""}.` : `Waiting on ${left.join(", ")}.`)
        : hasCapability("purchasing.approve") ? "You've already approved this round." : "Your role can't approve POs.";
      attn.push({ k: "wait", sev: "advisory", label: "Waiting approval", msg: `${signed.length} of ${po.required} approved. ${next}`, target: "approval" });
    }
    if (po.previous) {
      attn.push({ k: "edited", sev: "review", label: "Edited after approval", msg: `Was IDR ${fmt2(po.previous.total)}${po.previous.vendor !== po.vendor ? `, vendor ${vendorById(po.previous.vendor)?.name || po.previous.vendor}` : ""}. Approving accepts the change.`, target: "items" });
    }
  }
  if (status === "draft" && po.rejection) {
    attn.push({ k: "rejected", sev: "blocking", label: `Rejected by ${po.rejection.by}`, msg: `${fmtDate(po.rejection.at)} — “${po.rejection.note}”. Change it and submit again.`, target: "items" });
  }
  // Short delivery (SME, 11 Dec 2026): the bill for what arrived is fine; the
  // approval is closing the PO short — by purchasing, with a reason.
  const closeAct = actions.find((a) => a.k === "close");
  if (lateDays > 0 && billing.billed > 0) {
    const left = billing.ordered - billing.billed - billing.awaiting - billing.closed;
    attn.push({
      k: "late", sev: "review", label: "Delivery overdue — close short?",
      msg: `Due ${fmtDate(po.deliveryDate)}, ${lateDays} day${lateDays === 1 ? "" : "s"} ago. ${billing.pct}% billed, IDR ${fmt2(left)} not billed yet. If the rest or replacements are still coming, leave it open. If they won't come, close it short with a reason.`,
      target: "billing",
      act: closeAct ? { label: "Close short", run: closeAct.run } : null,
    });
  } else if (lateDays > 0) {
    attn.push({ k: "late", sev: "review", label: "Delivery overdue", msg: `Due ${fmtDate(po.deliveryDate)}, ${lateDays} day${lateDays === 1 ? "" : "s"} ago, and nothing billed yet. Check with the vendor.`, target: "info" });
  }
  if (billing.state === "over") {
    attn.push({ k: "over", sev: "blocking", label: "Over-billed", msg: `Approved bills exceed the PO by IDR ${fmt2(billing.billed - billing.ordered)}.`, target: "billing" });
  }
  const attnTitle = attn.some((a) => a.sev !== "advisory") ? "Needs Your Attention" : "Status";

  // Lines closed short, each with its own reason (12 Dec 2026). A PO closed
  // before per-line close keeps its one PO-level reason.
  const closedText = closedRows.map((r) => `${closedLineText(r)} — “${r.line.closed.reason}”`).join("; ");
  const statusNote = status === "closed"
    ? (closedReason(po, billing) === "Fully billed"
      ? "Fully billed. Every line has been billed, so the PO closed itself."
      : closedRows.length ? `Closed short — ${closedText}` : `Closed short — IDR ${fmt2(billing.remaining)} not billed. “${po.closeReason}”`)
    : status === "cancelled" ? `Cancelled — “${po.cancelReason}”`
    : closedRows.length ? `${closedRows.length} line${closedRows.length === 1 ? "" : "s"} closed short — ${closedText}. The rest of the PO is still open.`
    : null;

  const locate = (target) => {
    const el = document.querySelector(`.bdx-form [data-fx="${target}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("bdx-flash"); void el.offsetWidth; el.classList.add("bdx-flash");
  };

  const attachments = po.attachments || [];
  const isUploaded = po.source === "upload";
  const docTabs = [{ k: "po", label: isUploaded ? (po.uploadedFile?.name || "Uploaded PO") : `${po.poNo.replace(/\//g, "-")}.pdf` }, ...attachments.map((a, i) => ({ k: `a${i}`, label: a.name, attach: a }))];
  const activeDoc = docTabs.find((d) => d.k === docTab) || docTabs[0];
  const shipTo = po.shipTo === "other" ? (po.shipToOther || "-") : `${COMPANY.legalName}`;

  const TABS = [["detail", "Details"], ["audit", "Audit Trail"]];

  return (
    <div className="bd-page bdx pod-page">
      {/* ── Header: back, PO number, vendor · total, tabs + stepper ─────── */}
      <div className="bdx-head">
        <button type="button" className="bdx-back" onClick={goBack}>{Ico.back}Back to purchase orders</button>
        <div className="bdx-id">{po.poNo}</div>
        <div className="bdx-title-row">
          <h1 className="bdx-vendor">{vendor?.name || po.vendor}</h1>
          <span className="bdx-sep" aria-hidden />
          <span className="bdx-amt">IDR {fmt2(totals.total)}</span>
          {status === "open" && billing.billed > 0 && <span className="bdx-remaining">IDR {fmt2(billing.remaining)} remaining to bill</span>}
        </div>
        <div className="bdx-nav">
          <div className="bdx-tabs" role="tablist">
            {TABS.map(([t, label]) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} className={`bdx-tab${tab === t ? " active" : ""}`} onClick={() => setTab(t)}>{label}</button>
            ))}
          </div>
          <PoStepper status={status} />
        </div>
      </div>

      <div className={`bdx-main${previewOpen ? "" : " no-preview"}`}>
        <div className="bdx-form">
          {tab === "detail" && (
            <>
              {attn.length > 0 && (
                <section className="bdx-attn" aria-label={attnTitle}>
                  <button type="button" className="bdx-attn-head" onClick={() => setAttnOpen(!attnOpen)} aria-expanded={attnOpen}>
                    <svg className="bdx-attn-ico" viewBox="0 0 20 20" aria-hidden><path d="M10 3l7.5 13h-15z"/><path d="M10 8.5v3.5M10 14.3v.2"/></svg>
                    <span className="bdx-attn-title">{attnTitle}</span>
                    {attnTitle !== "Status" && <span className="bdx-attn-count">{attn.length} open</span>}
                    <svg className={`bdx-attn-chev${attnOpen ? "" : " folded"}`} viewBox="0 0 16 16" aria-hidden><path d="M4 10l4-4 4 4"/></svg>
                  </button>
                  {attnOpen && (
                    <div className="bdx-attn-list">
                      {attn.map((a) => (
                        <div key={a.k} className={`bdx-attn-item ${a.sev}`}>
                          <div className="bdx-attn-body">
                            <div className="bdx-attn-line">
                              <span className={`bdx-sev ${a.sev}`}>{a.sev === "blocking" ? "Blocking" : a.sev === "review" ? "Need Review" : "Advisory"}</span>
                              <span className="bdx-attn-label">{a.label}</span>
                            </div>
                            <div className="bdx-attn-msg">{a.msg}</div>
                          </div>
                          <div className="bdx-attn-acts">
                            {a.act && <button type="button" className="bdx-btn outline sm" onClick={a.act.run}>{a.act.label}</button>}
                            <button type="button" className="bdx-locate" onClick={() => locate(a.target)} aria-label={`Show ${a.label} on the page`} title="Show on the page">
                              <svg viewBox="0 0 16 16" aria-hidden><circle cx="7" cy="7" r="4.25"/><path d="M10.2 10.2L13 13"/></svg>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
              {statusNote && <div className={`pod-status-note${status === "cancelled" ? " cancelled" : ""}`}>{statusNote}</div>}

              {/* PO Information */}
              <section className="bdx-card" data-fx="info">
                <h2 className="bdx-card-title">PO Information</h2>
                <div className="bdx-kv-grid">
                  <div>
                    <Kv label="PO Number" value={po.poNo} mono />
                    <Kv label="PO Date" value={fmtDate(po.date)} />
                    <Kv label="Delivery Date" value={<>{fmtDate(po.deliveryDate)}{lateDays > 0 && <span className="bdx-pill hold">{lateDays}d late</span>}</>} />
                    <Kv label="Payment Terms" value={po.terms || "-"} />
                    <Kv label="Currency" value="IDR" />
                  </div>
                  <div>
                    <Kv label="Status" value={<span className={`bdx-pill ${PROGRESS_PILL[progress]}`}>{PO_PROGRESS_LABEL[progress]}</span>} />
                    <Kv label="Billed" value={committed ? `${billing.pct}% · IDR ${fmt2(billing.billed)} of ${fmt2(billing.ordered)}` : "-"} />
                    <Kv label="Deliver To" value={shipTo} />
                    <Kv label="Source" value={fromReq
                      ? <button type="button" className="pod-link" onClick={() => navigate(`/requests/${fromReq.id}`)}>From {fromReq.no} · {fromReq.requester.name}</button>
                      : isUploaded ? "Uploaded PDF" : "Klay PO template"} />
                    {isUploaded && <Kv label="Number on the PDF" value={po.uploadedNo || "-"} mono />}
                    <Kv label="Memo" value={po.memo || "-"} />
                  </div>
                </div>
              </section>

              {/* Item Details */}
              <section className="bdx-card" data-fx="items">
                <h2 className="bdx-card-title">Item Details</h2>
                <div className="bdx-table-box">
                  <div className="bdx-table-scroll">
                    <table className="bdx-table bdx-items">
                      <thead>
                        <tr>
                          <th>Description</th>
                          <th className="r">Qty</th>
                          <th className="r">Unit Price (IDR)</th>
                          <th className="r">Discount</th>
                          <th>Tax</th>
                          <th className="r">Subtotal (IDR)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {po.lines.map((l, i) => (
                          <tr key={l.id || i}>
                            <td className="pod-item-desc">
                              <div className="bdx-item-name" title={l.desc}>{l.desc}</div>
                              <div className="bdx-item-sub"><span className={`pod-type-tag ${lineTypeOf(l)}`}>{LINE_TYPE_LABEL[lineTypeOf(l)]}</span>{accountLabel(l)}</div>
                            </td>
                            <td className="r mono">{Number(l.qty).toLocaleString("id-ID")}{l.unit ? ` ${l.unit}` : ""}</td>
                            <td className="r mono">{fmt2(l.price)}</td>
                            <td className="r mono">{Number(l.discount) > 0 ? `${l.discount}%` : "-"}</td>
                            <td>{l.taxKey && l.taxKey !== "none" ? <span className="bdx-tax-chip ppn">{PO_TAX_BY_KEY[l.taxKey]?.short}</span> : "-"}</td>
                            <td className="r mono">{fmt2(lineNet(l))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="bdx-totals">
                    <div className="bdx-tot"><span className="bdx-tot-lbl">Subtotal (Tax Base / DPP)</span><span className="bdx-tot-val">{fmt2(totals.dpp)}</span></div>
                    {totals.hasOtherBase && <div className="bdx-tot"><span className="bdx-tot-lbl">DPP nilai lain (11/12) · PPN base, not added</span><span className="bdx-tot-val">{fmt2(totals.otherBase)}</span></div>}
                    <div className="bdx-tot"><span className="bdx-tot-lbl">PPN</span><span className={`bdx-tot-val${totals.ppn ? " plus" : ""}`}>{totals.ppn ? `+ ${fmt2(totals.ppn)}` : "-"}</span></div>
                    <div className="bdx-tot strong net bdx-tot-group"><span className="bdx-tot-lbl">Total (IDR)</span><span className="bdx-tot-val">{fmt2(totals.total)}</span></div>
                  </div>
                </div>
              </section>

              {/* Billing — only once the PO commits anything */}
              {committed && (
                <section className="bdx-card" data-fx="billing">
                  <div className="bdx-card-head">
                    <div>
                      <h2 className="bdx-card-title">Billing</h2>
                      <div className="bdx-card-sub">On DPP. Approved bills are billed; bills waiting for approval hold their share; a draft counts for nothing yet.</div>
                    </div>
                    <span className={`bdx-pill ${PROGRESS_PILL[progress]}`}>{PO_PROGRESS_LABEL[progress]}</span>
                  </div>
                  <div className="pod-billing-top">
                    <span>IDR <strong>{fmt2(billing.billed)}</strong> of {fmt2(billing.ordered)} billed{status === "open" ? ` · IDR ${fmt2(billing.remaining)} remaining` : ""}</span>
                    <span>{billing.pct}%</span>
                  </div>
                  <div className="po-bar"><span className={`po-bar-fill ${billing.state}`} style={{ width: `${billing.pct}%` }} /></div>
                  {lineBilling && (
                    <div className="bdx-table-box" style={{ marginTop: 16 }}>
                      <table className="pob-table">
                        <thead><tr><th>PO line</th><th className="r">Ordered</th><th className="r">Billed</th><th className="r">Awaiting approval</th>{closedRows.length > 0 && <th className="r">Closed</th>}<th className="r">Remaining</th></tr></thead>
                        <tbody>
                          {lineBilling.rows.map((r) => (
                            <tr key={r.line.id}>
                              <td>
                                <div>{r.line.desc}</div>
                                <div className="sub">{r.mode === "item" ? "Goods · matched on qty and unit price" : "Service · matched on amount"}</div>
                                {/* Close or reopen one line (12 Dec 2026) */}
                                {canTransact && r.line.closed && (
                                  <div className="pob-line-act">
                                    <span className="pob-closed-tag" title={`“${r.line.closed.reason}” — ${r.line.closed.by}, ${fmtDate(r.line.closed.at)}`}>Closed short</span>
                                    <button type="button" className="pob-link" onClick={() => { reopenLines(po.id, by, r.line.id); say("Line reopened"); }}>Reopen</button>
                                  </div>
                                )}
                                {canTransact && status === "open" && !r.line.closed && r.left > 0 && (r.billed + r.awaiting > 0 || openRows.length > 1) && (
                                  <div className="pob-line-act"><button type="button" className="pob-link" onClick={() => openCloseDialog(r.line.id)}>Close short</button></div>
                                )}
                              </td>
                              <td className="r mono"><QtyAmt r={r} qty={r.orderedQty} amt={r.ordered} /></td>
                              <td className="r mono">{r.billed ? <QtyAmt r={r} qty={r.billedQty} amt={r.billed} /> : "-"}</td>
                              <td className="r mono">{r.awaiting ? <QtyAmt r={r} qty={r.awaitingQty} amt={r.awaiting} /> : "-"}</td>
                              {closedRows.length > 0 && (
                                // What was closed short on the line. Ordered qty is unchanged.
                                <td className={`r mono${r.closed > 0 ? " pob-closed" : " pob-left0"}`}>{r.closed > 0 ? <QtyAmt r={r} qty={r.closedQty} amt={r.closed} /> : "-"}</td>
                              )}
                              <td className={`r mono${r.left < 0 ? " pob-neg" : r.left === 0 ? " pob-left0" : ""}`}>{r.left === 0 ? "-" : <QtyAmt r={r} qty={r.leftQty} amt={r.left} />}</td>
                            </tr>
                          ))}
                        </tbody>
                        {lineBilling.unassigned > 0 && (
                          <tfoot><tr><td colSpan={closedRows.length > 0 ? 6 : 5} className="sub">IDR {fmt2(lineBilling.unassigned)} billed as "Balance of {po.poNo}" — counted on the PO total, not a line.</td></tr></tfoot>
                        )}
                      </table>
                    </div>
                  )}
                  {billing.linked.length === 0 ? (
                    <div className="pod-empty">No bills linked yet.</div>
                  ) : (
                    <div className="bdx-table-box" style={{ marginTop: 16 }}>
                      <table className="bdx-table">
                        <thead><tr><th>Bill</th><th>Invoice Date</th><th>Status</th><th>PO match</th><th className="r">DPP (IDR)</th></tr></thead>
                        <tbody>
                          {billing.linked.map((b) => (
                            <tr key={b.id}>
                              <td><button type="button" className="pod-link mono" onClick={() => navigate(`/bills/${b.id}`)}>{b.invNo !== "—" ? b.invNo : b.id}</button></td>
                              <td>{fmtDate(b.date)}</td>
                              <td><span className={`bdx-pill ${b.approval === "approved" ? "posted" : b.approval === "review" ? "review" : "draft"}`}>{b.approval === "approved" ? "Approved" : b.approval === "review" ? "Awaiting approval" : "Draft, not counted"}</span></td>
                              <td>{(() => {
                                const ms = billMatchState(b, po, bills, matchTolerance);
                                if (!ms) return "-";
                                const cls = { matched: "posted", within: "review", accepted: "draft", exception: "hold" }[ms.state];
                                return <span className={`bdx-pill ${cls}`} title={ms.m.issues.map((x) => x.label).join(" · ")}>{ms.label}</span>;
                              })()}</td>
                              <td className="r mono">{fmt2(b.dpp)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}

              {/* Approval */}
              <section className="bdx-card" data-fx="approval">
                <h2 className="bdx-card-title">Approval</h2>
                {status === "draft" && !po.required && !po.requiredReasons ? (
                  <div className="pod-muted">Worked out when it's submitted — the form shows a preview.</div>
                ) : (
                  <>
                    <div className="pod-appr-req">
                      <strong>{po.required ? `Needs ${po.required} approval${po.required === 1 ? "" : "s"}` : "No approval needed"}</strong>
                      {(po.requiredReasons || []).map((r, i) => <div key={r.key} className={i > 0 ? "add" : ""}>{r.text}</div>)}
                    </div>
                    {po.required > 0 && (
                      <div className="pod-signers">
                        {Array.from({ length: po.required }).map((_, i) => {
                          const s = signed[i];
                          return (
                            <div key={i} className={`pod-signer${s ? " done" : ""}`}>
                              <span className="pod-signer-dot">{s ? "✓" : i + 1}</span>
                              {s ? <span><strong>{s.by}</strong> <span className="pod-signer-when">• {fmtDate(s.at)}</span></span>
                                : <span className="pod-signer-when">{status === "pending" ? (left[i - signed.length] ? <>Waiting on <strong>{left[i - signed.length]}</strong></> : "Waiting") : "-"}</span>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </section>

              {/* Vendor */}
              <section className="bdx-card" data-fx="vendor">
                <h2 className="bdx-card-title">Vendor</h2>
                <div className="bdx-kv-grid">
                  <div>
                    <Kv label="Vendor Name" value={<button type="button" className="pod-link" onClick={() => navigate(`/vendors/${po.vendor}`)}>{vendor?.name || po.vendor}</button>} />
                    <Kv label="Vendor Code" value={vendor?.code || "-"} mono />
                    <Kv label="NPWP" value={vendor?.tax_id || "-"} mono />
                  </div>
                  <div>
                    <Kv label="Tax Status" value={vendor ? (vendor.pkp === "PKP" ? "PKP" : "Non-PKP") : "-"} />
                    <Kv label="Default Terms" value={vendor?.payment_terms || "-"} />
                    <Kv label="Withholding" value={String(vendor?.pph || "").startsWith("pph23") ? "PPh 23, on the bill" : "-"} />
                  </div>
                </div>
              </section>

              {/* Attachment */}
              <section className="bdx-card">
                <h2 className="bdx-card-title">Attachment</h2>
                {attachments.length === 0 ? <div className="pod-muted">Nothing attached.</div> : (
                  <div className="bdx-attach-group">
                    <div className="bdx-attach-lbl">Vendor quote</div>
                    {attachments.map((a, i) => (
                      <button key={`${a.name}-${i}`} type="button" className="bdx-attach" onClick={() => { setPreviewOpen(true); setDocTab(`a${i}`); }}>
                        {Ico.file}<span>{a.name}</span><span className="bdx-attach-size">• {Math.max(1, Math.round((a.size || 0) / 1024))} KB</span>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {/* Note to vendor */}
              <section className="bdx-card">
                <h2 className="bdx-card-title">Note to Vendor</h2>
                <div className={po.noteToVendor ? "bdx-note" : "pod-muted"}>{po.noteToVendor || "No note."}</div>
              </section>
            </>
          )}

          {tab === "audit" && (
            <section className="bdx-card">
              <h2 className="bdx-card-title">Audit Trail</h2>
              <ol className="bdx-audit">
                {[...(po.audit || [])].reverse().map((e, i) => (
                  <li key={i} className="bdx-audit-item">
                    <div className="bdx-audit-action">{e.action}</div>
                    {e.note && <div className="bdx-audit-note">“{e.note}”</div>}
                    <div className="bdx-audit-meta">by {e.by} • {fmtDate(e.at)}</div>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>

        {previewOpen ? (
          <aside className="bdx-preview">
            <div className="bdx-preview-inner">
              <div className="bdx-preview-head">
                <h2 className="bdx-preview-title">Document Preview</h2>
                <div className="bdx-preview-tools">
                  {activeDoc.k === "po" && !isUploaded && (
                    <span className="pod-lang" role="radiogroup" aria-label="PO language">
                      <button type="button" role="radio" aria-checked={lang === "id"} className={lang === "id" ? "on" : ""} onClick={() => setLang("id")}>Bahasa</button>
                      <button type="button" role="radio" aria-checked={lang === "en"} className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>English</button>
                    </span>
                  )}
                  <div className="bdx-preview-menu-wrap">
                    <button type="button" className="bdx-icon-btn" aria-label="Document actions" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
                      <svg viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="3.5" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="8" cy="12.5" r="1.2"/></svg>
                    </button>
                    {menuOpen && (
                      <div className="bdx-preview-menu" role="menu">
                        <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); download(); }}>Download PDF</button>
                      </div>
                    )}
                  </div>
                  <button type="button" className="bdx-icon-btn" aria-label="Close document preview" onClick={() => setPreviewOpen(false)}>
                    <svg viewBox="0 0 16 16" aria-hidden><path d="M4 4l8 8M12 4l-8 8"/></svg>
                  </button>
                </div>
              </div>
              <div className="bdx-preview-tabs" role="tablist">
                {docTabs.map((d) => (
                  <button key={d.k} type="button" role="tab" aria-selected={activeDoc.k === d.k} className={`bdx-preview-tab${activeDoc.k === d.k ? " active" : ""}`} onClick={() => setDocTab(d.k)}>{d.label}</button>
                ))}
              </div>
              {activeDoc.k === "po" && isUploaded ? (
                <div className="ap-doc-host bdx-preview-doc"><UploadedFileView file={po.uploadedFile} /></div>
              ) : activeDoc.k === "po" ? (
                <>
                  <div className="pod-preview-hint">{committed ? "Approvers are filled in from the approval log." : "Prints as a draft until it's approved."}</div>
                  <div className="ap-doc-host bdx-preview-doc">
                    <PurchaseOrderDocument po={po} vendor={vendor} status={status} lang={lang} />
                  </div>
                </>
              ) : (
                <div className="pod-doc-empty">
                  {Ico.file}
                  <div className="pod-doc-empty-name">{activeDoc.label}</div>
                  {activeDoc.attach?.url
                    ? <a href={activeDoc.attach.url} target="_blank" rel="noreferrer">Open the file</a>
                    : <div className="pod-muted">The file's pages show here in the product.</div>}
                </div>
              )}
            </div>
          </aside>
        ) : (
          <button type="button" className="bdx-preview-open" onClick={() => setPreviewOpen(true)}>{Ico.file}Show document</button>
        )}
      </div>

      {/* ── Action bar ─────────────────────────────────────────────── */}
      <div className="bdx-bar">
        <div className="bdx-bar-left">
          <span>Created by {po.createdBy || "-"}</span>
          {status === "pending" && !mySign && (
            <span className="pod-bar-note">{signed.length} of {po.required} approved</span>
          )}
        </div>
        <div className="bdx-bar-right">
          {ordered.map((a) => (
            <button key={a.k} type="button" className={`bdx-btn ${a.kind === "primary" ? "primary" : a.kind === "danger" ? "outline danger" : "outline"}`} onClick={a.run}>
              {ACTION_ICON[a.k]}{a.label}
            </button>
          ))}
        </div>
      </div>

      <ReasonDialog key={dlg?.title || "none"} dlg={dlg} onClose={() => setDlg(null)} />
      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
