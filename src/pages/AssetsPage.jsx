import { useState, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAssets } from "../state/AssetsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import {
  TYPE_LABELS, TYPE_ORDER, BOOK_STATUS_ORDER, BOOK_STATUS_BY_TYPE, BOOK_STATUS_LABELS, bookStatusShort, bookStatusLabel,
  OPERATIONAL_ORDER, OPERATIONAL_META, operationalStatesForType, METHOD_LABELS, METHOD_ORDER,
  statusConflicts, categoryLabel, journalLines, buildFiscalSchedule, FISCAL_GROUPS,
} from "../lib/fixedAssets";
import { ASSET_CATEGORIES } from "../data/seed/fixedAssets";
import { formatDateEn } from "../lib/format";
import { TODAY } from "../lib/clock";
import { downloadXlsx } from "../lib/xlsxExport";
import {
  MdListPage, MdToolbar, MdKebab, MdEmpty, MdPager, MdFooter, MdFilterDrawer, MdModal,
  MdLifecyclePill, MdPill, MdIcon, mdIdr, usePaged,
} from "../components/MasterData";
import "./assets.css";

// ── Asset Register — the list ───────────────────────────────────────────────
// Rebuilt to the production Figma "Master Data" › Asset Register List (12 Dec
// 2026) on the shared Master Data kit: lifecycle tabs (All / Active /
// Inactive / Draft), search + Filter drawer + Sort, a table with both status
// columns production shows (book status and lifecycle), row kebab, and the
// dark footer with the page's book-value subtotal and the exports.
//
// One register for fixed assets, prepaids and intangibles — one schedule
// engine (lib/fixedAssets.js) behind all three. Book value is the only
// figure this screen computes and it comes straight from the schedule, never
// from a formula over the row.
//
// Kept from the prototype, which production lacks: the warning mark on a row
// whose floor status and book status disagree (statusConflicts), so the
// contradiction is visible before anyone opens the asset.

// ── Shared bits (the detail page reuses these) ──────────────────────────────

const BOOK_TONE = {
  under_construction: "warning",
  in_service: "success",
  fully_depreciated: "info",
  held_for_sale: "neutral",
  disposed: "danger",
};
export function BookStatusPill({ asset }) {
  if (!asset?.book_status || asset.lifecycle === "draft") return <span className="muted">-</span>;
  return <MdPill tone={BOOK_TONE[asset.book_status] || "neutral"} title={bookStatusLabel(asset)}>{bookStatusShort(asset)}</MdPill>;
}

// Production names the schedule by what it does: a fixed asset depreciates,
// a prepaid or an intangible amortises.
export const boardWord = (type) => (type === "fixed_asset" ? "Depreciation" : "Amortization");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const periodLabel = (ym) => (ym ? `${MONTHS[parseInt(ym.slice(5, 7), 10) - 1]} ${ym.slice(0, 4)}` : "-");

function pickPeriods({ mode, period, from, to }) {
  if (mode === "single") return (p) => p === period;
  if (mode === "range") return (p) => (!from || p >= from) && (!to || p <= to);
  return () => true;
}

// Depreciation/Amortization Board export — each period with its journal
// (debit expense, credit accumulated), as production's export dialog says.
function exportDepreciation(assets, read, closedThrough, opts) {
  const keep = pickPeriods(opts);
  const rows = [["Asset ID", "Asset Name", "Type", "Period", "Charge (IDR)", "Accumulated (IDR)", "Book Value (IDR)", "Status", "Debit", "Credit"].map((v) => ({ v, s: "head" }))];
  for (const a of assets) {
    for (const row of read(a)?.schedule || []) {
      if (!keep(row.period)) continue;
      const line = journalLines(a, { ...row, valueAdjustment: 0 })[0];
      rows.push([
        a.asset_tag, a.name, TYPE_LABELS[a.type], periodLabel(row.period),
        { v: row.charge, s: "num" }, { v: row.accumulated, s: "num" }, { v: row.bookValue, s: "num" },
        row.held ? "Held for sale" : row.period <= closedThrough ? "Posted" : "Scheduled",
        line?.debit ? `${line.debit.code} ${line.debit.name}` : "", line?.credit ? `${line.credit.code} ${line.credit.name}` : "",
      ]);
    }
  }
  downloadXlsx(`asset-${opts.single ? assets[0].asset_tag.toLowerCase() + "-" : ""}depreciation-board.xlsx`, {
    sheet: "Depreciation Board", rows, widths: [14, 32, 12, 12, 18, 18, 18, 12, 32, 32], freeze: 1, filter: 1,
  });
}

