import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import {
  MODULE_BY_KEY, ORDER_HELP, ORDER_LABEL, addThreshold, approverCandidates, avatarColor, evaluate,
  hasAnyApprover, initialsOf, isSetUp, patchThreshold, personOf, rangeKind, removeThreshold,
  sortThresholds, upToLabel,
} from "../lib/approvalWorkflow";
import { poTotals } from "../lib/purchaseOrders";
import { useApprovalWorkflows } from "../state/ApprovalWorkflowsContext";
import { useBills } from "../state/BillsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useInvoices } from "../state/InvoicesContext";
import { useJournalEntries } from "../state/JournalEntriesContext";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useVendors } from "../state/VendorsContext";
import "./modules.css";
import "./invoices-ledger.css";
import "./approval-workflow.css";

// Settings → Approval Workflow → <module>. Matches the built product (Figma
// "Settings › Approval Workflow", Dec 2026):
//
//   Trigger (locked) → Approval Gate (thresholds × approvers) → Outcome (locked)
//
// with a side panel — Preview ("Test the workflow") and Audit Trail — and a
// footer that holds the draft: undo / redo, Save Changes. Leaving with unsaved
// changes asks "Discard changes?"; a refresh or tab close gets the browser's
// own prompt. People without Manage approval limits see it read-only.

