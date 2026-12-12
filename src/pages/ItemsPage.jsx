import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useItems } from "../state/ItemsContext";
import { useInventorySubledger } from "../state/InventorySubledgerContext";
import { useAccountingSettings } from "../state/AccountingSettingsContext";
import { useCurrentUser } from "../state/CurrentUserContext";
import { ITEM_CAT_LABELS, ITEM_TYPES, ITEM_TYPE_ORDER, ITEM_UOM_LABELS } from "../data/seed/items";
import { stockGuard } from "../lib/inventorySubledger";
import { downloadXlsx } from "../lib/xlsxExport";
import {
  MdListPage, MdToolbar, MdKebab, MdEmpty, MdPager, MdFooter, MdFilterDrawer, MdFilterGroup,
  MdLifecyclePill, MdBanner, MdModal, MdIcon, mdIdr, usePaged,
} from "../components/MasterData";
import "./items.css";

// ── Items (Item Master list) ─────────────────────────────────────────────────
// Matches the production Figma "Item List" (Master Data › Item Master,
// 12 Dec 2026): tabs All / Active / Inactive / Draft, search, Filter drawer,
// Sort menu, one row per item PER WAREHOUSE, and the dark footer with the
// stock value subtotal and bulk actions.
//
// On Hand and Stock Value are the Inventory Sub-Ledger's published figures,
// never the item's own. Where it has no number the row says why — "No stock
// recorded", "Unavailable" — and never prints a 0 that nobody counted.

const SORTS = [
  { key: "name-asc", label: "Name A-Z" },
  { key: "name-desc", label: "Name Z-A" },
  { key: "sku-asc", label: "Item ID (SKU) A-Z" },
  { key: "sku-desc", label: "Item ID (SKU) Z-A" },
  { key: "price-desc", label: "Highest Sales Price" },
  { key: "price-asc", label: "Lowest Sales Price" },
  { key: "qty-desc", label: "Highest On Hand" },
  { key: "qty-asc", label: "Lowest On Hand" },
  { key: "value-desc", label: "Highest Stock Value" },
  { key: "value-asc", label: "Lowest Stock Value" },
  // Kept from the prototype: production has no "recent" sort.
  { key: "updated-desc", label: "Recently Updated" },
];

const TABS = ["all", "active", "inactive", "draft"];
const TAB_LABEL = { all: "All", active: "Active", inactive: "Inactive", draft: "Draft" };

// "Not stocked" is kept beside production's two: a service never ran out.
const STOCK_OPTS = [
  { value: "in", label: "With Stock" },
  { value: "out", label: "No Stock" },
  { value: "nonstock", label: "Not stocked" },
];
const EMPTY_FILTER = { categories: [], types: [], stock: [], warehouses: [] };

const n0 = (v) => Number(v).toLocaleString("id-ID");

// Explode the catalogue into production's item × warehouse rows. A stocked item
// with no movements still lists the warehouses entered on it; anything else is
// one row with no warehouse.
function buildRows(items, read, method) {
  const out = [];
  for (const it of items) {
    const st = read(it, method);
    const base = { item: it, st, key: it.id };
    if (st.state === "known" && st.by_location.length) {
      for (const l of st.by_location) out.push({ ...base, key: `${it.id}::${l.loc}`, loc: l.loc, qty: l.qty, value: l.value, stock: "known" });
    } else if (st.state === "no_record" && st.locations.length) {
      for (const loc of st.locations) out.push({ ...base, key: `${it.id}::${loc}`, loc, qty: null, value: null, stock: "no_record" });
    } else {
      out.push({ ...base, loc: null, qty: null, value: null, stock: st.state });
    }
  }
  return out;
}

function QtyCell({ r }) {
  if (r.stock === "not_applicable") return <span className="muted">-</span>;
  if (r.stock === "unavailable") return <span className="im-unavail">Unavailable</span>;
  if (r.stock === "no_record") return <span className="im-none">No stock recorded</span>;
  return <span className={r.qty <= 0 ? "it-zero" : undefined}>{n0(r.qty)}</span>;
}
function ValueCell({ r }) {
  if (r.stock === "not_applicable") return <span className="muted">-</span>;
  if (r.stock === "unavailable") return <span className="im-unavail">Unavailable</span>;
  if (r.stock === "no_record") return <span className="muted">-</span>;
  return mdIdr(r.value, { currency: "" });
}