function exportFiscal(assets, opts) {
  const keep = pickPeriods(opts);
  const rows = [["Asset ID", "Asset Name", "Fiscal Group (PMK)", "Tax Year", "Month", "Period End", "Fiscal Depreciation (IDR)", "Cumulative Depreciation (IDR)", "Fiscal NBV (IDR)"].map((v) => ({ v, s: "head" }))];
  for (const a of assets) {
    for (const r of buildFiscalSchedule(a).rows) {
      if (!keep(r.period)) continue;
      rows.push([
        a.asset_tag, a.name, FISCAL_GROUPS[a.fiscal?.group]?.label || "", r.taxYear, r.month, { v: r.periodEnd, s: "date" },
        { v: r.charge, s: "num" }, { v: r.accumulated, s: "num" }, { v: r.nbv, s: "num" },
      ]);
    }
  }
  downloadXlsx(`asset-${opts.single ? assets[0].asset_tag.toLowerCase() + "-" : ""}fiscal-board.xlsx`, {
    sheet: "Fiscal Board", rows, widths: [14, 32, 26, 10, 8, 12, 22, 24, 20], freeze: 1, filter: 1,
  });
}

/** Production "Export Depreciation/Amortization Board" / "Export Fiscal Board"
 *  dialog: the assets chosen, then All periods / Single period / Range. */
