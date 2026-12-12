import { useMemo, useRef, useState, useEffect } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useItems, VER_FIELD_LABEL } from "../state/ItemsContext";
import { useInventorySubledger } from "../state/InventorySubledgerContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { useAccountingSettings } from "../state/AccountingSettingsContext";
import { usePurchaseOrders } from "../state/PurchaseOrdersContext";
import { useVendors } from "../state/VendorsContext";
import { useRequests } from "../state/RequestsContext";
import { useBills } from "../state/BillsContext";
import { ITEM_CAT_LABELS, ITEM_TYPES, ITEM_UOM_LABELS, UNIT_KIND_LABELS } from "../data/seed/items";
import { ITEM_LIFECYCLE_META } from "../data/seed/itemGovernance";
import { COSTING_METHOD_LABELS } from "../data/seed/accountingSettings";
import { COMPANY } from "../data/seed/company";
import { DEFTAX_LABELS } from "../data/labels";
import { itemUnits, itemAccounts, itemAudit, unitLock, isStocked } from "../lib/itemMaster";
import { sourceBadge, stockGuard, ACTION_LABELS } from "../lib/inventorySubledger";
import { PO_STATUS_LABEL } from "../lib/purchaseOrders";
import { REQUEST_STATUS_LABEL } from "../lib/requests";
import { DateRangeControls, inRange, useJeStatus } from "../components/StockTimeline";
import RecordMovementModal from "../components/RecordMovementModal";
import { formatDate, formatDateEn } from "../lib/format";
import {
  MdDetailPage, MdVersion, MdKpis, MdCard, MdKvGrid, MdKv, MdActionBar, MdBanner, MdEmpty, MdModal,
  MdGlAccountSet, MdLifecyclePill, MdPill, MdIcon, mdIdr,
} from "../components/MasterData";
import { ItemForm, useRecordOpening } from "./ItemCreatePage";
import "./items.css";
import "./item-detail.css";

// ── Item Detail ──────────────────────────────────────────────────────────────
// Route /items/:id (?wh=<warehouse> scopes the Stock tab, ?tab=, ?edit=1 opens
// the edit form). Matches the production Figma "Item Detail Page" (Master Data
// › Item Master, 12 Dec 2026): back link, SKU, name • warehouse, tabs
// Information / Commercial / Accounting / Stock / Versions / Audit Trail,
// "Version: …" on the right, and an action bar that follows the lifecycle
// (Draft: Delete · Edit · Save Item; Active: Make Inactive · Edit; Inactive:
// Edit · Reactivate).
//
// Nothing here is approval-gated. What keeps an edit safe is the version
// freeze: a document copied its values at entry and keeps them. The two
// refusals left are physical facts from the Inventory Sub-Ledger — units lock
// and Make Inactive is blocked while stock exists — and both fail closed.

const LIFECYCLE_HELP = "Active items can be picked on documents. Drafts and inactive items can't.";
const JE_TONE = { posted: "success", pending: "warning", draft: "neutral" };
const JE_LABEL = { posted: "Posted", pending: "Pending Review", draft: "Draft" };
const AUDIT_TITLE = { Created: "Created item", "Item updated": "Edited item detail" };

const money = (v) => (v == null ? null : mdIdr(v, { currency: "" }));
const unitName = (u) => (u ? (ITEM_UOM_LABELS[u] || u) : null);

// One field's value as the Versions and Audit Trail tabs print it.
function fieldText(k, v) {
  if (v == null || v === "") return "-";
  if (["purchase_price", "sales_price", "cost_price"].includes(k)) return money(v);
  if (k === "category") return ITEM_CAT_LABELS[v] || v;
  if (k === "item_type") return ITEM_TYPES[v]?.label || v;
  if (["primary_unit", "secondary_unit"].includes(k)) return unitName(v);
  if (["unit_kind", "conversion_type"].includes(k)) return UNIT_KIND_LABELS[v] || v;
  if (k === "tax_code") return DEFTAX_LABELS[v] || v;
  if (k === "lifecycle") return ITEM_LIFECYCLE_META[v]?.label || v;
  if (Array.isArray(v)) return `${v.length} warehouse${v.length === 1 ? "" : "s"}`;
  return String(v);
}

function Diff({ label, from, to }) {
  return (
    <div className="it-diff">
      {label && <span className="it-diff-label">{label}</span>}
      <span className="it-diff-from">{from}</span>
      <MdIcon name="back" className="it-diff-arrow" />
      <span className="it-diff-to">{to}</span>
    </div>
  );
}