const CAN_EDIT = "settings.users.limits.manage";
const digits = (s) => Number(String(s).replace(/[^\d]/g, "")) || 0;
const idr = (n) => Number(n).toLocaleString("id-ID");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── Icons ───────────────────────────────────────────────────────────────────
const svg = (children, props = {}) => <svg viewBox="0 0 24 24" aria-hidden {...props}>{children}</svg>;
const Ico = {
  lock: svg(<><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /><circle cx="12" cy="16" r="1.2" /></>),
  trash: svg(<><path d="M4 7h16" /><path d="M10 11v6M14 11v6" /><path d="M6 7l1 13h10l1-13" /><path d="M9 7V4h6v3" /></>),
  person: svg(<><circle cx="12" cy="8" r="4" /><path d="M5 21c0-3.9 3.1-7 7-7s7 3.1 7 7" /></>),
  plus: svg(<><path d="M12 5v14M5 12h14" /></>),
  x: svg(<><path d="M6 6l12 12M18 6L6 18" /></>),
  arrow: svg(<><path d="M5 12h14" /><path d="M13 6l6 6-6 6" /></>),
  back: svg(<><path d="M19 12H5" /><path d="M11 6l-6 6 6 6" /></>),
  chevron: svg(<path d="M6 9l6 6 6-6" />),
  undo: svg(<><path d="M9 14L4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></>),
  redo: svg(<><path d="M15 14l5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></>),
  check: svg(<path d="M5 12l5 5 9-10" />),
  save: svg(<><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8 12l3 3 5-6" /></>),
  search: svg(<><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>),
  send: svg(<><path d="M21 3L10 14" /><path d="M21 3l-7 18-4-7-7-4z" /></>),
  branch: svg(<><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="7" r="2" /><path d="M6 7v10" /><path d="M18 9c0 5-12 3-12 8" /></>),
  alert: svg(<><path d="M12 3l10 18H2z" /><path d="M12 10v5" /><circle cx="12" cy="18" r=".6" /></>),
  close: svg(<><path d="M6 6l12 12M18 6L6 18" /></>),
  circleCheck: svg(<><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.7 2.7L16 9.5" /></>),
};

export function ModuleIcon({ kind }) {
  const paths = {
    bill: <><circle cx="12" cy="12" r="8" /><path d="M14.5 9.5c-.5-.9-1.5-1.3-2.5-1.3-1.4 0-2.5.8-2.5 1.9 0 2.6 5 1.3 5 3.9 0 1.1-1.1 1.9-2.5 1.9-1 0-2-.4-2.5-1.3" /><path d="M12 6.5v1.7M12 15.8v1.7" /><path d="M18 3l2 2-2 2" /></>,
    invoice: <><circle cx="12" cy="12" r="8" /><path d="M14.5 9.5c-.5-.9-1.5-1.3-2.5-1.3-1.4 0-2.5.8-2.5 1.9 0 2.6 5 1.3 5 3.9 0 1.1-1.1 1.9-2.5 1.9-1 0-2-.4-2.5-1.3" /><path d="M12 6.5v1.7M12 15.8v1.7" /><path d="M20 3l-2 2 2 2" /></>,
    payment: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M3 10h18" /><path d="M7 15h3" /></>,
    journal: <><path d="M3 5h6a3 3 0 0 1 3 3v12a2.5 2.5 0 0 0-2.5-2.5H3z" /><path d="M21 5h-6a3 3 0 0 0-3 3v12a2.5 2.5 0 0 1 2.5-2.5H21z" /></>,
    po: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /><path d="M8 13h8M8 17h5" /></>,
    request: <><path d="M9 4h6v3H9z" /><path d="M15 5.5h2a2 2 0 0 1 2 2V19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2h2" /><path d="M9 12h6M9 16h4" /></>,
    expense: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
    vendor: <><path d="M4 9l1.5-5h13L20 9" /><path d="M4 9v11h16V9" /><path d="M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0" /><path d="M10 20v-5h4v5" /></>,
    customer: <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M6 16c.5-1.5 1.6-2.2 3-2.2s2.5.7 3 2.2" /><path d="M15 10h3M15 13h3" /></>,
  };
  return <svg viewBox="0 0 24 24" aria-hidden>{paths[kind] || paths.po}</svg>;
}

function Avatar({ id, name, size = 24 }) {
  return (
    <span className="awf-avatar" style={{ width: size, height: size, fontSize: size <= 24 ? 10 : 11, background: avatarColor(id) }}>
      {initialsOf(name)}
    </span>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────
export default function ApprovalWorkflowPage() {
  const { module: key } = useParams();
  const mod = MODULE_BY_KEY[key];
  if (!mod) return <Navigate to="/approval" replace />;
  return <WorkflowEditor key={key} mod={mod} />;
}

function WorkflowEditor({ mod }) {
  const navigate = useNavigate();
  const { workflows, audit, saveWorkflow } = useApprovalWorkflows();
  const { user, hasCapability } = useCurrentUser();
  const canEdit = hasCapability(CAN_EDIT);
  const saved = workflows[mod.key];

  const [draft, setDraft] = useState(saved);
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const [fresh, setFresh] = useState(() => new Set());     // thresholds added since the last save
  const [touched, setTouched] = useState(() => new Set()); // thresholds whose last approver was removed
  const [tab, setTab] = useState("preview");
  const [toast, setToast] = useState(null);
  const [leaveTo, setLeaveTo] = useState(null);
  const toastTmr = useRef(null);

  const dirty = !same(draft, saved);
  const invalid = draft.thresholds.some((t) => t.approvers.length === 0);
  const ts = sortThresholds(draft.thresholds);
  const desc = [...ts].reverse(); // highest first, as the gate reads

  function commit(next) {
    setPast((p) => [...p, draft]);
    setFuture([]);
    setDraft(next);
  }
  function undo() {
    if (!past.length) return;
    setFuture((f) => [draft, ...f]);
    setDraft(past[past.length - 1]);
    setPast((p) => p.slice(0, -1));
  }
  function redo() {
    if (!future.length) return;
    setPast((p) => [...p, draft]);
    setDraft(future[0]);
    setFuture((f) => f.slice(1));
  }
  function save() {
    if (!dirty || invalid) return;
    saveWorkflow(mod.key, draft, user.name.split(" ")[0], mod.page);
    setPast([]); setFuture([]); setFresh(new Set()); setTouched(new Set());
    setToast({ title: "Changes saved", body: `${mod.page.replace(/ Approval$/, "")} approval now applies to new ${mod.plural}.` });
    if (toastTmr.current) clearTimeout(toastTmr.current);
    toastTmr.current = setTimeout(() => setToast(null), 4000);
  }
  useEffect(() => () => toastTmr.current && clearTimeout(toastTmr.current), []);

  // ── Leaving with unsaved changes ──────────────────────────────────────────
  // Any link click (sidebar, back link, header) is held while the draft is
  // dirty; the browser's own prompt covers refresh and tab close.
  useEffect(() => {
    if (!dirty) return undefined;
    const onClick = (e) => {
      const a = e.target.closest?.("a[href]");
      if (!a || a.target === "_blank" || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      e.preventDefault();
      e.stopPropagation();
      // The href carries the router's basename (/klay-mvp); navigate() adds it back.
      const base = import.meta.env.BASE_URL.replace(/\/$/, "");
      const path = base && url.pathname.startsWith(base) ? url.pathname.slice(base.length) || "/" : url.pathname;
      setLeaveTo(path + url.search + url.hash);
    };
    const onUnload = (e) => { e.preventDefault(); e.returnValue = ""; };
    document.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [dirty]);

  // ── Gate edits ────────────────────────────────────────────────────────────
  const addApprover = (tid, uid) => {
    commit(patchThreshold(draft, tid, (t) => ({ ...t, approvers: [...t.approvers, uid] })));
    setTouched((s) => { const n = new Set(s); n.delete(tid); return n; });
  };
  const removeApprover = (tid, uid) => {
    const t = draft.thresholds.find((x) => x.id === tid);
    const left = t.approvers.filter((a) => a !== uid);
    commit(patchThreshold(draft, tid, (x) => ({ ...x, approvers: left, order: left.length < 2 ? "in" : x.order })));
    if (!left.length) setTouched((s) => new Set(s).add(tid));
  };
  const setOrder = (tid, order) => commit(patchThreshold(draft, tid, (t) => ({ ...t, order })));
  const reorder = (tid, fromId, toId) => commit(patchThreshold(draft, tid, (t) => {
    const list = t.approvers.filter((a) => a !== fromId);
    list.splice(list.indexOf(toId) + (t.approvers.indexOf(fromId) < t.approvers.indexOf(toId) ? 1 : 0), 0, fromId);
    return { ...t, approvers: list };
  }));
  const dropThreshold = (tid) => commit(removeThreshold(draft, tid));
  const newThreshold = (from) => {
    const next = addThreshold(draft, from);
    const added = next.thresholds.find((t) => t.from === from);
    commit(next);
    if (added) setFresh((s) => new Set(s).add(added.id));
  };

  return (
    <div className="lg-page awf-page">
      <header className="awf-head">
        <Link to="/approval" className="awf-back">{Ico.back}Back to approval workflow</Link>
        <div className="awf-title-row">
          <h1 className="awf-title">{mod.page}</h1>
          {!isSetUp(saved) && <span className="awf-badge warn">Not Set Up</span>}
        </div>
      </header>

      <div className="awf-main">
        <div className="awf-canvas">
          <div className="awf-flow">
            {/* Trigger */}
            <section className="awf-card">
              <div className="awf-card-head"><span className="awf-node-ico trigger">{Ico.send}</span>Trigger</div>
              <div className="awf-fixed">
                <span className="awf-pill draft">Draft</span>
                <span className="awf-pill-arrow">{Ico.arrow}</span>
                <span className="awf-pill pending">Pending Review</span>
                <span className="awf-fixed-text">{mod.trigger}</span>
                <span className="awf-lock" title="Set by Klay">{Ico.lock}</span>
              </div>
            </section>
            <div className="awf-connector" />

            {/* Approval Gate */}
            <section className="awf-card">
              <div className="awf-card-head">
                <span className="awf-node-ico gate">{Ico.branch}</span>Approval Gate
                {!mod.records && <span className="awf-card-sub">• by threshold</span>}
              </div>
              {desc.map((t) => {
                const i = ts.findIndex((x) => x.id === t.id);
                return (
                  <ThresholdRule
                    key={t.id} t={t} kind={mod.records ? "records" : rangeKind(ts, i)}
                    floor={t.from} next={ts[i + 1]?.from} lowestCeiling={ts[1]?.from}
                    fresh={fresh.has(t.id)} touched={touched.has(t.id)} canEdit={canEdit} moduleKey={mod.key}
                    onAdd={(uid) => addApprover(t.id, uid)} onRemove={(uid) => removeApprover(t.id, uid)}
                    onOrder={(o) => setOrder(t.id, o)} onReorder={(a, b) => reorder(t.id, a, b)}
                    onDelete={() => dropThreshold(t.id)}
                  />
                );
              })}
              {canEdit && !mod.records && <AddThreshold existing={ts.map((t) => t.from)} onAdd={newThreshold} />}
            </section>
            <div className="awf-connector" />

            {/* Outcome */}
            <section className="awf-card outcome">
              <div className="awf-card-head"><span className="awf-node-ico outcome">{Ico.check}</span>Outcome</div>
              <div className="awf-fixed">
                <span className="awf-pill pending">Pending Review</span>
                <span className="awf-pill-arrow">{Ico.arrow}</span>
                <span className="awf-pill done">{mod.outcome}</span>
                <span className="awf-fixed-text">When every approval is done</span>
                <span className="awf-lock" title="Set by Klay">{Ico.lock}</span>
              </div>
            </section>
          </div>
        </div>

        <aside className="awf-side">
          <div className="awf-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === "preview"} className={`awf-tab${tab === "preview" ? " on" : ""}`} onClick={() => setTab("preview")}>Preview</button>
            <button type="button" role="tab" aria-selected={tab === "audit"} className={`awf-tab${tab === "audit" ? " on" : ""}`} onClick={() => setTab("audit")}>Audit Trail</button>
          </div>
          {tab === "preview"
            ? (mod.records ? <RecordPreview mod={mod} wf={draft} /> : <TestPanel mod={mod} wf={draft} />)
            : <AuditTrail entries={audit[mod.key] || []} />}
        </aside>
      </div>

      {canEdit && (
        <footer className="awf-foot">
          <span className="awf-foot-status">{dirty ? "Unsaved changes" : "All changes saved"}</span>
          <div className="awf-foot-actions">
            {(past.length > 0 || future.length > 0) && (
              <>
                <button type="button" className="awf-icon-btn" onClick={undo} disabled={!past.length} aria-label="Undo" title="Undo">{Ico.undo}</button>
                <button type="button" className="awf-icon-btn" onClick={redo} disabled={!future.length} aria-label="Redo" title="Redo">{Ico.redo}</button>
              </>
            )}
            <button type="button" className="awf-save" onClick={save} disabled={!dirty || invalid}
              title={invalid ? "Every threshold needs at least one approver" : undefined}>
              {Ico.save}Save Changes
            </button>
          </div>
        </footer>
      )}

      {toast && (
        <div className="awf-toast" role="status">
          <span className="awf-toast-ico">{Ico.circleCheck}</span>
          <div className="awf-toast-body">
            <div className="awf-toast-title">{toast.title}</div>
            <div className="awf-toast-text">{toast.body}</div>
          </div>
          <button type="button" className="awf-toast-x" aria-label="Dismiss" onClick={() => setToast(null)}>{Ico.close}</button>
        </div>
      )}

      {leaveTo && (
        <div className="awf-scrim" onMouseDown={(e) => e.target === e.currentTarget && setLeaveTo(null)}>
          <div className="awf-modal" role="alertdialog" aria-labelledby="awf-discard-title">
            <button type="button" className="awf-modal-x" aria-label="Close" onClick={() => setLeaveTo(null)}>{Ico.close}</button>
            <div className="awf-modal-body">
              <span className="awf-modal-ico">{Ico.alert}</span>
              <h2 id="awf-discard-title" className="awf-modal-title">Discard changes?</h2>
              <p className="awf-modal-text">You have unsaved changes. Are you sure you want to discard them?</p>
            </div>
            <div className="awf-modal-foot">
              <button type="button" className="awf-danger" onClick={() => { const to = leaveTo; setLeaveTo(null); setDraft(saved); setTimeout(() => navigate(to), 0); }}>Close and Discard</button>
              <button type="button" className="awf-outline" onClick={() => setLeaveTo(null)}>Keep Editing</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── One threshold (or the single records list) ──────────────────────────────
function ThresholdRule({ t, kind, floor, next, lowestCeiling, fresh, touched, canEdit, moduleKey, onAdd, onRemove, onOrder, onReorder, onDelete }) {
  const [dragId, setDragId] = useState(null);
  const many = t.approvers.length > 1;
  const draggable = canEdit && many && t.order === "in";
  return (
    <div className={`awf-rule${fresh ? " fresh" : ""}`}>
      {kind !== "records" && (
        <div className="awf-rule-cond">
          {kind === "any" ? (
            <>For <LockedField /> of any amount</>
          ) : (
            <>
              If <LockedField /> {kind === "below" ? "is below" : "is at least"}
              <AmountBox value={kind === "below" ? idr(lowestCeiling) : idr(floor)} />
              {kind === "between" && <>up to <AmountBox value={upToLabel(next)} /></>}
            </>
          )}
          {canEdit && (kind === "atLeast" || kind === "between") && (
            <button type="button" className="awf-trash" aria-label="Remove threshold" title="Remove threshold" onClick={onDelete}>{Ico.trash}</button>
          )}
        </div>
      )}
      <div className="awf-rule-who">
        <div className="awf-who-line">
          <span className="awf-who-ico">{Ico.person}</span>
          <OrderSelect value={t.order} disabled={!canEdit || !many} onChange={onOrder} />
          {t.approvers.map((uid, i) => {
            const p = personOf(uid);
            return (
              <span key={uid} className="awf-chip-wrap">
                {i > 0 && t.order === "in" && <span className="awf-chip-arrow">{Ico.arrow}</span>}
                <span
                  className={`awf-chip${dragId === uid ? " dragging" : ""}${draggable ? " draggable" : ""}`}
                  draggable={draggable}
                  onDragStart={(e) => { setDragId(uid); e.dataTransfer.effectAllowed = "move"; }}
                  onDragEnd={() => setDragId(null)}
                  onDragOver={(e) => { if (dragId && dragId !== uid) e.preventDefault(); }}
                  onDrop={(e) => { e.preventDefault(); if (dragId && dragId !== uid) onReorder(dragId, uid); setDragId(null); }}
                  title={draggable ? "Drag to reorder" : p.role}
                >
                  <Avatar id={uid} name={p.name} />
                  {p.name}
                  {canEdit && (
                    <button type="button" className="awf-chip-x" aria-label={`Remove ${p.name}`} onClick={() => onRemove(uid)}>{Ico.x}</button>
                  )}
                </span>
              </span>
            );
          })}
          {canEdit && <ApproverPicker moduleKey={moduleKey} taken={t.approvers} onPick={onAdd} />}
        </div>
        {many && <div className="awf-who-help">{ORDER_HELP[t.order]}</div>}
        {touched && !t.approvers.length && <div className="awf-who-error">An approval flow needs at least one approver.</div>}
      </div>
    </div>
  );
}

function LockedField() {
  return <span className="awf-locked">Amount<span className="awf-lock">{Ico.lock}</span></span>;
}
function AmountBox({ value }) {
  return <span className="awf-amount"><span className="awf-amount-cur">IDR</span>{value}</span>;
}

function useOutside(ref, open, close) {
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [ref, open, close]);
}

function OrderSelect({ value, disabled, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useOutside(ref, open, () => setOpen(false));
  return (
    <span className="awf-order" ref={ref}>
      <button type="button" className={`awf-order-btn${open ? " open" : ""}`} disabled={disabled} onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open}>
        {ORDER_LABEL[value]}{Ico.chevron}
      </button>
      {open && (
        <div className="awf-menu" role="listbox">
          {["in", "any"].map((o) => (
            <button key={o} type="button" role="option" aria-selected={value === o} className={`awf-menu-item${value === o ? " on" : ""}`}
              onClick={() => { setOpen(false); if (o !== value) onChange(o); }}>
              {ORDER_LABEL[o]}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

function ApproverPicker({ moduleKey, taken, onPick }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef(null);
  useOutside(ref, open, () => setOpen(false));
  const people = useMemo(() => approverCandidates(moduleKey), [moduleKey]);
  const list = people
    .filter((p) => !taken.includes(p.id))
    .filter((p) => !q || `${p.name} ${p.role}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <span className="awf-picker" ref={ref}>
      <button type="button" className={`awf-plus${open ? " open" : ""}`} aria-label="Add approver" title="Add approver" onClick={() => { setOpen((o) => !o); setQ(""); }}>{Ico.plus}</button>
      {open && (
        <div className="awf-pop">
          <label className="awf-search">
            {Ico.search}
            <input autoFocus placeholder="Search name or role" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <div className="awf-pop-list">
            {list.length === 0 && (
              <div className="awf-pop-empty">{people.length === taken.length ? "Everyone who can approve is already here." : `No one matches “${q}”.`}</div>
            )}
            {list.map((p) => (
              <button key={p.id} type="button" className="awf-person" onClick={() => { onPick(p.id); setOpen(false); }}>
                <Avatar id={p.id} name={p.name} size={32} />
                <span className="awf-person-text">
                  <span className="awf-person-name">{p.name}</span>
                  <span className="awf-person-role">{p.role}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </span>
  );
}

function AddThreshold({ existing, onAdd }) {
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState("");
  const n = digits(val);
  const clash = existing.includes(n);
  const ok = n > 0 && !clash;
  const close = () => { setOpen(false); setVal(""); };
  if (!open) {
    return (
      <button type="button" className="awf-add" onClick={() => setOpen(true)}>{Ico.plus}Add Threshold</button>
    );
  }
  return (
    <div className="awf-add-row">
      <span className="awf-add-lbl">New threshold from</span>
      <label className={`awf-add-input${clash ? " bad" : ""}`}>
        <span className="awf-amount-cur">IDR</span>
        <input
          autoFocus inputMode="numeric" placeholder="000" value={n ? idr(n) : ""}
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && ok) { onAdd(n); close(); } if (e.key === "Escape") close(); }}
        />
      </label>
      <button type="button" className="awf-add-btn" disabled={!ok} onClick={() => { onAdd(n); close(); }}>Add</button>
      <button type="button" className="awf-cancel" onClick={close}>Cancel</button>
      {clash && <span className="awf-add-err">There’s already a threshold at IDR {idr(n)}.</span>}
    </div>
  );
}

// ── Side panel ──────────────────────────────────────────────────────────────
function Steps({ approvers, order, outcome }) {
  return (
    <div className="awf-steps">
      {order === "any" && approvers.length > 1 ? (
        <div className="awf-step group">
          <span className="awf-step-rail"><span className="awf-step-dot" /></span>
          <div className="awf-step-people">
            {approvers.map((p) => (
              <div key={p.id} className="awf-step-person">
                <Avatar id={p.id} name={p.name} size={30} />
                <span className="awf-person-text"><span className="awf-person-name">{p.name}</span><span className="awf-person-role">{p.role}</span></span>
              </div>
            ))}
          </div>
        </div>
      ) : approvers.map((p, i) => (
        <div key={p.id} className="awf-step">
          <span className="awf-step-rail"><span className="awf-step-num">{i + 1}</span></span>
          <div className="awf-step-person">
            <Avatar id={p.id} name={p.name} size={30} />
            <span className="awf-person-text"><span className="awf-person-name">{p.name}</span><span className="awf-person-role">{p.role}</span></span>
          </div>
        </div>
      ))}
      <div className="awf-step end">
        <span className="awf-step-rail"><span className="awf-step-done">{Ico.check}</span></span>
        <span className="awf-step-outcome">{outcome}</span>
      </div>
    </div>
  );
}

function RecordPreview({ mod, wf }) {
  const t = wf.thresholds[0];
  const people = t.approvers.map(personOf);
  return (
    <div className="awf-side-body">
      <h3 className="awf-side-title">Preview</h3>
      <p className="awf-side-sub">{people.length ? `See who would approve ${mod.article} ${mod.noun}.` : "Add an approver to see the preview."}</p>
      {people.length > 0 && <Steps approvers={people} order={t.order} outcome={mod.outcome} />}
    </div>
  );
}

// Real records to try the workflow on, per module.
function useSamples(moduleKey) {
  const { bills } = useBills();
  const { invoices } = useInvoices();
  const { entries } = useJournalEntries();
  const { pos } = usePurchaseOrders();
  const { vendorById } = useVendors();
  return useMemo(() => {
    const recent = (list, n = 40) => list.slice(-n).reverse();
    switch (moduleKey) {
      case "bill":
        return recent(bills).map((b) => ({ id: b.id, title: b.vendorName, amount: b.total, refs: [b.id, b.invNo].filter(Boolean) }));
      case "payment":
        return recent(bills.filter((b) => (b.sisa || 0) > 0)).map((b) => ({ id: b.id, title: b.vendorName, amount: b.sisa, refs: [b.id, b.invNo].filter(Boolean) }));
      case "invoice":
        return recent(invoices).map((v) => ({ id: v.id, title: v.customerName, amount: v.total, refs: [v.invNo].filter(Boolean) }));
      case "journal":
        return recent(entries.filter((e) => ["draft", "pending"].includes(e.status) && e.reference_type === "manual"))
          .map((e) => ({ id: e.je_number, title: e.memo, amount: (e.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0), refs: [e.je_number] }));
      case "purchase_order":
        return pos.map((p) => ({ id: p.id, title: vendorById(p.vendor)?.name || p.vendor, amount: poTotals(p).total, refs: [p.poNo] }));
      default:
        return [];
    }
  }, [moduleKey, bills, invoices, entries, pos, vendorById]);
}

function TestPanel({ mod, wf }) {
  const samples = useSamples(mod.key);
  const [mode, setMode] = useState("select");
  const [picked, setPicked] = useState(null);
  const [typed, setTyped] = useState("");
  const ready = hasAnyApprover(wf);
  const Noun = mod.noun.replace(/\b\w/g, (c) => c.toUpperCase());
  const amount = mode === "select" ? picked?.amount : (typed ? digits(typed) : null);
  const result = ready && amount != null ? evaluate(wf, amount) : null;

  return (
    <div className="awf-side-body">
      <h3 className="awf-side-title">Test the workflow</h3>
      <p className="awf-side-sub">{ready ? `See who would approve ${mod.article} ${mod.noun}.` : "Nothing to test yet. Add an approver to the Approval Gate."}</p>
      <div className="awf-seg" role="tablist">
        <button type="button" className={`awf-seg-btn${mode === "select" ? " on" : ""}`} disabled={!ready} onClick={() => setMode("select")}>Select {Noun}</button>
        <button type="button" className={`awf-seg-btn${mode === "amount" ? " on" : ""}`} disabled={!ready} onClick={() => setMode("amount")}>Input Amount</button>
      </div>
      {mode === "select" ? (
        <RecordSelect mod={mod} samples={samples} value={picked} onChange={setPicked} disabled={!ready} />
      ) : (
        <label className="awf-test-input">
          <span className="awf-amount-cur">IDR</span>
          <input autoFocus inputMode="numeric" placeholder="0" value={typed ? idr(digits(typed)) : ""} onChange={(e) => setTyped(e.target.value)} disabled={!ready} />
        </label>
      )}
      {result && (
        <div className="awf-result">
          <div className="awf-result-lbl">Falls in range:</div>
          <div className="awf-result-range">{result.range}</div>
          {result.setUp
            ? <Steps approvers={result.approvers} order={result.order} outcome={mod.outcome} />
            : <p className="awf-who-error" style={{ marginTop: 12 }}>No approver on this range yet — add one before saving.</p>}
        </div>
      )}
    </div>
  );
}

function RecordSelect({ mod, samples, value, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef(null);
  useOutside(ref, open, () => setOpen(false));
  const needle = q.trim().toLowerCase();
  const list = !needle ? samples : samples.filter((s) =>
    `${s.title} ${s.refs.join(" ")}`.toLowerCase().includes(needle) || String(s.amount).includes(needle.replace(/[^\d]/g, "") || "\u0000"));
  return (
    <div className="awf-select" ref={ref}>
      <button type="button" className={`awf-select-btn${open ? " open" : ""}`} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <span className={value ? "" : "ph"}>{value ? value.title : `Select ${mod.article} ${mod.noun}`}</span>
        {Ico.chevron}
      </button>
      {open && (
        <div className="awf-pop wide">
          {samples.length === 0 ? (
            <div className="awf-pop-state">
              <div className="awf-pop-state-title">No {mod.plural} to try</div>
              <div className="awf-pop-state-text">Use the amount input instead.</div>
            </div>
          ) : (
            <>
              <label className="awf-search">
                {Ico.search}
                <input autoFocus placeholder="Search number, name, or amount" value={q} onChange={(e) => setQ(e.target.value)} />
              </label>
              <div className="awf-pop-list tall">
                {list.length === 0 ? (
                  <div className="awf-pop-state">
                    <div className="awf-pop-state-title">No results for “{q}”</div>
                    <div className="awf-pop-state-text">No {mod.plural} match your search. Try different keywords.</div>
                  </div>
                ) : list.map((s) => (
                  <button key={s.id} type="button" className={`awf-rec${value?.id === s.id ? " on" : ""}`} onClick={() => { onChange(s); setOpen(false); }}>
                    <span className="awf-rec-top"><span className="awf-rec-title">{s.title}</span><span className="awf-rec-amt">IDR {Number(s.amount).toLocaleString("id-ID", { minimumFractionDigits: 2 })}</span></span>
                    <span className="awf-rec-refs">{s.refs.join(" • ")}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function AuditTrail({ entries }) {
  const when = (iso) => {
    const d = new Date(iso);
    return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} (${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")})`;
  };
  return (
    <div className="awf-side-body">
      <h3 className="awf-side-title">Audit Trail</h3>
      {entries.length === 0 ? (
        <p className="awf-side-sub">No changes yet.</p>
      ) : (
        <ol className="awf-audit">
          {entries.map((e, i) => (
            <li key={i} className="awf-audit-row">
              <span className="awf-audit-dot" />
              <div>
                <div className="awf-audit-text">{e.text}</div>
                <div className="awf-audit-meta">by {e.by}<span className="awf-audit-sep">•</span>{when(e.at)}</div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