export function ExportBoardModal({ kind, assets, onClose, onDone }) {
  const { read, closedThrough } = useAssets();
  const periods = useMemo(() => {
    const set = new Set();
    for (const a of assets) {
      const list = kind === "fiscal" ? buildFiscalSchedule(a).rows : read(a)?.schedule || [];
      for (const r of list) set.add(r.period);
    }
    return [...set].sort();
  }, [assets, kind, read]);
  const [mode, setMode] = useState("all");
  const [period, setPeriod] = useState(() => periods.filter((p) => p <= (closedThrough || "")).slice(-1)[0] || periods[0] || "");
  const [from, setFrom] = useState(periods[0] || "");
  const [to, setTo] = useState(periods[periods.length - 1] || "");
  const title = kind === "fiscal" ? "Export Fiscal Board" : "Export Depreciation/Amortization Board";
  const run = () => {
    const opts = { mode, period, from, to, single: assets.length === 1 };
    if (kind === "fiscal") exportFiscal(assets, opts); else exportDepreciation(assets, read, closedThrough, opts);
    onDone?.(`${title.replace("Export ", "")} exported`);
    onClose();
  };
  return (
    <MdModal title={title} onClose={onClose} actions={<>
      <button type="button" className="md-btn outline neutral" onClick={onClose}>Cancel</button>
      <button type="button" className="md-btn primary" disabled={!periods.length} onClick={run}><MdIcon name="download" /> {title}</button>
    </>}>
      <p>
        {kind === "fiscal"
          ? "Export the fiscal depreciation for the selected assets, per PMK asset group, for the fiscal correction and the tax return."
          : "Export the depreciation/amortization schedule for the selected assets, each period with its journal (debit expense, credit accumulated depreciation/amortization)."}
      </p>
      <div className="as-modal-fld">
        <div className="md-label">Asset Register Selected</div>
        <div className="as-chips">{assets.map((a) => <MdPill key={a.id} tone="info" size="sm">{a.name}</MdPill>)}</div>
      </div>
      {!periods.length ? (
        <div className="as-modal-fld"><span className="md-hint">None of the selected assets has a {kind === "fiscal" ? "fiscal board" : "schedule"} yet, so there is nothing to export.</span></div>
      ) : (
        <>
          <div className="as-modal-fld">
            <label className="md-label" htmlFor="as-exp-mode">Periods to Export</label>
            <select id="as-exp-mode" className="md-select" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="all">All periods</option>
              <option value="single">Single period</option>
              <option value="range">Range</option>
            </select>
          </div>
          {mode === "single" && (
            <div className="as-modal-fld">
              <label className="md-label" htmlFor="as-exp-p">Period</label>
              <select id="as-exp-p" className="md-select" value={period} onChange={(e) => setPeriod(e.target.value)}>
                {periods.map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
              </select>
            </div>
          )}
          {mode === "range" && (
            <div className="as-modal-fld as-two">
              <div>
                <label className="md-label" htmlFor="as-exp-from">From</label>
                <select id="as-exp-from" className="md-select" value={from} onChange={(e) => setFrom(e.target.value)}>
                  {periods.map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
                </select>
              </div>
              <div>
                <label className="md-label" htmlFor="as-exp-to">To</label>
                <select id="as-exp-to" className="md-select" value={to} onChange={(e) => setTo(e.target.value)}>
                  {periods.filter((p) => p >= from).map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
                </select>
              </div>
            </div>
          )}
        </>
      )}
    </MdModal>
  );
}

/** Production "Make this asset inactive?" — a reason is required. */
export function MakeInactiveModal({ asset, onClose, onConfirm }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const submit = () => {
    const res = onConfirm(reason.trim());
    if (res && !res.ok) { setError(res.error); return; }
    onClose();
  };
  return (
    <MdModal title="Make this asset inactive?" onClose={onClose} actions={<>
      <button type="button" className="md-btn outline neutral" onClick={onClose}>Cancel</button>
      <button type="button" className="md-btn danger-solid" disabled={!reason.trim()} onClick={submit}>Make Inactive</button>
    </>}>
      <p>
        Once it&apos;s inactivated, {asset.name} leaves the working register. No value moves and no journal is
        written; documents already created stay unchanged, and you can reactivate it anytime.
      </p>
      <label className="md-label" htmlFor="as-inact-reason">Reason For Inactivating</label>
      <textarea id="as-inact-reason" className="md-textarea" maxLength={300} value={reason}
        onChange={(e) => setReason(e.target.value)} placeholder="Put a reason for inactivating..." style={{ marginTop: 6 }} />
      <div className="md-counter">{reason.length}/300</div>
      {error && <div className="md-err" style={{ marginTop: 6 }}>{error}</div>}
    </MdModal>
  );
}

/** Bottom-centre toast (production "Asset reactivated", "Preparing your document"). */
export function AssetToast({ toast }) {
  if (!toast) return null;
  return (
    <div className={`as-toast${toast.tone === "danger" ? " danger" : ""}`} role="status">
      <MdIcon name={toast.tone === "danger" ? "alert" : "checkCircle"} className="md-ic-lg" />
      <div>
        <div className="as-toast-title">{toast.title}</div>
        {toast.body && <div className="as-toast-body">{toast.body}</div>}
      </div>
    </div>
  );
}
export function useAssetToast() {
  const [toast, setToast] = useState(null);
  const timer = useRef(null);
  const flash = (title, body, tone) => {
    setToast({ title, body, tone });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 2800);
  };
  return [toast, flash];
}

// ── The list ────────────────────────────────────────────────────────────────

const TABS = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "inactive", label: "Inactive" },
  { key: "draft", label: "Draft" },
];