export default function ItemDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    itemById, activateItem, deactivateItem, reactivateItem, deleteItem, versionsOf, changeLog,
  } = useItems();
  const { read } = useInventorySubledger();
  const { user } = useCurrentUser();
  const { inventoryCostingMethod } = useAccountingSettings();
  const { pos } = usePurchaseOrders();
  const { vendorById } = useVendors();
  const { requests } = useRequests();
  const { bills } = useBills();
  const recordOpeningLines = useRecordOpening();
  const item = itemById(id);

  const tab = searchParams.get("tab") || "information";
  const editing = searchParams.get("edit") === "1";
  const setParam = (k, v) => setSearchParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });

  const [moveOpen, setMoveOpen] = useState(false);
  const [modal, setModal] = useState(null); // "inactive" | "delete"
  const [reason, setReason] = useState("");
  const [toast, setToast] = useState("");
  const flash = (m) => { setToast(m); setTimeout(() => setToast(""), 2600); };

  // Purchase order, bill and request lines that picked this item — the
  // linkage the payables forms rely on. Bill lines carry it from 12 Dec 2026.
  const poLines = useMemo(() => {
    const out = [];
    for (const po of pos) for (const l of po.lines || []) if (l.itemId === id) out.push({ po, l });
    return out;
  }, [pos, id]);
  const usedIn = useMemo(() => [
    ...poLines.map(({ po, l }) => ({
      key: `po-${po.id}-${l.id}`, to: `/purchase-orders/${po.id}`, no: po.poNo, kind: "Purchase order",
      party: vendorById(po.vendor)?.name || po.vendor, date: po.date, l, status: PO_STATUS_LABEL[po.status] || po.status,
    })),
    ...bills.flatMap((b) => (b.items || []).filter((l) => l.itemId === id).map((l, n) => ({
      key: `bill-${b.id}-${n}`, to: `/bills/${b.id}`, no: b.invNo || b.id, kind: "Bill",
      party: vendorById(b.vendor)?.name || b.vendorName || b.vendor, date: b.date, l,
      status: b.approval === "approved" ? (b.pay === "paid" ? "Paid" : "Approved") : "Awaiting approval",
    }))),
    ...requests.flatMap((r) => (r.lines || []).filter((l) => l.itemId === id).map((l) => ({
      key: `rq-${r.id}-${l.id}`, to: `/requests/${r.id}`, no: r.no, kind: "Request",
      party: r.requester?.name || r.dept || "-", date: r.date, l, status: REQUEST_STATUS_LABEL[r.status] || r.status,
    }))),
  ].sort((a, b) => (b.date || "").localeCompare(a.date || "")), [poLines, bills, requests, id, vendorById]);

  if (!item) {
    return (
      <MdDetailPage backLabel="Back to items" onBack={() => navigate("/items")} title="Item not found">
        <MdCard><MdEmpty icon="box" title="This item doesn’t exist" body="It may have been deleted, or the link is wrong."
          action={<button type="button" className="md-btn outline" onClick={() => navigate("/items")}>Back to items</button>} /></MdCard>
      </MdDetailPage>
    );
  }

  if (editing) {
    return <ItemForm item={item} onCancel={() => setParam("edit", null)} onDone={() => setParam("edit", null)} />;
  }

  const stocked = isStocked(item);
  const lifecycle = item.lifecycle || "active";
  const typeMeta = ITEM_TYPES[item.item_type] || ITEM_TYPES.stocked;
  const units = itemUnits(item);
  const st = read(item, inventoryCostingMethod);
  const lock = unitLock(item, st);
  const guard = stockGuard(st);
  const vlist = versionsOf(item.id);
  const auditLog = [...(changeLog[item.id] || []), ...itemAudit(item).slice().reverse()];
  const meta = { actor: user.name };
  const wh = st.locations.includes(searchParams.get("wh")) ? searchParams.get("wh") : "";

  const tabs = [
    { key: "information", label: "Information" },
    { key: "commercial", label: "Commercial" },
    { key: "accounting", label: "Accounting" },
    ...(stocked ? [{ key: "stock", label: "Stock" }] : []),
    { key: "versions", label: "Versions" },
    { key: "audit", label: "Audit Trail" },
  ];
  const activeTab = tabs.some((t) => t.key === tab) ? tab : "information";

  // ── Actions ─────────────────────────────────────────────────────────────
  // Save Item on a Draft = make it live. Opening lines it was saved with
  // become movements now, in the same breath.
  function saveDraftLive() {
    // A draft saved half-done can't go live without a unit — finish it in Edit.
    if (item.item_type !== "service" && !item.primary_unit) {
      flash("Add a primary unit before saving this item.");
      setParam("edit", "1");
      return;
    }
    const waiting = item.opening_draft || [];
    activateItem(item.id, { ...meta, patch: waiting.length ? { opening_draft: null } : {} });
    const je = waiting.length ? recordOpeningLines(item, waiting, user.name) : null;
    flash(`${item.name} is active${je ? ` · opening stock drafted as ${je}` : ""}`);
  }
  function doDeactivate() {
    const res = deactivateItem(item.id, guard, { ...meta, reason: reason.trim() || undefined });
    setModal(null);
    setReason("");
    flash(res.ok ? `${item.name} is inactive` : res.error);
  }
  const deleteBlock = (stocked && st.has_stock !== false && st.state !== "no_record")
    ? (guard.reason || "This item holds stock.")
    : usedIn.length ? `It is on ${usedIn.length} purchase order or request line${usedIn.length === 1 ? "" : "s"}. Make it inactive instead.` : null;
  function doDelete() {
    const res = deleteItem(item.id);
    setModal(null);
    if (res.ok) navigate("/items"); else flash(res.error);
  }

  const actionBar = (
    <MdActionBar note="Edits save a new version. Documents keep the version they copied.">
      {lifecycle === "draft" && (
        <button type="button" className="md-btn danger" onClick={() => setModal("delete")}><MdIcon name="trash" /> Delete</button>
      )}
      {lifecycle === "active" && (
        <button type="button" className="md-btn danger" onClick={() => setModal("inactive")}><MdIcon name="ban" /> Make Inactive</button>
      )}
      <button type="button" className="md-btn outline" onClick={() => setParam("edit", "1")}><MdIcon name="edit" /> Edit</button>
      {lifecycle === "draft" && (
        <button type="button" className="md-btn primary" onClick={saveDraftLive}><MdIcon name="checkCircle" /> Save Item</button>
      )}
      {lifecycle === "inactive" && (
        <button type="button" className="md-btn primary" onClick={() => { reactivateItem(item.id, meta); flash(`${item.name} reactivated`); }}>
          <MdIcon name="restore" /> Reactivate
        </button>
      )}
    </MdActionBar>
  );

  // Name • [warehouse] — production shows the warehouse the row was opened
  // from; here it is a switcher, since one item record spans every warehouse.
  const titleExtra = (
    <>
      {lifecycle !== "active" && <MdLifecyclePill status={lifecycle} />}
      {stocked && st.locations.length > 0 && (
        <span className="it-title-wh">
          <span className="it-dot" />
          <MdIcon name="building" className="md-ic-lg" />
          <select value={wh} onChange={(e) => setParam("wh", e.target.value)} aria-label="Warehouse">
            <option value="">All warehouses</option>
            {st.locations.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </span>
      )}
    </>
  );

  return (
    <MdDetailPage
      backLabel="Back to items"
      onBack={() => navigate("/items")}
      code={item.sku}
      title={item.name}
      titleExtra={titleExtra}
      tabs={tabs}
      activeTab={activeTab}
      onTab={(k) => setParam("tab", k === "information" ? null : k)}
      version={<MdVersion label={vlist[0]?.versionId || "-"} />}
      actionBar={actionBar}
    >
      {!st.reachable && stocked && (
        <MdBanner tone="warning" icon="alert">
          <b>Inventory Sub-Ledger unreachable.</b> Stock figures read “Unavailable”, never 0. Units are locked and Make
          Inactive is blocked, because we can’t confirm this item holds no stock.
        </MdBanner>
      )}
      {lifecycle === "draft" && (
        <MdBanner>
          <b>Draft — not selectable on documents yet.</b> Check its details, then Save Item to make it active.
          {item.opening_draft?.length ? ` Opening stock for ${item.opening_draft.length} warehouse${item.opening_draft.length === 1 ? "" : "s"} is recorded when you do.` : ""}
        </MdBanner>
      )}

      {activeTab === "information" && (
        <>
          <MdCard title="Status & Identity">
            <MdKvGrid
              left={<>
                <MdKv label="Lifecycle Status" help={LIFECYCLE_HELP}><MdLifecyclePill status={lifecycle} /></MdKv>
                <MdKv label="Current Version" mono value={vlist[0]?.versionId} />
                <MdKv label="Item ID (SKU)" mono value={item.sku} />
                <MdKv label="Item Name" value={item.name} />
              </>}
              right={<>
                <MdKv label="Category" help="Decides the General Ledger accounts (Accounting tab)." value={ITEM_CAT_LABELS[item.category] || item.category} />
                <MdKv label="Item Type" help={typeMeta.desc} value={typeMeta.label} />
                <MdKv label="Entity Scope" help="Items belong to the company you're working in." value={COMPANY.legalName} />
                <MdKv label="Description" value={item.description} />
              </>}
            />
          </MdCard>

          <MdCard title="Units of Measure" titleExtra={lock.locked ? <MdPill size="sm"><MdIcon name="lock" size="sm" /> Locked</MdPill> : null}>
            {item.item_type === "service" ? (
              <p className="it-muted">A service has no unit of measure — it isn’t counted, stocked or converted.</p>
            ) : (
              <>
                <MdKvGrid
                  left={<>
                    <MdKv label="Primary Unit" help="The unit stock is counted and valued in." locked={lock.locked} value={unitName(units.primary)} />
                    <MdKv label="Primary Unit Kind" help="Count: whole things only. Measure: decimals allowed." locked={lock.locked}>
                      {units.kind ? <MdPill>{UNIT_KIND_LABELS[units.kind]}</MdPill> : null}
                    </MdKv>
                    <MdKv label="Secondary Unit" help="The smaller unit the primary converts into." locked={lock.locked} value={unitName(units.secondary)} />
                  </>}
                  right={<>
                    <MdKv label="Conversion Type" help="Count: whole-number packaging. Measure: a continuous quantity." locked={lock.locked}>
                      {units.secondary && units.conversionType ? <MdPill>{UNIT_KIND_LABELS[units.conversionType]}</MdPill> : null}
                    </MdKv>
                    <MdKv label="Conversion Ratio" help="How many secondary units make one primary unit." locked={lock.locked} value={units.conversionText} />
                    <MdKv label="Conversion Precision" help="Decimal places a quantity may carry." locked={lock.locked}
                      value={units.secondary ? String(units.precision) : null} />
                  </>}
                />
                <div className="md-card-note">
                  {lock.locked
                    ? lock.reason
                    : lock.provisioning
                      ? "Editable during migration: this Draft's opening balances haven't posted, so nothing depends on these units yet."
                      : stocked ? "Editable while the item holds no stock. Once it does they lock — changing a conversion would change what every recorded quantity meant." : null}
                </div>
              </>
            )}
          </MdCard>
        </>
      )}

      {activeTab === "commercial" && (
        <>
          <MdCard title="Price & Tax Default">
            <MdKvGrid
              left={<>
                <MdKv label="Sales Price Currency"><MdPill>{item.sales_currency || "IDR"}</MdPill></MdKv>
                <MdKv label="Sales Price" help="Pre-fills an invoice line. Blank means the item isn't sold." mono value={money(item.sales_price)} />
              </>}
              right={<>
                <MdKv label="Purchase Price" help="Pre-fills purchase order, bill and request lines. Reference only." mono value={money(item.purchase_price)} />
                <MdKv label="Cost Price" help="Reference cost; pre-fills opening stock. Stock is valued by the Inventory Sub-Ledger." mono value={money(item.cost_price)} />
                <MdKv label="Tax Default" help="Pre-fills the tax on a document line.">
                  {item.tax_code ? <MdPill>{DEFTAX_LABELS[item.tax_code] || item.tax_code}</MdPill> : null}
                </MdKv>
              </>}
            />
            <div className="md-card-note">
              These are copied onto a document line when it’s raised, and the document keeps its own copy — editing them
              here never restates a posted line. None of them values stock.
            </div>
          </MdCard>

          {/* Not in production: where the item is used, so a price change can
              be checked against the documents that copied the old one. */}
          <MdCard title="Used On" sub="Purchase order, bill and request lines that picked this item, newest first. They keep the price they copied.">
            {usedIn.length === 0 ? (
              <p className="it-muted">Not on any purchase order, bill or request yet.</p>
            ) : (
              <table className="md-mini-table">
                <thead>
                  <tr><th>Document</th><th>Type</th><th>Vendor / Requester</th><th>Date</th><th className="num">Qty</th><th className="num">Unit Price (IDR)</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {usedIn.slice(0, 10).map((u) => (
                    <tr key={u.key} className="click" onClick={() => navigate(u.to)}>
                      <td><Link className="it-link mono" to={u.to} onClick={(e) => e.stopPropagation()}>{u.no}</Link></td>
                      <td>{u.kind}</td>
                      <td>{u.party}</td>
                      <td>{formatDate(u.date)}</td>
                      <td className="num">{Number(u.l.qty).toLocaleString("id-ID")} {u.l.unit}</td>
                      <td className="num">{money(u.l.price)}</td>
                      <td>{u.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </MdCard>
        </>
      )}

      {activeTab === "accounting" && (
        <>
          <MdCard title="General Ledger Account Set">
            <MdGlAccountSet
              rows={itemAccounts(item).filter((a) => a.code).map((a) => ({ purpose: a.label, code: a.code, name: a.name }))}
              note={<>These accounts come from the item’s category, not the item itself. Edit them in <Link to="/settings/items">Item Category Settings</Link>.</>}
            />
          </MdCard>
          {/* Kept from the prototype: the company costing method, for reference. */}
          {stocked && (
            <MdCard title="Costing Method">
              <MdKvGrid left={<MdKv label="Method" value={COSTING_METHOD_LABELS[inventoryCostingMethod] || inventoryCostingMethod} />} right={null} />
              <div className="md-card-note">Company-wide, set in Accounting Settings and applied by the Inventory Sub-Ledger. It decides how stock going out is valued.</div>
            </MdCard>
          )}
        </>
      )}

      {activeTab === "stock" && stocked && (
        <StockTab item={item} st={st} wh={wh} unitLabel={units.primaryLabel} onRecord={() => setMoveOpen(true)}
          canRecord={st.reachable && lifecycle === "active"} />
      )}

      {activeTab === "versions" && <VersionsTab vlist={vlist} />}

      {activeTab === "audit" && (
        <MdCard title="Audit Trail">
          {auditLog.length === 0 ? <p className="it-muted">Nothing recorded yet.</p> : (
            <div className="md-timeline">
              {auditLog.map((e, i) => {
                const diffs = (e.changes || []).filter((c) => !Array.isArray(c.from) && !Array.isArray(c.to));
                return (
                  <div className="md-tl-item" key={i}>
                    <span className="md-tl-dot" />
                    <div>
                      <div className="md-tl-title">{AUDIT_TITLE[e.action] || e.action}</div>
                      {diffs.length > 0
                        ? <div className="it-diffs">{diffs.map((c) => <Diff key={c.field} label={VER_FIELD_LABEL[c.field]} from={fieldText(c.field, c.from)} to={fieldText(c.field, c.to)} />)}</div>
                        : e.detail && <div className="md-tl-body">{e.detail}</div>}
                      <div className="md-tl-meta">by {e.actor} · {formatDate(e.date)}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </MdCard>
      )}

      {modal === "inactive" && (
        <MdModal
          title={`Make ${item.name} inactive?`}
          onClose={() => setModal(null)}
          actions={guard.blocked ? (
            <button type="button" className="md-btn outline neutral" onClick={() => setModal(null)}>Close</button>
          ) : (
            <>
              <button type="button" className="md-btn outline neutral" onClick={() => setModal(null)}>Cancel</button>
              <button type="button" className="md-btn danger-solid" onClick={doDeactivate}>Make Inactive</button>
            </>
          )}
        >
          {guard.blocked ? (
            <MdBanner tone="danger" icon="alert">{guard.reason}</MdBanner>
          ) : (
            <>
              <p>It can’t be picked on new purchase orders, bills, requests or invoices, across every warehouse. Documents already raised keep it, and you can reactivate it later.</p>
              <textarea className="md-textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" />
            </>
          )}
        </MdModal>
      )}

      {modal === "delete" && (
        <MdModal
          title={`Delete ${item.name}?`}
          onClose={() => setModal(null)}
          actions={deleteBlock ? (
            <button type="button" className="md-btn outline neutral" onClick={() => setModal(null)}>Close</button>
          ) : (
            <>
              <button type="button" className="md-btn outline neutral" onClick={() => setModal(null)}>Cancel</button>
              <button type="button" className="md-btn danger-solid" onClick={doDelete}>Delete</button>
            </>
          )}
        >
          {deleteBlock
            ? <MdBanner tone="danger" icon="alert">This draft can’t be deleted. {deleteBlock}</MdBanner>
            : <p>The draft and its history are removed. This can’t be undone.</p>}
        </MdModal>
      )}

      {moveOpen && (
        <RecordMovementModal
          item={item}
          onClose={() => setMoveOpen(false)}
          onDone={({ row, je }) => {
            setMoveOpen(false);
            flash(`${row.unit > 0 ? "+" : "−"}${Math.abs(row.unit).toLocaleString("id-ID")} ${units.primaryLabel} at ${row.loc} recorded${je ? ` · ${je} drafted` : ""}`);
          }}
        />
      )}
      {toast && <div className="toast show">{toast}</div>}
    </MdDetailPage>
  );
}

// ── Stock tab ────────────────────────────────────────────────────────────────
// Production "Stock Movements": KPI cards (Stock Value, Opening, In, Out,
// Closing), search + filter, and the movements grouped by day with the JE
// each one drafted. Every figure is the sub-ledger's — a warehouse's balance
// is the sum of its movements, so nothing here can be typed.
function StockTab({ item, st, wh, unitLabel, onRecord, canRecord }) {
  const navigate = useNavigate();
  const jeStatus = useJeStatus();
  const [q, setQ] = useState("");
  const [range, setRange] = useState({ preset: "all", from: "", to: "" });
  const [dir, setDir] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const popRef = useRef(null);
  useEffect(() => {
    if (!filterOpen) return undefined;
    const h = (e) => { if (popRef.current && !popRef.current.contains(e.target)) setFilterOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [filterOpen]);

  const scoped = useMemo(() => (st.movements || []).filter((m) => !wh || m.loc === wh), [st.movements, wh]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return scoped.filter((m) => inRange(m.date, range)
      && (!dir || (dir === "in" ? m.unit > 0 : m.unit < 0))
      && (!s || [m.je, m.note, m.reason, m.loc, ACTION_LABELS[m.action]].some((x) => String(x || "").toLowerCase().includes(s))));
  }, [scoped, range, dir, q]);

  // Opening + In − Out = Closing for the period. Opening-balance movements
  // count as Opening, as production shows them.
  const sum = useMemo(() => {
    const bal = (m) => (wh ? m.loc_balance : m.balance);
    const inPeriod = scoped.filter((m) => inRange(m.date, range));
    const before = range.from ? scoped.find((m) => m.date < range.from) : null;
    let opening = before ? bal(before) : 0, inQ = 0, outQ = 0;
    for (const m of inPeriod) {
      if (m.action === "opening") opening += m.unit;
      else if (m.unit > 0) inQ += m.unit;
      else outQ += -m.unit;
    }
    return { opening, inQ, outQ, closing: opening + inQ - outQ };
  }, [scoped, range, wh]);

  const days = useMemo(() => {
    const g = [];
    for (const m of shown) {
      if (!g.length || g[g.length - 1].date !== m.date) g.push({ date: m.date, rows: [] });
      g[g.length - 1].rows.push(m);
    }
    return g;
  }, [shown]);

  const scopeValue = wh ? st.by_location.find((l) => l.loc === wh)?.value : st.stock_value;
  const n = (v) => Number(v).toLocaleString("id-ID");
  const withUnit = (v) => <>{v} <span className="it-kpi-unit">{unitLabel}</span></>;
  const filterCount = (range.preset !== "all" ? 1 : 0) + (dir ? 1 : 0);
  const draft = (item.lifecycle || "active") === "draft";

  return (
    <MdCard
      title="Stock Movements"
      sub={wh ? `A record of stock entries logged for ${wh}.` : "A record of stock entries logged across every warehouse."}
      actions={(
        <button type="button" className="md-btn primary" onClick={onRecord} disabled={!canRecord}
          title={!canRecord ? (st.reachable ? "Only an active item can move stock." : "The Inventory Sub-Ledger can't be reached.") : undefined}>
          <MdIcon name="plus" /> Record Movement
        </button>
      )}
    >
      {st.state === "unavailable" ? (
        <MdEmpty icon="alert" title="Stock is unavailable"
          body={`The Inventory Sub-Ledger didn’t answer${st.as_of ? ` (last seen ${formatDate(st.as_of)})` : ""}. No figure is shown or guessed — a 0 here would look like a checked number.`} />
      ) : (
        <>
          <MdKpis items={[
            { label: "Stock Value", value: st.state === "known" ? mdIdr(scopeValue ?? 0) : "-", hint: sourceBadge(st) },
            { label: "Opening", value: withUnit(n(sum.opening)) },
            { label: "In", value: withUnit(`+${n(sum.inQ)}`) },
            { label: "Out", value: withUnit(`-${n(sum.outQ)}`) },
            { label: "Closing", value: withUnit(n(sum.closing)) },
          ]} />

          <div className="it-stock-toolbar">
            <label className="md-search">
              <MdIcon name="search" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search journal ID, goods receipt, or delivery order" aria-label="Search movements" />
              {q && <button type="button" className="md-search-x" onClick={() => setQ("")} aria-label="Clear search">×</button>}
            </label>
            <div className="md-pop-wrap" ref={popRef}>
              <button type="button" className={`md-btn outline neutral${filterCount ? " active" : ""}`} onClick={() => setFilterOpen((o) => !o)}>
                <MdIcon name="filter" /> Filter {filterCount > 0 && <span className="md-btn-badge">{filterCount}</span>}
              </button>
              {filterOpen && (
                <div className="md-pop it-stock-pop">
                  <div className="md-pop-hd">Period</div>
                  <div className="it-stock-pop-body"><DateRangeControls range={range} setRange={setRange} /></div>
                  <div className="md-pop-hd">Direction</div>
                  <div className="it-stock-pop-body it-seg">
                    {[["", "All"], ["in", "In"], ["out", "Out"]].map(([k, l]) => (
                      <button key={k || "all"} type="button" className={dir === k ? "on" : ""} onClick={() => setDir(k)}>{l}</button>
                    ))}
                  </div>
                  <div className="md-pop-ft">
                    <button type="button" className="md-link" onClick={() => { setRange({ preset: "all", from: "", to: "" }); setDir(""); }}>Reset filter</button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {scoped.length === 0 ? (
            <MdEmpty icon="box" title="No stock movements yet"
              body={draft
                ? "This item is still a draft. Save it first, and stock movements will start recording once the item is saved."
                : "Once stock is received or issued, every movement is recorded here. “No stock recorded” isn’t the same as zero — nobody has counted it yet."} />
          ) : days.length === 0 ? (
            <MdEmpty title="No movements match" body="Try a different search or period." />
          ) : days.map((d) => (
            <div className="it-day" key={d.date}>
              <div className="it-day-hd">{formatDateEn(d.date).toUpperCase()}</div>
              {d.rows.map((m, i) => {
                const status = jeStatus(m);
                const up = m.unit > 0;
                return (
                  <div className="it-mv" key={m.id || `${d.date}-${i}`}>
                    <span className="it-mv-dot" />
                    <div className="it-mv-main">
                      <div className="it-mv-head">
                        <span className={`it-mv-qty ${up ? "in" : "out"}`}>{up ? "+" : "-"}{n(Math.abs(m.unit))} {unitLabel}</span>
                        {m.je && (
                          <>
                            <span className="it-sep" />
                            <button type="button" className="it-link mono" onClick={() => navigate(`/journal-entry?je=${encodeURIComponent(m.je)}`)}>{m.je}</button>
                            {status && <MdPill size="sm" tone={JE_TONE[status] || "neutral"}>{JE_LABEL[status] || status}</MdPill>}
                          </>
                        )}
                      </div>
                      <div className="it-mv-meta">
                        <span>{m.reason || ACTION_LABELS[m.action] || m.action}</span>
                        {!wh && m.loc && <><span className="it-sep" /><span>{m.loc}</span></>}
                        {m.note && <><span className="it-sep" /><span className="mono">{m.note}</span></>}
                        {m.by && <><span className="it-sep" /><span>{m.by}</span></>}
                      </div>
                    </div>
                    <div className="it-mv-right">
                      <div className="it-mv-bal">{n(wh ? m.loc_balance : m.balance)}</div>
                      <div className={`it-mv-val ${m.value >= 0 ? "in" : "out"}`}>{m.value >= 0 ? "+" : "-"} {mdIdr(Math.abs(Math.round(m.value)))}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
          <div className="md-card-note">
            <button type="button" onClick={() => navigate(`/inventory?item=${item.id}`)}>Open in Inventory Sub-Ledger</button> — every item’s movements in one ledger.
          </div>
        </>
      )}
    </MdCard>
  );
}

// ── Versions tab ─────────────────────────────────────────────────────────────
// Production: one card per version, newest first — "N changes from <prev> ·
// Last updated", the old → new values, and "Show more" for the full frozen
// snapshot. A document copies from a version, which is what makes an edit safe.
function VersionsTab({ vlist }) {
  const [open, setOpen] = useState(() => new Set(vlist[0] ? [vlist[0].versionId] : []));
  const [snap, setSnap] = useState(() => new Set());
  const flip = (setter, k) => setter((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  if (!vlist.length) return <MdCard><p className="it-muted">No versions recorded.</p></MdCard>;
  return vlist.map((ver, i) => {
    const prev = vlist[i + 1];
    const isOpen = open.has(ver.versionId);
    const initial = !prev;
    const fields = prev ? Object.keys(VER_FIELD_LABEL).filter((k) => JSON.stringify(prev.data?.[k] ?? null) !== JSON.stringify(ver.data?.[k] ?? null)) : [];
    return (
      <section className="md-card it-ver" key={ver.versionId}>
        <button type="button" className="it-ver-head" onClick={() => flip(setOpen, ver.versionId)} aria-expanded={isOpen}>
          <span className="mono it-ver-id">{ver.versionId}</span>
          {i === 0 && <MdPill tone="success" size="sm">Current</MdPill>}
          {initial && <MdPill size="sm">Initial Version</MdPill>}
          <MdIcon name={isOpen ? "chevronUp" : "chevron"} className="md-ic-lg it-ver-chev" />
        </button>
        <div className="it-ver-sub">
          {!initial && <>{fields.length} change{fields.length === 1 ? "" : "s"} <span className="it-muted">from <span className="mono">{prev.versionId}</span></span><span className="it-sep" /></>}
          Last updated {formatDate(ver.at)}<span className="it-sep" />by {ver.by}
          {ver.reason && <><span className="it-sep" />{ver.reason}</>}
        </div>
        {isOpen && (
          <>
            {fields.length > 0 && (
              <div className="it-diffs">
                {fields.map((k) => <Diff key={k} label={VER_FIELD_LABEL[k]} from={fieldText(k, prev.data?.[k])} to={fieldText(k, ver.data?.[k])} />)}
              </div>
            )}
            <button type="button" className="md-link it-add" onClick={() => flip(setSnap, ver.versionId)}>
              {snap.has(ver.versionId) ? "Show less" : "Show more"} <MdIcon name={snap.has(ver.versionId) ? "chevronUp" : "chevron"} size="sm" />
            </button>
            {snap.has(ver.versionId) && <VersionSnapshot data={ver.data || {}} versionId={ver.versionId} />}
          </>
        )}
      </section>
    );
  });
}

// The frozen MASTER record. Quantities and stock value are absent on purpose:
// they belong to the sub-ledger, and freezing them here would imply this
// module decides them.
function VersionSnapshot({ data: d, versionId }) {
  const accounts = itemAccounts({ category: d.category }).filter((a) => a.code);
  return (
    <div className="it-snap">
      <div className="md-subbox">
        <div className="md-subbox-title">Status & Identity</div>
        <MdKvGrid
          left={<>
            <MdKv label="Lifecycle Status"><MdLifecyclePill status={d.lifecycle || "active"} /></MdKv>
            <MdKv label="Version" mono value={versionId} />
            <MdKv label="Item ID (SKU)" mono value={d.sku} />
            <MdKv label="Item Name" value={d.name} />
          </>}
          right={<>
            <MdKv label="Category" value={ITEM_CAT_LABELS[d.category] || d.category} />
            <MdKv label="Item Type" value={ITEM_TYPES[d.item_type]?.label} />
            <MdKv label="Entity Scope" value={COMPANY.legalName} />
            <MdKv label="Description" value={d.description} />
          </>}
        />
      </div>
      {d.item_type !== "service" && (
        <div className="md-subbox">
          <div className="md-subbox-title">Units of Measure</div>
          <MdKvGrid
            left={<>
              <MdKv label="Primary Unit" value={unitName(d.primary_unit)} />
              <MdKv label="Primary Unit Kind" value={UNIT_KIND_LABELS[d.unit_kind]} />
              <MdKv label="Secondary Unit" value={unitName(d.secondary_unit)} />
            </>}
            right={<>
              <MdKv label="Conversion Type" value={d.secondary_unit ? UNIT_KIND_LABELS[d.conversion_type] : null} />
              <MdKv label="Conversion Ratio" value={d.conversion_ratio && d.secondary_unit ? `1 ${unitName(d.primary_unit)} = ${Number(d.conversion_ratio).toLocaleString("id-ID")} ${unitName(d.secondary_unit)}` : null} />
              <MdKv label="Conversion Precision" value={d.secondary_unit ? String(d.precision ?? 0) : null} />
            </>}
          />
        </div>
      )}
      <div className="md-subbox">
        <div className="md-subbox-title">Price & Tax Default</div>
        <MdKvGrid
          left={<>
            <MdKv label="Sales Price Currency"><MdPill>{d.sales_currency || "IDR"}</MdPill></MdKv>
            <MdKv label="Sales Price" mono value={money(d.sales_price)} />
          </>}
          right={<>
            <MdKv label="Purchase Price" mono value={money(d.purchase_price)} />
            <MdKv label="Cost Price" mono value={money(d.cost_price)} />
            <MdKv label="Tax Default">{d.tax_code ? <MdPill>{DEFTAX_LABELS[d.tax_code] || d.tax_code}</MdPill> : null}</MdKv>
          </>}
        />
      </div>
      <div className="md-subbox">
        <div className="md-subbox-title">General Ledger Account Set</div>
        <MdGlAccountSet rows={accounts.map((a) => ({ purpose: a.label, code: a.code, name: a.name }))} />
      </div>
    </div>
  );
}