export default function ItemsPage() {
  const navigate = useNavigate();
  const { items, activateItem, deactivateItem, reactivateItem } = useItems();
  const { read, online } = useInventorySubledger();
  const { inventoryCostingMethod } = useAccountingSettings();
  const { user } = useCurrentUser();
  const meta = { actor: user.name };

  const [tab, setTab] = useState("active");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("name-asc");
  const [filter, setFilter] = useState(EMPTY_FILTER);
  const [draftFilter, setDraftFilter] = useState(EMPTY_FILTER);
  const [filterOpen, setFilterOpen] = useState(false);
  const [whSearch, setWhSearch] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const [confirm, setConfirm] = useState(null); // rows to make inactive
  const [toast, setToast] = useState("");
  const flash = (m) => { setToast(m); setTimeout(() => setToast(""), 2600); };

  const allRows = useMemo(() => buildRows(items, read, inventoryCostingMethod), [items, read, inventoryCostingMethod]);
  const warehouses = useMemo(() => [...new Set(allRows.map((r) => r.loc).filter(Boolean))].sort(), [allRows]);

  // Production counts rows (item × warehouse) on the tabs, the same number
  // the footer's "Showing N items" reads.
  const counts = useMemo(() => {
    const c = { all: allRows.length, active: 0, inactive: 0, draft: 0 };
    for (const r of allRows) c[r.item.lifecycle || "active"] += 1;
    return c;
  }, [allRows]);

  const filterCount = Object.values(filter).filter((v) => v.length).length;

  const rows = useMemo(() => {
    let list = tab === "all" ? allRows : allRows.filter((r) => (r.item.lifecycle || "active") === tab);
    const { categories, types, stock, warehouses: whs } = filter;
    if (categories.length) list = list.filter((r) => categories.includes(r.item.category));
    if (types.length) list = list.filter((r) => types.includes(r.item.item_type));
    if (whs.length) list = list.filter((r) => whs.includes(r.loc));
    if (stock.length) {
      list = list.filter((r) => {
        if (r.stock === "not_applicable") return stock.includes("nonstock");
        // Unknown is neither in nor out — guessing would drop rows silently.
        if (r.stock !== "known") return false;
        return r.qty > 0 ? stock.includes("in") : stock.includes("out");
      });
    }
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((r) => r.item.name.toLowerCase().includes(q)
        || r.item.sku.toLowerCase().includes(q)
        || (ITEM_CAT_LABELS[r.item.category] || "").toLowerCase().includes(q));
    }
    const arr = [...list];
    const num = (r, k) => r[k] ?? -Infinity;
    const byName = (a, b) => a.item.name.localeCompare(b.item.name) || (a.loc || "").localeCompare(b.loc || "");
    const cmp = {
      "name-asc": byName,
      "name-desc": (a, b) => -byName(a, b),
      "sku-asc": (a, b) => a.item.sku.localeCompare(b.item.sku) || (a.loc || "").localeCompare(b.loc || ""),
      "sku-desc": (a, b) => b.item.sku.localeCompare(a.item.sku),
      "price-desc": (a, b) => (b.item.sales_price ?? -1) - (a.item.sales_price ?? -1),
      "price-asc": (a, b) => (a.item.sales_price ?? Infinity) - (b.item.sales_price ?? Infinity),
      "qty-desc": (a, b) => num(b, "qty") - num(a, "qty"),
      "qty-asc": (a, b) => (a.qty ?? Infinity) - (b.qty ?? Infinity),
      "value-desc": (a, b) => num(b, "value") - num(a, "value"),
      "value-asc": (a, b) => (a.value ?? Infinity) - (b.value ?? Infinity),
      "updated-desc": (a, b) => (b.item.updated || "").localeCompare(a.item.updated || ""),
    }[sort];
    if (cmp) arr.sort(cmp);
    return arr;
  }, [allRows, tab, filter, search, sort]);

  const paged = usePaged(rows, 20);
  const pageKeys = paged.pageRows.map((r) => r.key);
  const allOnPage = pageKeys.length > 0 && pageKeys.every((k) => selected.has(k));
  const toggle = (k) => setSelected((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const togglePage = () => setSelected((s) => {
    const n = new Set(s);
    if (allOnPage) pageKeys.forEach((k) => n.delete(k)); else pageKeys.forEach((k) => n.add(k));
    return n;
  });
  const selectedRows = allRows.filter((r) => selected.has(r.key));

  // Subtotal sums only figures the sub-ledger reported — an Unavailable row is
  // left out and the label says the total is partial rather than look complete.
  const subtotalOf = (list) => {
    let total = 0, missing = 0;
    for (const r of list) { if (r.stock === "known") total += r.value || 0; else if (r.stock === "unavailable") missing += 1; }
    return { total, missing };
  };
  const sub = subtotalOf(selected.size ? selectedRows : paged.pageRows);
  const subtotal = {
    label: `Stock value subtotal ${selected.size ? "selected" : "page"}${sub.missing ? " (partial)" : ""}`,
    value: mdIdr(sub.total),
  };

  function exportRows(list, name) {
    downloadXlsx(`${name}.xlsx`, {
      sheet: "Items",
      rows: [
        ["Item ID (SKU)", "Item Name", "Category", "Item Type", "Primary Unit", "Warehouse", "On Hand", "Sales Price (IDR)", "Stock Value (IDR)", "Status"],
        ...list.map((r) => [
          r.item.sku, r.item.name, ITEM_CAT_LABELS[r.item.category] || r.item.category,
          ITEM_TYPES[r.item.item_type]?.label || "", ITEM_UOM_LABELS[r.item.primary_unit] || r.item.primary_unit || "",
          r.loc || "", r.stock === "known" ? r.qty : null, r.item.sales_price ?? null,
          r.stock === "known" ? r.value : null, TAB_LABEL[r.item.lifecycle || "active"],
        ]),
      ],
      widths: [16, 34, 18, 14, 12, 20, 12, 18, 20, 10],
      freeze: 1,
      filter: 1,
    });
  }

  // Deactivation is per ITEM (a warehouse row can't be retired alone), and the
  // sub-ledger's guard still refuses an item that holds stock anywhere.
  function makeInactive(list) {
    const ids = [...new Set(list.map((r) => r.item.id))];
    let done = 0;
    const blocked = [];
    for (const id of ids) {
      const it = items.find((x) => x.id === id);
      if (!it || (it.lifecycle || "active") !== "active") continue;
      const res = deactivateItem(id, stockGuard(read(it, inventoryCostingMethod)), meta);
      if (res.ok) done += 1; else blocked.push(it.name);
    }
    setConfirm(null);
    setSelected(new Set());
    flash(blocked.length
      ? `${done} made inactive · ${blocked.length} still hold stock (${blocked.slice(0, 2).join(", ")}${blocked.length > 2 ? "…" : ""})`
      : `${done} item${done === 1 ? "" : "s"} made inactive`);
  }

  const rowMenu = (r) => {
    const life = r.item.lifecycle || "active";
    const guard = stockGuard(r.st);
    return [
      { label: "Edit", onClick: () => navigate(`/items/${r.item.id}?edit=1`) },
      life === "draft" && { label: "Activate", onClick: () => { activateItem(r.item.id, meta); flash(`${r.item.name} is active`); } },
      life === "active" && {
        label: "Make Inactive", danger: true, disabled: guard.blocked, title: guard.reason || undefined,
        onClick: () => setConfirm([r]),
      },
      life === "inactive" && { label: "Reactivate", onClick: () => { reactivateItem(r.item.id, meta); flash(`${r.item.name} reactivated`); } },
    ];
  };

  const openRow = (r) => navigate(`/items/${r.item.id}${r.loc ? `?wh=${encodeURIComponent(r.loc)}` : ""}`);
  const confirmItems = confirm ? [...new Set(confirm.map((r) => r.item.name))] : [];
  const anyActiveSelected = selectedRows.some((r) => (r.item.lifecycle || "active") === "active");

  return (
    <MdListPage
      title="Items"
      subtitle="Manage your items and keep their details up to date."
      actions={(
        <button type="button" className="md-btn primary lg" onClick={() => navigate("/items/new")}>
          <MdIcon name="plus" /> Create Item
        </button>
      )}
      tabs={TABS.map((k) => ({ key: k, label: TAB_LABEL[k], count: counts[k] }))}
      activeTab={tab}
      onTab={(k) => { setTab(k); setSelected(new Set()); }}
      footer={(
        <MdFooter selected={selected.size} onClear={() => setSelected(new Set())} showing={rows.length} noun="item" subtotal={subtotal}>
          {selected.size > 0 ? (
            <>
              <button type="button" className="md-footer-btn" onClick={() => exportRows(selectedRows, "items-selected")}>
                <MdIcon name="download" size="sm" /> Export {selected.size} Selected
              </button>
              <button type="button" className="md-footer-btn danger" disabled={!anyActiveSelected} onClick={() => setConfirm(selectedRows)}>
                <MdIcon name="ban" size="sm" /> Make Inactive
              </button>
            </>
          ) : (
            <button type="button" className="md-footer-btn" disabled={!rows.length} onClick={() => exportRows(rows, "items")}>
              <MdIcon name="download" size="sm" /> Export Visible
            </button>
          )}
        </MdFooter>
      )}
    >
      {/* Kept from the prototype: one notice when the sub-ledger is down, with
          what it blocks, instead of a column of warnings. */}
      {!online && (
        <div style={{ marginBottom: 12 }}>
          <MdBanner tone="warning" icon="alert">
            <b>Inventory Sub-Ledger unreachable.</b> On Hand and Stock Value read “Unavailable”, never 0.
            Unit changes and Make Inactive are blocked until it answers, because we can’t confirm an item holds no stock.
          </MdBanner>
        </div>
      )}

      <MdToolbar
        search={search}
        onSearch={setSearch}
        placeholder="Search item name, Item ID (SKU), or category"
        filterCount={filterCount}
        onFilter={() => { setDraftFilter(filter); setFilterOpen(true); }}
        sort={sort}
        sortOptions={SORTS}
        onSort={setSort}
      />

      <div className="md-table-card">
        {rows.length === 0 ? (
          search.trim() ? (
            <MdEmpty title={`No results for "${search.trim()}"`} body="No items match your search. Try different keywords." />
          ) : filterCount ? (
            <MdEmpty icon="filter" title="No items match these filters" body="Try removing a filter."
              action={<button type="button" className="md-btn outline" onClick={() => setFilter(EMPTY_FILTER)}>Reset filter</button>} />
          ) : (
            <MdEmpty icon="box" title={tab === "all" ? "No items yet" : `No ${TAB_LABEL[tab].toLowerCase()} items`}
              body="Items you buy, sell or keep in stock will show here."
              action={tab === "all" || tab === "active"
                ? <button type="button" className="md-btn primary" onClick={() => navigate("/items/new")}><MdIcon name="plus" /> Create Item</button>
                : null} />
          )
        ) : (
          <>
            <div className="md-table-scroll">
              <table className="md-table it-table">
                <thead>
                  <tr>
                    <th className="chk"><input type="checkbox" className="md-check" checked={allOnPage} onChange={togglePage} aria-label="Select page" /></th>
                    <th>Item ID (SKU)</th>
                    <th>Item Name</th>
                    <th>Category</th>
                    <th>Item Type</th>
                    <th>Primary Unit</th>
                    <th>Warehouse</th>
                    <th className="num">On Hand</th>
                    <th className="num">Sales Price (IDR)</th>
                    <th className="num">Stock Value (IDR)</th>
                    <th>Status</th>
                    <th className="act">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.pageRows.map((r) => (
                    <tr key={r.key} className={selected.has(r.key) ? "selected" : undefined} onClick={() => openRow(r)}>
                      <td className="chk" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" className="md-check" checked={selected.has(r.key)} onChange={() => toggle(r.key)} aria-label={`Select ${r.item.name}`} />
                      </td>
                      <td className="code">{r.item.sku}</td>
                      <td><div className="md-cell-name"><span title={r.item.name}>{r.item.name}</span></div></td>
                      <td>{ITEM_CAT_LABELS[r.item.category] || r.item.category}</td>
                      <td title={ITEM_TYPES[r.item.item_type]?.desc}>{ITEM_TYPES[r.item.item_type]?.label || "-"}</td>
                      <td>{r.item.primary_unit ? (ITEM_UOM_LABELS[r.item.primary_unit] || r.item.primary_unit) : <span className="muted">-</span>}</td>
                      <td>{r.loc || <span className="muted">-</span>}</td>
                      <td className="num"><QtyCell r={r} /></td>
                      <td className="num">{r.item.sales_price == null ? <span className="muted">-</span> : mdIdr(r.item.sales_price, { currency: "" })}</td>
                      <td className="num"><ValueCell r={r} /></td>
                      <td><MdLifecyclePill status={r.item.lifecycle || "active"} /></td>
                      <td className="act" onClick={(e) => e.stopPropagation()}><MdKebab items={rowMenu(r)} label={`Actions for ${r.item.name}`} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <MdPager page={paged.page} pageCount={paged.pageCount} onPage={paged.setPage} total={paged.total} pageSize={paged.pageSize} />
          </>
        )}
      </div>

      {filterOpen && (
        <MdFilterDrawer
          onClose={() => setFilterOpen(false)}
          onReset={() => setDraftFilter(EMPTY_FILTER)}
          onApply={() => { setFilter(draftFilter); setFilterOpen(false); setSelected(new Set()); }}
        >
          <MdFilterGroup title="Category" value={draftFilter.categories}
            options={Object.entries(ITEM_CAT_LABELS).map(([value, label]) => ({ value, label }))}
            onChange={(v) => setDraftFilter((f) => ({ ...f, categories: v }))} />
          <MdFilterGroup title="Item Type" value={draftFilter.types}
            options={ITEM_TYPE_ORDER.map((t) => ({ value: t, label: ITEM_TYPES[t].label }))}
            onChange={(v) => setDraftFilter((f) => ({ ...f, types: v }))} />
          <MdFilterGroup title="Stock" value={draftFilter.stock} options={STOCK_OPTS}
            onChange={(v) => setDraftFilter((f) => ({ ...f, stock: v }))} />
          {warehouses.length > 0 && (
            <div className="md-drawer-group it-wh-group">
              {/* Production's warehouse group has its own search box. */}
              <h3>Warehouse</h3>
              <input className="md-input it-drawer-search" value={whSearch} onChange={(e) => setWhSearch(e.target.value)} placeholder="Search warehouse" aria-label="Search warehouse" />
              <MdFilterGroup title="" value={draftFilter.warehouses}
                options={warehouses.filter((w) => w.toLowerCase().includes(whSearch.trim().toLowerCase())).map((w) => ({ value: w, label: w }))}
                onChange={(v) => setDraftFilter((f) => ({ ...f, warehouses: v }))} />
            </div>
          )}
        </MdFilterDrawer>
      )}

      {confirm && (
        <MdModal
          title={confirmItems.length === 1 ? `Make ${confirmItems[0]} inactive?` : `Make ${confirmItems.length} items inactive?`}
          onClose={() => setConfirm(null)}
          actions={(
            <>
              <button type="button" className="md-btn outline neutral" onClick={() => setConfirm(null)}>Cancel</button>
              <button type="button" className="md-btn danger-solid" onClick={() => makeInactive(confirm)}>Make Inactive</button>
            </>
          )}
        >
          <p>
            Inactive items can’t be picked on new purchase orders, bills, requests or invoices. Documents already raised keep
            them, and you can reactivate at any time. The whole item goes inactive, across every warehouse.
          </p>
          <p>An item that still holds stock is skipped. Clear its stock with a recorded movement first.</p>
        </MdModal>
      )}

      {toast && <div className="toast show">{toast}</div>}
    </MdListPage>
  );
}