const SORTS = [
  { key: "name_asc", label: "Name A-Z" },
  { key: "name_desc", label: "Name Z-A" },
  { key: "id_asc", label: "Asset ID" },
  { key: "service_desc", label: "In service date (newest)" },
  { key: "service_asc", label: "In service date (oldest)" },
  { key: "value_desc", label: "Original value (highest)" },
  { key: "book_desc", label: "Book value (highest)" },
];

const EMPTY_FILTERS = {
  types: [], categories: [], serviceFrom: "", serviceTo: "",
  amountOn: "original", amountMin: "", amountMax: "",
  book: [], operational: [], methods: [],
};
const countFilters = (f) =>
  f.types.length + f.categories.length + f.book.length + f.operational.length + f.methods.length
  + (f.serviceFrom || f.serviceTo ? 1 : 0) + (f.amountMin !== "" || f.amountMax !== "" ? 1 : 0);

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => { const d = new Date(TODAY); d.setDate(d.getDate() - n); return iso(d); };

function Chips({ options, value, onChange }) {
  const set = new Set(value);
  const toggle = (v) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); onChange([...n]); };
  return (
    <div className="as-chips">
      {options.map((o) => (
        <button key={o.value} type="button" className={`as-chip${set.has(o.value) ? " on" : ""}`} aria-pressed={set.has(o.value)} onClick={() => toggle(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// Production's filter drawer is chip groups, draft-then-apply. Category,
// book status and operational status are scoped by the type chosen ("Select
// the type first"), because their vocabularies differ per type.
function FilterDrawer({ value, onApply, onClose }) {
  const [d, setD] = useState(value);
  const set = (patch) => setD((x) => ({ ...x, ...patch }));
  const types = d.types;
  const scoped = types.length > 0;
  const catOpts = Object.entries(ASSET_CATEGORIES).filter(([, c]) => types.includes(c.type)).map(([k, c]) => ({ value: k, label: c.label }));
  const opTypes = types.filter((t) => t !== "prepaid");
  // Only the statuses the chosen types can hold, in that type's words when
  // there is just one (a prepaid is "Releasing", not "In service").
  const bookOpts = BOOK_STATUS_ORDER.filter((k) => types.some((t) => BOOK_STATUS_BY_TYPE[t]?.[k]))
    .map((k) => ({ value: k, label: types.length === 1 ? BOOK_STATUS_BY_TYPE[types[0]][k] : BOOK_STATUS_LABELS[k] }));
  const opOpts = OPERATIONAL_ORDER.filter((k) => opTypes.some((t) => operationalStatesForType(t).includes(k)))
    .map((k) => ({ value: k, label: OPERATIONAL_META[k].label }));
  return (
    <MdFilterDrawer onClose={onClose} onReset={() => setD(EMPTY_FILTERS)} onApply={() => { onApply(d); onClose(); }}>
      <div className="md-drawer-group">
        <h3>Type</h3>
        <Chips options={TYPE_ORDER.map((t) => ({ value: t, label: TYPE_LABELS[t] }))} value={d.types}
          onChange={(v) => set({ types: v, categories: d.categories.filter((c) => v.includes(ASSET_CATEGORIES[c]?.type)) })} />
      </div>
      <div className="md-drawer-group">
        <h3>Category</h3>
        {scoped ? <Chips options={catOpts} value={d.categories} onChange={(v) => set({ categories: v })} />
          : <div className="md-hint">Select the type first to select a category.</div>}
      </div>
      <div className="md-drawer-group">
        <h3>In Service Date</h3>
        <div className="as-range">
          <input type="date" className="md-input" value={d.serviceFrom} onChange={(e) => set({ serviceFrom: e.target.value })} aria-label="In service from" />
          <span>-</span>
          <input type="date" className="md-input" value={d.serviceTo} onChange={(e) => set({ serviceTo: e.target.value })} aria-label="In service to" />
        </div>
        <div className="as-chips" style={{ marginTop: 8 }}>
          <button type="button" className="as-chip sm" onClick={() => set({ serviceFrom: iso(TODAY), serviceTo: iso(TODAY) })}>Today</button>
          <button type="button" className="as-chip sm" onClick={() => set({ serviceFrom: daysAgo(7), serviceTo: iso(TODAY) })}>Last 7 Days</button>
          <button type="button" className="as-chip sm" onClick={() => set({ serviceFrom: daysAgo(30), serviceTo: iso(TODAY) })}>Last 30 Days</button>
        </div>
      </div>
      <div className="md-drawer-group">
        <div className="as-group-head">
          <h3>Amount Range</h3>
          <div className="as-seg" role="radiogroup" aria-label="Amount range applies to">
            {[["original", "Original Value"], ["book", "Book Value"]].map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={d.amountOn === k} className={d.amountOn === k ? "on" : ""} onClick={() => set({ amountOn: k })}>{l}</button>
            ))}
          </div>
        </div>
        <div className="as-range">
          <input className="md-input mono" inputMode="numeric" placeholder="000" value={d.amountMin} onChange={(e) => set({ amountMin: e.target.value.replace(/[^0-9]/g, "") })} aria-label="Minimum amount" />
          <span>-</span>
          <input className="md-input mono" inputMode="numeric" placeholder="000" value={d.amountMax} onChange={(e) => set({ amountMax: e.target.value.replace(/[^0-9]/g, "") })} aria-label="Maximum amount" />
        </div>
      </div>
      <div className="md-drawer-group">
        <h3>Book Status</h3>
        {scoped ? <Chips options={bookOpts} value={d.book} onChange={(v) => set({ book: v })} />
          : <div className="md-hint">Select the type first to select a book status.</div>}
      </div>
      <div className="md-drawer-group">
        <h3>Operational Status</h3>
        {opTypes.length ? <Chips options={opOpts} value={d.operational} onChange={(v) => set({ operational: v })} />
          : <div className="md-hint">{scoped ? "A prepaid has no operational status." : "Select the type first to select an operational status."}</div>}
      </div>
      <div className="md-drawer-group">
        <h3>Method</h3>
        <Chips options={METHOD_ORDER.map((k) => ({ value: k, label: METHOD_LABELS[k] }))} value={d.methods} onChange={(v) => set({ methods: v })} />
      </div>
    </MdFilterDrawer>
  );
}

export default function AssetsPage() {
  const navigate = useNavigate();
  const { assets, read, deactivateAsset, reactivateAsset, deactivateGuard } = useAssets();
  const { user } = useCurrentUser();
  const [tab, setTab] = useState("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("name_asc");
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [exporting, setExporting] = useState(null); // { kind, assets }
  const [inactivating, setInactivating] = useState(null);
  const [toast, flash] = useAssetToast();

  const reads = useMemo(() => Object.fromEntries(assets.map((a) => [a.id, read(a)])), [assets, read]);
  // A draft has no schedule; its figures are the ones typed, nothing more.
  const bookValue = (a) => (a.lifecycle === "draft" ? null : reads[a.id]?.book_value ?? null);
  const accumulated = (a) => {
    const r = reads[a.id];
    if (!r || a.lifecycle === "draft" || r.not_in_service || r.not_depreciated || r.never_ran) return null;
    return r.accumulated;
  };

  const counts = useMemo(() => {
    const c = { all: assets.length, active: 0, inactive: 0, draft: 0 };
    for (const a of assets) if (c[a.lifecycle] != null) c[a.lifecycle] += 1;
    return c;
  }, [assets]);

  const q = search.trim().toLowerCase();
  const rows = useMemo(() => {
    const f = filters;
    const min = f.amountMin === "" ? null : Number(f.amountMin);
    const max = f.amountMax === "" ? null : Number(f.amountMax);
    const list = assets.filter((a) => {
      if (tab !== "all" && a.lifecycle !== tab) return false;
      if (q && ![a.name, a.asset_tag, TYPE_LABELS[a.type], categoryLabel(a.category)].some((s) => String(s || "").toLowerCase().includes(q))) return false;
      if (f.types.length && !f.types.includes(a.type)) return false;
      if (f.categories.length && !f.categories.includes(a.category)) return false;
      if (f.book.length && !f.book.includes(a.book_status)) return false;
      if (f.operational.length && !f.operational.includes(a.operational_status)) return false;
      if (f.methods.length && !f.methods.includes(a.method)) return false;
      if ((f.serviceFrom || f.serviceTo) && (!a.service_date || (f.serviceFrom && a.service_date < f.serviceFrom) || (f.serviceTo && a.service_date > f.serviceTo))) return false;
      if (min != null || max != null) {
        const v = f.amountOn === "book" ? bookValue(a) : a.first_value;
        if (v == null || (min != null && v < min) || (max != null && v > max)) return false;
      }
      return true;
    });
    const by = {
      name_asc: (a, b) => a.name.localeCompare(b.name),
      name_desc: (a, b) => b.name.localeCompare(a.name),
      id_asc: (a, b) => a.asset_tag.localeCompare(b.asset_tag),
      service_desc: (a, b) => String(b.service_date || "").localeCompare(String(a.service_date || "")),
      service_asc: (a, b) => String(a.service_date || "9999").localeCompare(String(b.service_date || "9999")),
      value_desc: (a, b) => (b.first_value || 0) - (a.first_value || 0),
      book_desc: (a, b) => (bookValue(b) ?? -1) - (bookValue(a) ?? -1),
    }[sort];
    return list.sort(by);
  }, [assets, tab, q, filters, sort, reads]); // eslint-disable-line react-hooks/exhaustive-deps

  const { page, setPage, pageCount, pageRows, pageSize, total } = usePaged(rows, 20);
  const filterCount = countFilters(filters);

  const selectedAssets = assets.filter((a) => selected.has(a.id));
  const toggle = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOnPage = pageRows.length > 0 && pageRows.every((a) => selected.has(a.id));
  const togglePage = () => setSelected((s) => {
    const n = new Set(s);
    if (allOnPage) pageRows.forEach((a) => n.delete(a.id)); else pageRows.forEach((a) => n.add(a.id));
    return n;
  });

  const subtotalOf = (list) => list.reduce((s, a) => s + (bookValue(a) || 0), 0);
  const subtotal = selected.size
    ? { label: "Book value subtotal selected", value: mdIdr(subtotalOf(selectedAssets)) }
    : { label: "Book value subtotal page", value: mdIdr(subtotalOf(pageRows)) };

  function exportVisible(list, name) {
    const head = ["Asset ID", "Asset Name", "Type", "Category", "In Service Date", "Location", "Original Value (IDR)", "Accumulated (IDR)", "Book Value (IDR)", "Book Status", "Lifecycle Status"];
    const body = list.map((a) => [
      a.asset_tag, a.name, TYPE_LABELS[a.type], categoryLabel(a.category),
      a.service_date ? { v: a.service_date, s: "date" } : "", a.location || "",
      { v: a.first_value, s: "num" }, { v: accumulated(a), s: "num" }, { v: bookValue(a), s: "num" },
      a.lifecycle === "draft" ? "" : bookStatusShort(a), a.lifecycle.charAt(0).toUpperCase() + a.lifecycle.slice(1),
    ]);
    downloadXlsx(name, { sheet: "Asset Register", rows: [head.map((v) => ({ v, s: "head" })), ...body], widths: [14, 34, 12, 20, 14, 14, 20, 20, 20, 18, 14], freeze: 1, filter: 1 });
    flash("Export ready", `${list.length} ${list.length === 1 ? "asset" : "assets"} exported to Excel.`);
  }

  const reset = () => { setSearch(""); setFilters(EMPTY_FILTERS); };
  const empty = rows.length === 0;
  const emptyState = counts[tab] === 0 ? (
    <MdEmpty icon="box" title={tab === "all" ? "No assets yet" : `No ${tab} assets`}
      body="Assets, prepaids and intangibles you register — or capitalise from a bill — show up here."
      action={tab === "all" || tab === "draft" ? <button type="button" className="md-btn primary" onClick={() => navigate("/assets/new")}><MdIcon name="plus" /> Create New Asset</button> : null} />
  ) : filterCount ? (
    <MdEmpty icon="filter" title="No assets match these filters" body="Try removing a filter or widening the date and amount ranges."
      action={<button type="button" className="md-btn outline neutral" onClick={reset}>Reset filter</button>} />
  ) : (
    <MdEmpty icon="search" title="No assets found" body={`Nothing matches “${search}”. Try a different name, Asset ID, type or category.`}
      action={<button type="button" className="md-btn outline neutral" onClick={() => setSearch("")}>Clear search</button>} />
  );

  return (
    <MdListPage
      title="Asset Register"
      subtitle="Manage your assets, prepaids and intangibles. Keep their details up to date."
      actions={<button type="button" className="md-btn primary lg" onClick={() => navigate("/assets/new")}><MdIcon name="plus" /> Create New Asset</button>}
      tabs={TABS.map((t) => ({ ...t, count: counts[t.key] }))}
      activeTab={tab}
      onTab={(k) => { setTab(k); setPage(1); }}
      footer={(
        <MdFooter selected={selected.size} onClear={() => setSelected(new Set())} showing={rows.length} noun="asset" subtotal={subtotal}>
          {selected.size > 0 ? (
            <>
              <button type="button" className="md-footer-btn" onClick={() => setExporting({ kind: "depreciation", assets: selectedAssets })}><MdIcon name="download" size="sm" /> Export Depr./Amort. Board</button>
              <button type="button" className="md-footer-btn" onClick={() => setExporting({ kind: "fiscal", assets: selectedAssets })}><MdIcon name="download" size="sm" /> Export Fiscal Board</button>
              <button type="button" className="md-footer-btn" onClick={() => exportVisible(selectedAssets, "asset-register-selected.xlsx")}><MdIcon name="download" size="sm" /> Export {selected.size} Selected</button>
            </>
          ) : (
            <button type="button" className="md-footer-btn" disabled={empty} onClick={() => exportVisible(rows, "asset-register.xlsx")}><MdIcon name="download" size="sm" /> Export Visible</button>
          )}
        </MdFooter>
      )}
    >
      <MdToolbar
        search={search} onSearch={(v) => { setSearch(v); setPage(1); }}
        placeholder="Search asset name, Asset ID, type, or category"
        filterCount={filterCount} onFilter={() => setFilterOpen(true)}
        sort={sort} sortOptions={SORTS} onSort={setSort}
      />
      <div className="md-table-card">
        {empty ? emptyState : (
          <>
            <div className="md-table-scroll">
              <table className="md-table as-list">
                <thead>
                  <tr>
                    <th className="chk"><input type="checkbox" className="md-check" checked={allOnPage} onChange={togglePage} aria-label="Select all on this page" /></th>
                    <th>Asset ID</th>
                    <th>Asset Name</th>
                    <th>Type</th>
                    <th>Category</th>
                    <th>In Service Date</th>
                    <th>Location</th>
                    <th className="num">Original Value (IDR)</th>
                    <th className="num">Accumulated (IDR)</th>
                    <th className="num">Book Value (IDR)</th>
                    <th>Book Status</th>
                    <th>Lifecycle Status</th>
                    <th className="act">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((a) => {
                    const conflicts = statusConflicts(a);
                    const guard = a.lifecycle === "active" ? deactivateGuard(a) : null;
                    const acc = accumulated(a);
                    const bv = bookValue(a);
                    return (
                      <tr key={a.id} className={selected.has(a.id) ? "selected" : ""} onClick={() => navigate(`/assets/${a.id}`)}>
                        <td className="chk" onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" className="md-check" checked={selected.has(a.id)} onChange={() => toggle(a.id)} aria-label={`Select ${a.name}`} />
                        </td>
                        <td className="code">{a.asset_tag}</td>
                        <td>
                          <div className="as-name">
                            <span title={a.name}>{a.name}</span>
                            {conflicts.length > 0 && (
                              <span className="as-conflict" title={`${conflicts[0].title} — ${conflicts[0].detail}`} aria-label={conflicts[0].title}>
                                <MdIcon name="alert" size="sm" />
                              </span>
                            )}
                          </div>
                        </td>
                        <td>{TYPE_LABELS[a.type]}</td>
                        <td><span className="as-ellip" title={categoryLabel(a.category)}>{a.category ? categoryLabel(a.category) : <span className="muted">-</span>}</span></td>
                        <td className="as-nowrap">{a.service_date ? formatDateEn(a.service_date) : <span className="muted">-</span>}</td>
                        <td>{a.location || <span className="muted">-</span>}</td>
                        <td className="num">{mdIdr(a.first_value, { currency: "" })}</td>
                        <td className="num">{acc == null ? <span className="muted">-</span> : mdIdr(acc, { currency: "" })}</td>
                        <td className="num">{bv == null ? <span className="muted">-</span> : mdIdr(bv, { currency: "" })}</td>
                        <td><BookStatusPill asset={a} /></td>
                        <td><MdLifecyclePill status={a.lifecycle} /></td>
                        <td className="act" onClick={(e) => e.stopPropagation()}>
                          <MdKebab items={[
                            { label: "View Detail", onClick: () => navigate(`/assets/${a.id}`) },
                            { label: "Edit", onClick: () => navigate(`/assets/${a.id}?edit=1`) },
                            a.lifecycle !== "draft" && { label: `Export ${boardWord(a.type)} Board`, onClick: () => setExporting({ kind: "depreciation", assets: [a] }) },
                            a.lifecycle !== "draft" && a.fiscal?.group && { label: "Export Fiscal Board", onClick: () => setExporting({ kind: "fiscal", assets: [a] }) },
                            a.lifecycle === "active" && "sep",
                            a.lifecycle === "active" && {
                              label: "Make Inactive", danger: true, disabled: guard?.blocked, title: guard?.blocked ? guard.reason : undefined,
                              onClick: () => setInactivating(a),
                            },
                            a.lifecycle === "inactive" && "sep",
                            a.lifecycle === "inactive" && {
                              label: "Reactivate",
                              onClick: () => {
                                const res = reactivateAsset(a.id, { actor: user.name });
                                if (res?.ok) flash("Asset reactivated", `${a.name} is back in the working register.`);
                                else flash("Couldn't reactivate", res?.error, "danger");
                              },
                            },
                          ]} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <MdPager page={page} pageCount={pageCount} onPage={setPage} total={total} pageSize={pageSize} />
          </>
        )}
      </div>

      {filterOpen && <FilterDrawer value={filters} onApply={(f) => { setFilters(f); setPage(1); }} onClose={() => setFilterOpen(false)} />}
      {exporting && <ExportBoardModal kind={exporting.kind} assets={exporting.assets} onClose={() => setExporting(null)} onDone={(m) => flash(m, "Your file is downloading.")} />}
      {inactivating && (
        <MakeInactiveModal asset={inactivating} onClose={() => setInactivating(null)} onConfirm={(reason) => {
          const res = deactivateAsset(inactivating.id, { reason, actor: user.name });
          if (res?.ok) flash("Asset inactivated", `${inactivating.name} is out of the working register.`);
          return res;
        }} />
      )}
      <AssetToast toast={toast} />
    </MdListPage>
  );
}
